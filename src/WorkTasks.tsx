import RowName from './components/RowName';
import { useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import ListTools, { SortHead, useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import WorkCalendar, { ViewSwitch, todayJakarta } from './components/WorkCalendar';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import { useReferenceEditor } from './components/useReferenceEditor';
import { showDate, useWork, type Person } from './useWork';
import './work.css';

type Task = {
  id: string; title: string; note: string | null; due_on: string | null; priority: string; status: string; revision: number;
  for_me: boolean; can_edit: boolean; can_status: boolean; assignee: string; assignee_name: string; creator_name: string | null;
  touchpoint_id: string | null; touchpoint_name: string | null;
};
type Data = { manager: boolean; people: Person[]; plans: { id: string; name: string; kind: string }[]; items: Task[] };
const taskStatuses = ['Belum mulai', 'Dikerjakan', 'Selesai'];
const priorities = ['Tinggi', 'Sedang', 'Rendah'];
const priorityTone: Record<string, BadgeTone> = { Tinggi: 'danger', Sedang: 'warning', Rendah: 'neutral' };
function toneOf(task: Task): BadgeTone {
  return task.status === 'Selesai' ? 'success' : task.due_on && task.due_on < todayJakarta() ? 'danger' : task.status === 'Dikerjakan' ? 'info' : 'neutral';
}

export default function WorkTasks({ client, workspace, readOnly = false }: { client: SupabaseClient; workspace: string; readOnly?: boolean }) {
  const { data, loadError, reload, busy, error, message, run, clear } = useWork<Data>(client, 'runtut_work_tasks', workspace);
  const editor = useReferenceEditor();
  const [view, setView] = useState<'table' | 'calendar'>('table');
  const [scope, setScope] = useState<'mine' | 'given'>('mine');
  const [status, setStatus] = useState('open');
  const [priority, setPriority] = useState('');
  const [query, setQuery] = useState('');
  const sorting = useSort<Task>([{ id: 'title', label: 'Nama tugas', value: row => row.title }, { id: 'due', label: 'Tenggat', value: row => row.due_on },
    { id: 'priority', label: 'Prioritas', value: row => priorities.indexOf(row.priority) },
    { id: 'person', label: scope === 'given' ? 'Untuk' : 'Dari', value: row => scope === 'given' ? row.assignee_name : row.creator_name }, { id: 'status', label: 'Status', value: row => taskStatuses.indexOf(row.status) }], 'Tenggat terdekat');
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<'detail' | 'edit' | 'delete'>('detail');
  if (!data) return loadError
    ? <p role="alert" className="rt-notice" data-tone="danger">Tugas gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat tugas…" />;
  const { manager } = data;
  const given = data.items.filter(item => !item.for_me);
  const inScope = scope === 'given' && (manager || given.length) ? given : data.items.filter(item => item.for_me);
  const term = query.trim().toLowerCase();
  const rows = sorting.sort(inScope.filter(item => (!status || (status === 'open' ? item.status !== 'Selesai' : item.status === status)) && (!priority || item.priority === priority)
    && (!term || [item.title, item.note, item.touchpoint_name, item.assignee_name, item.creator_name].some(text => text?.toLowerCase().includes(term)))));
  const selected = data.items.find(item => item.id === openId);
  const editing = mode === 'edit' ? selected : undefined;
  function show(id: string | null, next: typeof mode) { clear(); setOpenId(id); setMode(next); editor.show(); }
  function close(saved = false) { setOpenId(null); setMode('detail'); editor.close(saved); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const mine = !manager || data?.people.find(person => person.id === fields.assignee)?.me;
    if (await run('save', { ...fields, id: editing?.id, revision: editing?.revision }, editing ? 'Tugas diperbarui.' : 'Tugas ditambahkan.')) {
      if (!editing) setScope(mine ? 'mine' : 'given');
      close(true);
    }
  }
  const change = (task: Task, next: string) => void run('status', { id: task.id, revision: task.revision, status: next }, next === 'Selesai' ? 'Tugas selesai.' : 'Status tugas diperbarui.');
  const planOptions = editing?.touchpoint_id && !data.plans.some(plan => plan.id === editing.touchpoint_id)
    ? [...data.plans, { id: editing.touchpoint_id, name: editing.touchpoint_name ?? 'Rencana', kind: 'event' }] : data.plans;

  return <div className="space-y-4">
    <div className="rt-actions work-actions">
      {!readOnly && <Button ref={editor.addButtonRef} type="button" onClick={() => show(null, 'edit')}>{manager ? 'Tambah atau beri tugas' : 'Tambah tugas'}</Button>}
      <ViewSwitch view={view} onChange={setView} />
    </div>
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && !(editor.open && mode === 'edit') && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}

    {editor.open && mode === 'edit' && <form key={editing?.id ?? 'new'} ref={editor.formRef} className="rt-card work-form" aria-label={editing ? 'Ubah tugas' : 'Tugas baru'} onSubmit={event => void save(event)}>
      <h2>{editing ? 'Ubah tugas' : 'Tugas baru'}</h2>
      {error && <p role="alert" className="rt-notice work-wide" data-tone="danger">{error}</p>}
      <label className="rt-label work-wide">Tugas<input className="rt-input" name="title" required maxLength={200} defaultValue={editing?.title} disabled={busy} /></label>
      {manager && <label className="rt-label">Untuk<select className="rt-input" name="assignee" disabled={busy}
        defaultValue={editing?.assignee ?? data.people.find(person => person.me)?.id}>
        {data.people.map(person => <option key={person.id} value={person.id}>{person.name}{person.me ? ' (saya)' : ''}</option>)}
      </select></label>}
      <label className="rt-label">Tenggat (opsional)<input className="rt-input" name="due_on" type="date" defaultValue={editing?.due_on ?? ''} disabled={busy} /></label>
      <label className="rt-label">Prioritas<select className="rt-input" name="priority" defaultValue={editing?.priority ?? 'Sedang'} disabled={busy}>
        {priorities.map(name => <option key={name}>{name}</option>)}</select></label>
      <label className="rt-label">Terkait (opsional)<select className="rt-input" name="touchpoint_id" defaultValue={editing?.touchpoint_id ?? ''} disabled={busy}>
        <option value="">Tidak terkait</option>
        {[['event', 'Event'], ['campaign', 'Campaign']].map(([kind, label]) => <optgroup key={kind} label={label}>
          {planOptions.filter(plan => plan.kind === kind).map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</optgroup>)}
      </select></label>
      <label className="rt-label work-wide">Catatan (opsional)<textarea className="rt-input" name="note" maxLength={2000} defaultValue={editing?.note ?? ''} disabled={busy} /></label>
      <div className="rt-actions work-wide">
        <Button type="submit" loading={busy} disabled={busy}>{editing ? 'Simpan perubahan' : 'Simpan tugas'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Batal</Button>
      </div>
    </form>}

    {editor.open && selected && mode !== 'edit' && <section className="rt-card space-y-4" aria-label={`Rincian ${selected.title}`}>
      <div className="work-detail-head"><h2>{selected.title}</h2><Badge size="md" dot tone={toneOf(selected)}>{selected.status}</Badge></div>
      <dl className="rt-dl">{[['Tenggat', showDate(selected.due_on)], ['Prioritas', selected.priority], ['Untuk', selected.assignee_name],
        ['Dari', selected.creator_name ?? 'Catatan sendiri'], ['Terkait', selected.touchpoint_name ?? '—'],
      ].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {selected.note && <p className="whitespace-pre-wrap break-words">{selected.note}</p>}
      {mode === 'delete' ? <div className="rt-notice space-y-2" data-tone="danger"><p>Hapus tugas ini? Tugas tidak bisa dikembalikan.</p>
        <div className="rt-actions"><Button type="button" loading={busy} disabled={busy} onClick={async () => {
          if (await run('delete', { id: selected.id, revision: selected.revision }, 'Tugas dihapus.')) close(true);
        }}>Hapus tugas</Button><Button type="button" variant="ghost" disabled={busy} onClick={() => setMode('detail')}>Batal</Button></div></div>
        : <div className="rt-actions">
          {!readOnly && selected.can_status && selected.status !== 'Selesai' && <Button type="button" loading={busy} disabled={busy} onClick={() => change(selected, 'Selesai')}>Tandai selesai</Button>}
          {!readOnly && selected.can_edit && <Button type="button" variant="secondary" disabled={busy} onClick={() => show(selected.id, 'edit')}>Ubah</Button>}
          {!readOnly && selected.can_edit && <Button type="button" variant="ghost" disabled={busy} onClick={() => setMode('delete')}>Hapus</Button>}
          <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Tutup</Button>
        </div>}
    </section>}

    {(manager || given.length > 0) && <nav className="runtut-tabs" aria-label="Kelompok tugas">
      <button type="button" aria-current={scope === 'mine' ? 'page' : undefined} onClick={() => setScope('mine')}>Tugas saya</button>
      <button type="button" aria-current={scope === 'given' ? 'page' : undefined} onClick={() => setScope('given')}>Tugas tim</button>
    </nav>}
    <ListTools active={Number(status !== 'open') + Number(Boolean(priority))} sorting={sorting}
      search={<label className="rt-label">Cari tugas<input type="search" className="rt-input" value={query} maxLength={200} placeholder="Nama tugas, catatan, atau orang" onChange={event => setQuery(event.target.value)} /></label>}>
      <label className="rt-label">Status<select className="rt-input" value={status} onChange={event => setStatus(event.target.value)}>
      <option value="open">Belum selesai</option><option value="">Semua status</option>{taskStatuses.map(name => <option key={name}>{name}</option>)}</select></label>
      <label className="rt-label">Prioritas<select className="rt-input" value={priority} onChange={event => setPriority(event.target.value)}>
        <option value="">Semua prioritas</option>{priorities.map(name => <option key={name}>{name}</option>)}</select></label>
    </ListTools>
    {loadError && <p role="alert" className="rt-notice" data-tone="danger">Daftar terbaru gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>}
    {view === 'calendar' ? <WorkCalendar label="Kalender tugas" onOpen={id => show(id, 'detail')} items={rows.map(row => ({
        id: row.id, title: row.title, starts_on: row.due_on, tone: toneOf(row),
        detail: <span className="text-sm text-muted">{row.status}{scope === 'given' ? ` · ${row.assignee_name}` : ''}</span> }))} />
      : rows.length === 0 ? <p className="rt-empty">{status === 'open' && !term && !priority ? 'Tidak ada tugas yang belum selesai.' : 'Tidak ada tugas yang cocok.'}</p>
      : <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Daftar tugas"><table className="rt-table">
        <thead><tr><SortHead sorting={sorting} id="title">Tugas</SortHead><SortHead sorting={sorting} id="due">Tenggat</SortHead><SortHead sorting={sorting} id="priority">Prioritas</SortHead><SortHead sorting={sorting} id="person">{scope === 'given' ? 'Untuk' : 'Dari'}</SortHead><SortHead sorting={sorting} id="status">Status</SortHead></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} data-selected={row.id === openId || undefined}>
          <th scope="row"><button type="button" className="work-link" onClick={() => show(row.id, 'detail')}><RowName>{row.title}</RowName></button>{row.touchpoint_name && <small>{row.touchpoint_name}</small>}</th>
          <td className="work-nowrap" data-label="Tenggat">{showDate(row.due_on)}{toneOf(row) === 'danger' && <small className="work-late">Terlambat</small>}</td>
          <td data-label="Prioritas"><Badge size="md" tone={priorityTone[row.priority]}>{row.priority}</Badge></td>
          <td data-label={scope === 'given' ? 'Untuk' : 'Dari'}>{scope === 'given' ? row.assignee_name : row.creator_name ?? 'Catatan sendiri'}</td>
          <td data-label="Status">{readOnly || !row.can_status ? <Badge size="md" dot tone={toneOf(row)}>{row.status}</Badge> : <select className="rt-input work-status" aria-label={`Status ${row.title}`} value={row.status} disabled={busy} onChange={event => change(row, event.target.value)}>
            {taskStatuses.map(name => <option key={name}>{name}</option>)}</select>}</td>
        </tr>)}</tbody></table></div>}
  </div>;
}
