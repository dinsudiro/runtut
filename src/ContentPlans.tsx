import { useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import ListTools, { SortHead, useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import RowName from './components/RowName';
import WorkCalendar, { ViewSwitch, todayJakarta } from './components/WorkCalendar';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import { useReferenceEditor } from './components/useReferenceEditor';
import { showDate, useWork, type Person } from './useWork';
import './work.css';

type Content = {
  id: string; title: string; publish_on: string; channel: string; format: string; status: string; link: string | null; note: string | null; revision: number;
  mine: boolean; can_edit: boolean; can_delete: boolean; pic: string; pic_name: string; history: { at: string; by: string; what: string }[];
  touchpoint_id: string | null; touchpoint_name: string | null;
};
type Data = { manager: boolean; people: Person[]; plans: { id: string; name: string; kind: string }[]; items: Content[] };
const statuses = ['Ide', 'Dibuat', 'Siap tayang', 'Tayang', 'Batal'];
const channels = ['Instagram', 'TikTok', 'Facebook', 'YouTube', 'WhatsApp', 'Website', 'Google Bisnis', 'Media cetak', 'Lainnya'];
const formats = ['Foto', 'Carousel', 'Video pendek', 'Video panjang', 'Story', 'Live', 'Artikel', 'Broadcast', 'Brosur atau poster', 'Lainnya'];
const tones: Record<string, BadgeTone> = { Ide: 'neutral', Dibuat: 'info', 'Siap tayang': 'warning', Tayang: 'success', Batal: 'neutral' };
const isLate = (item: Content) => item.publish_on < todayJakarta() && !['Tayang', 'Batal'].includes(item.status);
const toneOf = (item: Content): BadgeTone => isLate(item) ? 'danger' : tones[item.status] ?? 'neutral';
// Dibuka dari baris bawah atau kalender, rincian di atas daftar harus langsung terlihat.
const reveal = (node: HTMLElement | null) => node?.scrollIntoView({ block: 'nearest' });
const moment = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });

