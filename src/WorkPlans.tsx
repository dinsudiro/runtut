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

export type PlanType = 'event' | 'campaign';
type Plan = {
  id: string; kind: PlanType; name: string; code: string; status: string; starts_on: string | null; ends_on: string | null;
  place: string | null; note: string | null; revision: number; mine: boolean; pic: string; pic_name: string; creator_name: string | null;
  budget?: number | null; spend?: number | null; review_note?: string | null;
};
type Data = { manager: boolean; people: Person[]; items: Plan[] };
const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
const money = (value: number | null | undefined) => value == null ? '—' : currency.format(value);
const tones: Record<string, BadgeTone> = {
  'Menunggu persetujuan': 'warning', Dijadwalkan: 'info', Berjalan: 'info', 'Perlu ditutup': 'warning',
  Selesai: 'success', Ditolak: 'danger', Dibatalkan: 'neutral',
};
const statuses = Object.keys(tones);
function statusOf(plan: Plan) {
  const today = todayJakarta();
  if (plan.status === 'diajukan') return 'Menunggu persetujuan';
  if (plan.status === 'ditolak') return 'Ditolak';
  if (plan.status === 'dibatalkan') return 'Dibatalkan';
  if (plan.status === 'selesai') return 'Selesai';
  if (plan.starts_on && plan.starts_on > today) return 'Dijadwalkan';
  // Campaign tanpa tanggal selesai dianggap terus berjalan; event tanpa tanggal selesai berlangsung satu hari.
  const end = plan.ends_on ?? (plan.kind === 'event' ? plan.starts_on : null);
  return end && end < today ? 'Perlu ditutup' : 'Berjalan';
}
const period = (plan: Plan) => !plan.starts_on ? 'Belum diisi'
  : plan.ends_on && plan.ends_on !== plan.starts_on ? `${showDate(plan.starts_on)} – ${showDate(plan.ends_on)}` : showDate(plan.starts_on);

export default function WorkPlans({ client, workspace, kind, readOnly = false }: { client: SupabaseClient; workspace: string; kind: PlanType; readOnly?: boolean }) {
  const label = kind === 'event' ? 'Event' : 'Campaign';
  const placeLabel = kind === 'event' ? 'Lokasi' : 'Kanal';
  const { data, loadError, reload, busy, error, message, run, clear } = useWork<Data>(client, 'runtut_work_plans', workspace, kind);
  const editor = useReferenceEditor();
  const [view, setView] = useState<'table' | 'calendar'>('table');
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<'detail' | 'edit' | 'reject' | 'finish'>('detail');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const sorting = useSort<Plan>([{ id: 'name', label: 'Nama', value: row => row.name }, { id: 'date', label: 'Tanggal mulai', value: row => row.starts_on, desc: true },
    { id: 'place', label: placeLabel, value: row => row.place }, { id: 'pic', label: 'PIC', value: row => row.pic_name },
    ...(data?.manager || data?.items.some(item => item.mine) ? [{ id: 'budget', label: 'Anggaran', value: (row: Plan) => row.budget, desc: true }, { id: 'spend', label: 'Realisasi', value: (row: Plan) => row.spend, desc: true }] : []),
    { id: 'status', label: 'Status', value: row => statuses.indexOf(statusOf(row)) }], 'Tanggal terbaru');
  if (!data) return loadError
    ? <p role="alert" className="rt-notice" data-tone="danger">{label} gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label={`Memuat ${label}…`} />;

  const { manager } = data;
  const term = query.trim().toLowerCase();
  const waiting = data.items.filter(item => item.status === 'diajukan').length;
  const rows = sorting.sort(data.items.filter(item => (!term || [item.name, item.code, item.pic_name, item.place].some(text => text?.toLowerCase().includes(term)))
    && (!status || statusOf(item) === status) && (!mineOnly || item.mine)));
  const selected = data.items.find(item => item.id === openId);
  const editing = mode === 'edit' ? selected : undefined;
  function show(id: string | null, next: typeof mode) { clear(); setOpenId(id); setMode(next); editor.show(); }
  function close(saved = false) { setOpenId(null); setMode('detail'); editor.close(saved); }
  async function submit(event: FormEvent<HTMLFormElement>, action: string, extra: Record<string, unknown>, done: string) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (await run(action, { ...fields, ...extra, id: selected?.id, revision: selected?.revision }, done)) close(true);
  }
  async function act(plan: Plan, action: string, extra: Record<string, unknown>, done: string) {
    if (await run(action, { ...extra, id: plan.id, revision: plan.revision }, done)) close(true);
  }
  const canEdit = (plan: Plan) => !readOnly && plan.status !== 'dibatalkan' && (manager || (plan.mine && ['diajukan', 'ditolak'].includes(plan.status)));
  const canFinish = (plan: Plan) => !readOnly && (manager || plan.mine) && ['disetujui', 'selesai'].includes(plan.status);
  const canCancel = (plan: Plan) => !readOnly && (['diajukan', 'ditolak'].includes(plan.status) ? manager || plan.mine : manager && plan.status === 'disetujui');
  const showCosts = manager || data.items.some(item => item.mine);

  return <div className="space-y-4">
    <div className="rt-actions work-actions">
      {!readOnly && <Button ref={editor.addButtonRef} type="button" onClick={() => show(null, 'edit')}>{manager ? `Tambah ${label}` : `Ajukan ${label}`}</Button>}
      <ViewSwitch view={view} onChange={setView} />
    </div>
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && !editor.open && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    {manager && waiting > 0 && status !== 'Menunggu persetujuan' && <p className="rt-notice">{waiting} {label.toLowerCase()} menunggu persetujuan.{' '}
      <button type="button" className="work-link" onClick={() => { setStatus('Menunggu persetujuan'); setView('table'); }}>Lihat</button></p>}

    {editor.open && mode === 'edit' && <form key={editing?.id ?? 'new'} ref={editor.formRef} className="rt-card work-form" aria-label={editing ? `Ubah ${label}` : `${label} baru`}
      onSubmit={event => void submit(event, 'save', { kind }, editing ? 'Perubahan disimpan.' : manager ? `${label} ditambahkan.` : `${label} diajukan ke manager.`)}>
      <h2>{editing ? `Ubah ${label}` : manager ? `${label} baru` : `Ajukan ${label}`}</h2>
      {error && <p role="alert" className="rt-notice work-wide" data-tone="danger">{error}</p>}
      <label className="rt-label work-wide">Nama {label}<input className="rt-input" name="name" required maxLength={160} defaultValue={editing?.name} disabled={busy} /></label>
      <label className="rt-label">Tanggal mulai<input className="rt-input" name="starts_on" type="date" required defaultValue={editing?.starts_on ?? ''} disabled={busy} /></label>
      <label className="rt-label">Tanggal selesai (opsional)<input className="rt-input" name="ends_on" type="date" defaultValue={editing?.ends_on ?? ''} disabled={busy} /></label>
      <label className="rt-label">Anggaran (Rp)<input className="rt-input" name="budget" type="number" min="0" max="99999999999999.99" step="0.01" required defaultValue={editing?.budget ?? ''} disabled={busy} /></label>
      <label className="rt-label">{placeLabel} (opsional)<input className="rt-input" name="place" maxLength={160} defaultValue={editing?.place ?? ''} disabled={busy}
        placeholder={kind === 'event' ? 'Misalnya Aula RS' : 'Misalnya Instagram Ads'} /></label>
      {manager && <label className="rt-label">PIC<select className="rt-input" name="pic" required disabled={busy}
        defaultValue={editing?.pic ?? data.people.find(person => person.me)?.id ?? ''}>
        {data.people.map(person => <option key={person.id} value={person.id}>{person.name}{person.me ? ' (saya)' : ''}</option>)}
      </select></label>}
      <label className="rt-label work-wide">Catatan (opsional)<textarea className="rt-input" name="note" maxLength={2000} defaultValue={editing?.note ?? ''} disabled={busy} /></label>
      <div className="rt-actions work-wide">
        <Button type="submit" loading={busy} disabled={busy}>{editing?.status === 'ditolak' && !manager ? 'Ajukan lagi' : editing ? 'Simpan perubahan' : manager ? `Tambah ${label}` : 'Ajukan'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Batal</Button>
      </div>
    </form>}

    {editor.open && selected && mode !== 'edit' && <section className="rt-card space-y-4" aria-label={`Rincian ${selected.name}`}>
      <div className="work-detail-head"><div>
        <h2>{selected.name}</h2><p className="text-sm text-muted">{selected.code}</p></div>
        <Badge size="md" dot tone={tones[statusOf(selected)]}>{statusOf(selected)}</Badge>
      </div>
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      {selected.review_note && <p className="rt-notice" data-tone={selected.status === 'ditolak' ? 'danger' : undefined}>Catatan manager: {selected.review_note}</p>}
      <dl className="rt-dl">
        {([['Tanggal', period(selected)], [placeLabel, selected.place ?? '—'], ['PIC', selected.pic_name],
          ...(selected.creator_name ? [['Diajukan oleh', selected.creator_name]] : []),
          ...('budget' in selected ? [['Anggaran', money(selected.budget)], ['Realisasi', money(selected.spend)]] : []),
        ] as string[][]).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      {selected.note && <p className="whitespace-pre-wrap break-words">{selected.note}</p>}
      {mode === 'reject' && <form ref={editor.formRef} className="space-y-3" onSubmit={event => void submit(event, 'review', { decision: 'ditolak' }, `${label} ditolak.`)}>
        <label className="rt-label">Alasan penolakan<input className="rt-input" name="review_note" required maxLength={500} disabled={busy} autoFocus /></label>
        <div className="rt-actions"><Button type="submit" loading={busy} disabled={busy}>Tolak {label.toLowerCase()}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setMode('detail')}>Batal</Button></div>
      </form>}
      {mode === 'finish' && <form ref={editor.formRef} className="space-y-3" onSubmit={event => void submit(event, 'finish', {}, `${label} ditandai selesai.`)}>
        <label className="rt-label">Realisasi biaya (Rp)<input className="rt-input" name="spend" type="number" min="0" max="99999999999999.99" step="0.01" required
          defaultValue={selected.status === 'selesai' || selected.spend ? selected.spend ?? '' : ''} disabled={busy} autoFocus /></label>
        <div className="rt-actions"><Button type="submit" loading={busy} disabled={busy}>{selected.status === 'selesai' ? 'Simpan realisasi' : 'Tandai selesai'}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setMode('detail')}>Batal</Button></div>
      </form>}
      {mode === 'detail' && <div className="rt-actions">
        {manager && selected.status === 'diajukan' && <>
          <Button type="button" loading={busy} disabled={busy} onClick={() => void act(selected, 'review', { decision: 'disetujui' }, `${label} disetujui.`)}>Setujui</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => { clear(); setMode('reject'); }}>Tolak</Button></>}
        {canFinish(selected) && <Button type="button" variant={selected.status === 'selesai' ? 'secondary' : 'primary'} disabled={busy}
          onClick={() => { clear(); setMode('finish'); }}>{selected.status === 'selesai' ? 'Ubah realisasi' : 'Tandai selesai'}</Button>}
        {canEdit(selected) && <Button type="button" variant="secondary" disabled={busy} onClick={() => show(selected.id, 'edit')}>{selected.status === 'ditolak' && !manager ? 'Perbaiki dan ajukan lagi' : 'Ubah'}</Button>}
        {canCancel(selected) && <Button type="button" variant="ghost" disabled={busy}
          onClick={() => void act(selected, 'cancel', {}, `${label} dibatalkan.`)}>Batalkan {label.toLowerCase()}</Button>}
        <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Tutup</Button>
      </div>}
    </section>}

    <ListTools active={Number(Boolean(status)) + Number(mineOnly)} sorting={sorting} search={<label className="rt-label">Cari {label}<input type="search" className="rt-input" value={query} maxLength={160} placeholder="Nama, kode, atau PIC" onChange={event => setQuery(event.target.value)} /></label>}>
      <label className="rt-label">Status<select className="rt-input" value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">Semua status</option>{statuses.map(name => <option key={name}>{name}</option>)}</select></label>
      <label className="work-check"><input type="checkbox" checked={mineOnly} onChange={event => setMineOnly(event.target.checked)} />Milik saya</label>
    </ListTools>
    {loadError && <p role="alert" className="rt-notice" data-tone="danger">Daftar terbaru gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>}
    {view === 'calendar' ? <WorkCalendar label={`Kalender ${label}`} onOpen={id => show(id, 'detail')}
      items={rows.filter(row => status || !['ditolak', 'dibatalkan'].includes(row.status)).map(row => ({ id: row.id, title: row.name, starts_on: row.starts_on, ends_on: row.ends_on, tone: tones[statusOf(row)],
        detail: <span className="text-sm text-muted">{statusOf(row)} · {row.pic_name}</span> }))} />
      : rows.length === 0 ? <p className="rt-empty">{data.items.length ? `Tidak ada ${label.toLowerCase()} yang cocok.` : `Belum ada ${label.toLowerCase()}.`}</p>
      : <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label={`Daftar ${label}`}><table className="rt-table">
        <thead><tr><SortHead sorting={sorting} id="name">{label}</SortHead><SortHead sorting={sorting} id="date">Tanggal</SortHead><SortHead sorting={sorting} id="place">{placeLabel}</SortHead><SortHead sorting={sorting} id="pic">PIC</SortHead>
          {showCosts && <><SortHead sorting={sorting} id="budget" className="rt-num">Anggaran</SortHead><SortHead sorting={sorting} id="spend" className="rt-num">Realisasi</SortHead></>}<SortHead sorting={sorting} id="status">Status</SortHead></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} data-selected={row.id === openId || undefined}>
          <th scope="row"><button type="button" className="work-link" onClick={() => show(row.id, 'detail')}><RowName>{row.name}</RowName></button></th>
          <td className="work-nowrap" data-label="Tanggal">{period(row)}</td><td data-label={placeLabel}>{row.place ?? '—'}</td><td data-label="PIC">{row.pic_name}</td>
          {showCosts && <><td className="rt-num" data-label="Anggaran">{money(row.budget)}</td><td className="rt-num" data-label="Realisasi">{money(row.spend)}</td></>}
          <td data-label="Status"><Badge size="md" dot tone={tones[statusOf(row)]}>{statusOf(row)}</Badge></td>
        </tr>)}</tbody></table></div>}
  </div>;
}