export default function ContentPlans({ client, workspace, readOnly = false }: { client: SupabaseClient; workspace: string; readOnly?: boolean }) {
  const { data, loadError, reload, busy, error, message, run, clear } = useWork<Data>(client, 'runtut_content_plans', workspace);
  const editor = useReferenceEditor();
  const [view, setView] = useState<'table' | 'calendar'>('table');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('open');
  const [channel, setChannel] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const sorting = useSort<Content>([{ id: 'title', label: 'Judul', value: row => row.title }, { id: 'date', label: 'Tanggal tayang', value: row => row.publish_on }, { id: 'channel', label: 'Kanal', value: row => row.channel },
    { id: 'format', label: 'Format', value: row => row.format }, { id: 'pic', label: 'PIC', value: row => row.pic_name }, { id: 'status', label: 'Status', value: row => statuses.indexOf(row.status) }], status === 'open' ? 'Tayang terdekat' : 'Tayang terbaru');
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<'detail' | 'edit' | 'publish' | 'delete'>('detail');
  if (!data) return loadError
    ? <p role="alert" className="rt-notice" data-tone="danger">Rencana konten gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat rencana konten…" />;
  const { manager } = data;
  const words = query.trim().toLowerCase();
  const matching = data.items.filter(item => (!channel || item.channel === channel) && (!mineOnly || item.mine)
    && (!words || [item.title, item.pic_name, item.touchpoint_name ?? ''].some(text => text.toLowerCase().includes(words))));
  // Yang belum tayang diurutkan dari tanggal terdekat. Kalender menampilkan semuanya kecuali yang batal.
  const listed = matching.filter(item => !status || (status === 'open' ? !['Tayang', 'Batal'].includes(item.status) : item.status === status));
  if (status === 'open') listed.reverse();
  const rows = sorting.sort(listed);
  const agenda = status === 'open' ? matching.filter(item => item.status !== 'Batal') : rows;
  const selected = data.items.find(item => item.id === openId);
  const editing = mode === 'edit' ? selected : undefined;
  const usedChannels = [...new Set(data.items.map(item => item.channel))].sort();
  const options = (list: string[], current?: string) => (current && !list.includes(current) ? [...list, current] : list).map(name => <option key={name}>{name}</option>);
  const planOptions = editing?.touchpoint_id && !data.plans.some(plan => plan.id === editing.touchpoint_id)
    ? [...data.plans, { id: editing.touchpoint_id, name: editing.touchpoint_name ?? 'Rencana', kind: 'campaign' }] : data.plans;
  function show(id: string | null, next: typeof mode) { clear(); setOpenId(id); setMode(next); editor.show(); }
  function close(saved = false) { setOpenId(null); setMode('detail'); editor.close(saved); }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (await run('save', { ...fields, id: editing?.id, revision: editing?.revision }, editing ? 'Konten diperbarui.' : 'Konten ditambahkan.')) close(true);
  }
  async function publish(event: FormEvent<HTMLFormElement>, item: Content) {
    event.preventDefault();
    const link = new FormData(event.currentTarget).get('link');
    if (await run('publish', { id: item.id, revision: item.revision, link }, 'Konten ditandai tayang.')) close(true);
  }
  // Tayang dibuka lewat form kecil supaya link hasilnya bisa langsung diisi.
  const change = (item: Content, next: string) => next === 'Tayang' ? show(item.id, 'publish')
    : void run('status', { id: item.id, revision: item.revision, status: next }, 'Status konten diperbarui.');

  return <div className="space-y-4">
    <div className="rt-actions work-actions">
      {!readOnly && <Button ref={editor.addButtonRef} type="button" onClick={() => show(null, 'edit')}>Tambah konten</Button>}
      <ViewSwitch view={view} onChange={setView} />
    </div>
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && !(editor.open && mode !== 'detail') && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}

    {editor.open && mode === 'edit' && <form key={editing?.id ?? 'new'} ref={editor.formRef} className="rt-card work-form" aria-label={editing ? 'Ubah konten' : 'Konten baru'} onSubmit={event => void save(event)}>
      <h2>{editing ? 'Ubah konten' : 'Konten baru'}</h2>
      {error && <p role="alert" className="rt-notice work-wide" data-tone="danger">{error}</p>}
      <label className="rt-label work-wide">Judul atau topik<input className="rt-input" name="title" required maxLength={200} defaultValue={editing?.title} disabled={busy} /></label>
      <label className="rt-label">Tanggal tayang<input className="rt-input" name="publish_on" type="date" required defaultValue={editing?.publish_on ?? ''} disabled={busy} /></label>
      <label className="rt-label">Status<select className="rt-input" name="status" defaultValue={editing?.status ?? 'Ide'} disabled={busy}>{options(statuses)}</select></label>
      <label className="rt-label">Kanal<select className="rt-input" name="channel" required defaultValue={editing?.channel ?? ''} disabled={busy}>
        <option value="" disabled>Pilih kanal</option>{options(channels, editing?.channel)}</select></label>
      <label className="rt-label">Format<select className="rt-input" name="format" required defaultValue={editing?.format ?? ''} disabled={busy}>
        <option value="" disabled>Pilih format</option>{options(formats, editing?.format)}</select></label>
      {manager && <label className="rt-label">PIC<select className="rt-input" name="pic" required disabled={busy}
        defaultValue={editing?.pic ?? data.people.find(person => person.me)?.id}>
        {data.people.map(person => <option key={person.id} value={person.id}>{person.name}{person.me ? ' (saya)' : ''}</option>)}
      </select></label>}
      <label className="rt-label">Campaign atau event terkait (opsional)<select className="rt-input" name="touchpoint_id" defaultValue={editing?.touchpoint_id ?? ''} disabled={busy}>
        <option value="">Tidak terkait</option>
        {[['campaign', 'Campaign'], ['event', 'Event']].map(([kind, label]) => <optgroup key={kind} label={label}>
          {planOptions.filter(plan => plan.kind === kind).map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</optgroup>)}
      </select></label>
      <label className="rt-label work-wide">Link hasil (opsional)<input className="rt-input" name="link" type="url" pattern="https?://.+" maxLength={1000} placeholder="https://" defaultValue={editing?.link ?? ''} disabled={busy} /></label>
      <label className="rt-label work-wide">Catatan (opsional)<textarea className="rt-input" name="note" maxLength={2000} placeholder="Misalnya pesan utama, naskah, atau link bahan" defaultValue={editing?.note ?? ''} disabled={busy} /></label>
      <div className="rt-actions work-wide">
        <Button type="submit" loading={busy} disabled={busy}>{editing ? 'Simpan perubahan' : 'Simpan konten'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Batal</Button>
      </div>
    </form>}

    {editor.open && selected && mode !== 'edit' && <section key={selected.id} ref={reveal} className="rt-card scroll-mt-32 space-y-4" aria-label={`Rincian ${selected.title}`}>
      <div className="work-detail-head"><h2>{selected.title}</h2><Badge size="md" dot tone={toneOf(selected)}>{selected.status}</Badge></div>
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      <dl className="rt-dl">{[['Tanggal tayang', showDate(selected.publish_on) + (isLate(selected) ? ' (terlambat)' : '')], ['Kanal', selected.channel], ['Format', selected.format],
        ['PIC', selected.pic_name], ['Terkait', selected.touchpoint_name ?? '—'],
      ].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {selected.link && <p><a className="work-link" href={selected.link} target="_blank" rel="noopener noreferrer">{selected.link}</a></p>}
      {selected.note && <p className="whitespace-pre-wrap break-words">{selected.note}</p>}
      {mode === 'detail' && <details><summary>Riwayat perubahan</summary><ul className="mt-2 space-y-1 text-sm">{selected.history.map((entry, index) =>
        <li key={index}>{moment.format(new Date(entry.at))} · {entry.by} · {entry.what}</li>)}</ul></details>}
      {mode === 'publish' ? <form ref={editor.formRef} className="space-y-3" aria-label="Tandai tayang" onSubmit={event => void publish(event, selected)}>
        <label className="rt-label">Link hasil (opsional)<input className="rt-input" name="link" type="url" pattern="https?://.+" maxLength={1000} placeholder="https://" defaultValue={selected.link ?? ''} disabled={busy} autoFocus /></label>
        <div className="rt-actions"><Button type="submit" loading={busy} disabled={busy}>Tandai tayang</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Batal</Button></div>
      </form> : mode === 'delete' ? <div className="rt-notice space-y-2" data-tone="danger"><p>Hapus konten ini? Konten tidak bisa dikembalikan.</p>
        <div className="rt-actions"><Button type="button" variant="destructive" loading={busy} disabled={busy} onClick={async () => {
          if (await run('delete', { id: selected.id, revision: selected.revision }, 'Konten dihapus.')) close(true);
        }}>Hapus konten</Button><Button type="button" variant="ghost" disabled={busy} onClick={() => setMode('detail')}>Batal</Button></div></div>
        : <div className="rt-actions">
          {!readOnly && selected.can_edit && !['Tayang', 'Batal'].includes(selected.status) && <Button type="button" disabled={busy} onClick={() => show(selected.id, 'publish')}>Tandai tayang</Button>}
          {!readOnly && selected.can_edit && <Button type="button" variant="secondary" disabled={busy} onClick={() => show(selected.id, 'edit')}>Ubah</Button>}
          {!readOnly && selected.can_delete && <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); setMode('delete'); }}>Hapus</Button>}
          <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Tutup</Button>
        </div>}
    </section>}

    <ListTools active={Number(status !== 'open') + Number(Boolean(channel)) + Number(mineOnly)} sorting={sorting} search={<label className="rt-label">Cari konten<input type="search" className="rt-input" value={query} maxLength={200} placeholder="Judul, PIC, atau campaign" onChange={event => setQuery(event.target.value)} /></label>}>
      <label className="rt-label">Status<select className="rt-input" value={status} onChange={event => setStatus(event.target.value)}>
        <option value="open">{view === 'calendar' ? 'Semua kecuali batal' : 'Belum tayang'}</option><option value="">Semua status</option>{options(statuses)}</select></label>
      <label className="rt-label">Kanal<select className="rt-input" value={channel} onChange={event => setChannel(event.target.value)}>
        <option value="">Semua kanal</option>{options(usedChannels)}</select></label>
      <label className="work-check"><input type="checkbox" checked={mineOnly} onChange={event => setMineOnly(event.target.checked)} />Milik saya</label>
    </ListTools>
    {loadError && <p role="alert" className="rt-notice" data-tone="danger">Daftar terbaru gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>}
    {view === 'calendar' ? <WorkCalendar label="Kalender konten" onOpen={id => show(id, 'detail')} items={agenda.map(row => ({
        id: row.id, title: row.title, starts_on: row.publish_on, tone: toneOf(row),
        detail: <span className="text-sm text-muted">{row.status} · {row.channel} · {row.pic_name}</span> }))} />
      : rows.length === 0 ? <p className="rt-empty">{data.items.length ? 'Tidak ada konten yang cocok.' : 'Belum ada rencana konten.'}</p>
      : <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Daftar konten"><table className="rt-table">
        <thead><tr><SortHead sorting={sorting} id="title">Konten</SortHead><SortHead sorting={sorting} id="date">Tanggal tayang</SortHead><SortHead sorting={sorting} id="channel">Kanal</SortHead><SortHead sorting={sorting} id="format">Format</SortHead><SortHead sorting={sorting} id="pic">PIC</SortHead><SortHead sorting={sorting} id="status">Status</SortHead><th scope="col">Hasil</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} data-selected={row.id === openId || undefined}>
          <th scope="row"><button type="button" className="work-link" onClick={() => show(row.id, 'detail')}><RowName>{row.title}</RowName></button>{row.touchpoint_name && <small>{row.touchpoint_name}</small>}</th>
          <td className="work-nowrap" data-label="Tanggal tayang">{showDate(row.publish_on)}{isLate(row) && <small className="work-late">Terlambat</small>}</td>
          <td data-label="Kanal">{row.channel}</td><td data-label="Format">{row.format}</td><td data-label="PIC">{row.pic_name}</td>
          <td data-label="Status">{row.can_edit && !readOnly ? <select className="rt-input work-status" aria-label={`Status ${row.title}`} value={row.status} disabled={busy} onChange={event => change(row, event.target.value)}>{options(statuses)}</select>
            : <Badge size="md" dot tone={toneOf(row)}>{row.status}</Badge>}</td>
          <td data-label="Hasil">{row.link ? <a className="work-link" href={row.link} target="_blank" rel="noopener noreferrer" aria-label={`Buka hasil ${row.title}`}>Buka</a> : '—'}</td>
        </tr>)}</tbody></table></div>}
  </div>;
}
