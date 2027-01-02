import { useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import DealWinForm, { type Closing } from './DealWinForm';
import ListTools, { SortHead, useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import RowName from './components/RowName';
import WorkCalendar, { ViewSwitch, todayJakarta } from './components/WorkCalendar';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import { useReferenceEditor } from './components/useReferenceEditor';
import { showDate, useWork, type Person } from './useWork';
import './work.css';

type Log = { id: number; from: string | null; to: string; note: string | null; at: string; actor: string };
type Deal = Closing & {
  id: string; can_edit: boolean; name: string; partner_type: string | null; contact: string | null; channel: string | null; stage: string; value: number | null;
  next_step: string | null; next_on: string | null; note: string | null; lost_reason: string | null; revision: number; pic: string; pic_name: string;
  closed_at: string | null; partner_id: string | null; synced: boolean; crm_open: boolean; log: Log[];
};
type Data = { manager: boolean; registrar: boolean; people: Person[]; types: string[]; items: Deal[] };
const openStages = ['Prospek', 'Kualifikasi', 'Proposal', 'Negosiasi'];
const tones: Record<string, BadgeTone> = { Prospek: 'neutral', Kualifikasi: 'info', Proposal: 'info', Negosiasi: 'warning', Menang: 'success', Kalah: 'danger' };
const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', notation: 'compact', maximumFractionDigits: 1 });
const money = (value: number | null) => value == null ? '—' : currency.format(value);
const moment = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
const waitingSync = (deal: Deal) => deal.stage === 'Menang' && !deal.synced;
const isOpen = (deal: Deal) => openStages.includes(deal.stage);

export default function PartnerDeals({ client, workspace, readOnly = false, onOpenCrm }: {
  client: SupabaseClient; workspace: string; readOnly?: boolean; onOpenCrm?: (partner: string) => void;
}) {
  const { data, loadError, reload, busy, error, message, run, clear } = useWork<Data>(client, 'runtut_partner_deals', workspace);
  const editor = useReferenceEditor();
  const [view, setView] = useState<'table' | 'calendar'>('table');
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<'detail' | 'edit' | 'progress' | 'win' | 'lose' | 'delete'>('detail');
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState('open');
  const [pic, setPic] = useState('');
  const sorting = useSort<Deal>([{ id: 'name', label: 'Nama mitra', value: row => row.name }, { id: 'stage', label: 'Tahap', value: row => [...openStages, 'Menang', 'Kalah'].indexOf(row.stage) },
    { id: 'value', label: 'Perkiraan nilai', value: row => row.value, desc: true }, { id: 'next', label: 'Tanggal langkah berikutnya', value: row => row.next_on }, { id: 'pic', label: 'PIC', value: row => row.pic_name }], 'Langkah terdekat');
  if (!data) return loadError
    ? <p role="alert" className="rt-notice" data-tone="danger">Pipeline gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat pipeline…" />;
  const { manager, registrar } = data;
  const term = query.trim().toLowerCase();
  const pics = new Map(data.items.map(item => [item.pic, item.pic_name]));
  const rows = sorting.sort(data.items.filter(item => (!pic || item.pic === pic) && (!stage || (stage === 'open' ? isOpen(item) : item.stage === stage))
    && (!term || [item.name, item.partner_type, item.contact, item.pic_name].some(text => text?.toLowerCase().includes(term)))));
  const selected = data.items.find(item => item.id === openId);
  const editing = mode === 'edit' ? selected : undefined;
  const editable = !readOnly && Boolean(selected?.can_edit);
  function show(id: string | null, next: typeof mode) { clear(); setOpenId(id); setMode(next); editor.show(); }
  function close(saved = false) { setOpenId(null); setMode('detail'); editor.close(saved); }
  async function send(action: string, fields: Record<string, unknown>, done: Parameters<typeof run>[2]) {
    if (await run(action, { ...fields, id: selected?.id, revision: selected?.revision }, done)) close(true);
  }
  function submit(event: FormEvent<HTMLFormElement>, action: string, done: string) {
    event.preventDefault();
    void send(action, Object.fromEntries(new FormData(event.currentTarget)), done);
  }
  const cancel = <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); setMode('detail'); }}>Batal</Button>;
  const late = (deal: Deal) => isOpen(deal) && deal.next_on != null && deal.next_on < todayJakarta();

  return <div className="space-y-4">
    <div className="rt-actions work-actions">
      {!readOnly && <Button ref={editor.addButtonRef} type="button" onClick={() => show(null, 'edit')}>Tambah mitra</Button>}
      <ViewSwitch view={view} onChange={setView} />
    </div>
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && !editor.open && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}

    {editor.open && mode === 'edit' && <form key={editing?.id ?? 'new'} ref={editor.formRef} className="rt-card work-form" aria-label={editing ? 'Ubah mitra' : 'Mitra baru'}
      onSubmit={event => submit(event, 'save', editing ? 'Data mitra diperbarui.' : 'Mitra masuk pipeline.')}>
      <h2>{editing ? 'Ubah mitra' : 'Mitra baru'}</h2>
      {error && <p role="alert" className="rt-notice work-wide" data-tone="danger">{error}</p>}
      <label className="rt-label work-wide">Nama mitra<input className="rt-input" name="name" required maxLength={200} defaultValue={editing?.name} disabled={busy} placeholder="Perusahaan, asuransi, sekolah, atau faskes" /></label>
      <label className="rt-label">Tipe mitra (opsional)<select className="rt-input" name="partner_type" defaultValue={editing?.partner_type ?? ''} disabled={busy}>
        <option value="">Belum ditentukan</option>{data.types.map(type => <option key={type}>{type}</option>)}</select></label>
      {!editing && <label className="rt-label">Tahap awal<select className="rt-input" name="stage" disabled={busy}>{openStages.map(name => <option key={name}>{name}</option>)}</select></label>}
      <label className="rt-label">Nama kontak (opsional)<input className="rt-input" name="contact" maxLength={160} defaultValue={editing?.contact ?? ''} disabled={busy} /></label>
      <label className="rt-label">Telepon atau email (opsional)<input className="rt-input" name="channel" maxLength={160} defaultValue={editing?.channel ?? ''} disabled={busy} /></label>
      <label className="rt-label">Perkiraan nilai per tahun (Rp, opsional)<input className="rt-input" name="value" type="number" min="0" max="99999999999999.99" step="0.01" defaultValue={editing?.value ?? ''} disabled={busy} /></label>
      {manager && <label className="rt-label">PIC<select className="rt-input" name="pic" required disabled={busy} defaultValue={editing?.pic ?? data.people.find(person => person.me)?.id ?? ''}>
        {data.people.map(person => <option key={person.id} value={person.id}>{person.name}{person.me ? ' (saya)' : ''}</option>)}</select></label>}
      <label className="rt-label">Langkah berikutnya (opsional)<input className="rt-input" name="next_step" maxLength={300} defaultValue={editing?.next_step ?? ''} disabled={busy} placeholder="Misalnya presentasi ke HRD" /></label>
      <label className="rt-label">Tanggal langkah berikutnya (opsional)<input className="rt-input" name="next_on" type="date" defaultValue={editing?.next_on ?? ''} disabled={busy} /></label>
      <label className="rt-label work-wide">Catatan (opsional)<textarea className="rt-input" name="note" maxLength={2000} defaultValue={editing?.note ?? ''} disabled={busy} /></label>
      <div className="rt-actions work-wide"><Button type="submit" loading={busy} disabled={busy}>{editing ? 'Simpan perubahan' : 'Simpan mitra'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Batal</Button></div>
    </form>}

    {editor.open && selected && mode !== 'edit' && <section className="rt-card space-y-4" aria-label={`Rincian ${selected.name}`}>
      <div className="work-detail-head"><div><h2>{selected.name}</h2>{selected.partner_type && <p className="text-sm text-muted">{selected.partner_type}</p>}</div>
        <Badge size="md" dot tone={tones[selected.stage]}>{selected.stage}</Badge></div>
      {error && mode !== 'win' && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      {waitingSync(selected) && mode !== 'win' && <p className="rt-notice">{registrar ? 'Periksa data closing ini sebelum masuk CRM.' : 'Menunggu konfirmasi manager sebelum masuk CRM.'}</p>}
      {selected.lost_reason && <p className="rt-notice" data-tone="danger">Alasan kalah: {selected.lost_reason}</p>}
      <dl className="rt-dl">{([['Perkiraan nilai', money(selected.value)], ['PIC', selected.pic_name], ['Kontak', [selected.contact, selected.channel].filter(Boolean).join(' · ') || '—'],
        ...(isOpen(selected) ? [['Langkah berikutnya', selected.next_step ?? '—'], ['Tanggal', showDate(selected.next_on)]] : []),
        ...(selected.partner_name ? [['Mitra di CRM', selected.partner_name], ['Penjamin pembayaran', selected.payers.join(', ')], ['Dokumen', `${selected.contract_kind} · ${selected.contract_number}`],
          ['Masa berlaku', `${showDate(selected.contract_starts_on)} – ${showDate(selected.contract_ends_on)}`]] : []),
      ] as string[][]).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {selected.note && <p className="whitespace-pre-wrap break-words">{selected.note}</p>}

      {mode === 'progress' && <form ref={editor.formRef} className="work-form" aria-label="Perbarui tahap" onSubmit={event => submit(event, 'progress', 'Progres dicatat.')}>
        <label className="rt-label">Tahap<select className="rt-input" name="stage" defaultValue={isOpen(selected) ? selected.stage : 'Negosiasi'} disabled={busy}>
          {openStages.map(name => <option key={name}>{name}</option>)}</select></label>
        <label className="rt-label">{waitingSync(selected) ? 'Alasan dikembalikan' : 'Catatan progres (opsional)'}<input className="rt-input" name="log_note" maxLength={1000} required={waitingSync(selected)} disabled={busy} /></label>
        <label className="rt-label">Langkah berikutnya (opsional)<input className="rt-input" name="next_step" maxLength={300} defaultValue={selected.next_step ?? ''} disabled={busy} /></label>
        <label className="rt-label">Tanggal langkah berikutnya (opsional)<input className="rt-input" name="next_on" type="date" defaultValue={selected.next_on ?? ''} disabled={busy} /></label>
        <div className="rt-actions work-wide"><Button type="submit" loading={busy} disabled={busy}>Simpan progres</Button>{cancel}</div>
      </form>}
      {mode === 'lose' && <form ref={editor.formRef} className="space-y-3" onSubmit={event => submit(event, 'lose', 'Mitra ditandai kalah.')}>
        <label className="rt-label">Alasan kalah<input className="rt-input" name="lost_reason" required maxLength={500} disabled={busy} /></label>
        <div className="rt-actions"><Button type="submit" loading={busy} disabled={busy}>Tandai kalah</Button>{cancel}</div>
      </form>}
      {mode === 'win' && <DealWinForm key={selected.id} client={client} workspace={workspace} name={selected.name} closing={selected.stage === 'Menang' ? selected : undefined}
        registrar={registrar} busy={busy} error={error} formRef={editor.formRef} onCancel={() => { clear(); setMode('detail'); }}
        onSubmit={fields => void send('win', fields, result => (result as { synced?: boolean } | null)?.synced
          ? 'Mitra menang dan sudah masuk CRM.' : 'Mitra ditandai menang. Menunggu konfirmasi manager.')} />}
      {mode === 'delete' && <div className="rt-notice space-y-2" data-tone="danger"><p>Hapus mitra ini beserta riwayatnya? Data tidak bisa dikembalikan.</p>
        <div className="rt-actions"><Button type="button" loading={busy} disabled={busy} onClick={() => void send('delete', {}, 'Mitra dihapus.')}>Hapus mitra</Button>{cancel}</div></div>}

      {mode === 'detail' && <div className="rt-actions">
        {editable && isOpen(selected) && <><Button type="button" disabled={busy} onClick={() => show(selected.id, 'progress')}>Perbarui tahap</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => show(selected.id, 'win')}>Menang</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => show(selected.id, 'lose')}>Kalah</Button></>}
        {editable && selected.stage === 'Kalah' && <Button type="button" variant="secondary" disabled={busy} onClick={() => show(selected.id, 'progress')}>Buka lagi</Button>}
        {editable && waitingSync(selected) && <Button type="button" variant={registrar ? 'primary' : 'secondary'} disabled={busy} onClick={() => show(selected.id, 'win')}>{registrar ? 'Periksa dan masukkan ke CRM' : 'Ubah data closing'}</Button>}
        {editable && waitingSync(selected) && registrar && <Button type="button" variant="secondary" disabled={busy} onClick={() => show(selected.id, 'progress')}>Kembalikan</Button>}
        {selected.crm_open && onOpenCrm && <Button type="button" onClick={() => onOpenCrm(selected.partner_id!)}>Buka di CRM</Button>}
        {editable && selected.stage !== 'Menang' && <><Button type="button" variant="ghost" disabled={busy} onClick={() => show(selected.id, 'edit')}>Ubah</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); setMode('delete'); }}>Hapus</Button></>}
        <Button type="button" variant="ghost" disabled={busy} onClick={() => close()}>Tutup</Button>
      </div>}
      <div className="space-y-2"><h3 className="font-semibold">Riwayat</h3>
        <ol className="work-log text-sm">{selected.log.map(entry => <li key={entry.id}>
          <p className="font-semibold">{entry.from === null ? `Masuk di tahap ${entry.to}` : entry.from === entry.to ? entry.to : `${entry.from} ke ${entry.to}`}</p>
          {entry.note && <p className="whitespace-pre-wrap">{entry.note}</p>}
          <p className="text-muted">{moment.format(new Date(entry.at))} · {entry.actor}</p></li>)}</ol></div>
    </section>}

    <div className="work-stages" role="group" aria-label="Saring menurut tahap">{openStages.map(name => {
      const items = data.items.filter(item => item.stage === name);
      const total = items.reduce((sum, item) => sum + (item.value ?? 0), 0);
      return <button type="button" key={name} aria-pressed={stage === name} onClick={() => setStage(stage === name ? 'open' : name)}>
        <span>{name}</span><strong>{items.length}</strong><span>{total ? compact.format(total) : items.length ? 'Nilai belum diisi' : 'Kosong'}</span></button>;
    })}</div>
    <ListTools active={Number(stage !== 'open') + Number(Boolean(pic))} sorting={sorting} search={<label className="rt-label">Cari mitra<input type="search" className="rt-input" value={query} maxLength={160} placeholder="Nama, tipe, kontak, atau PIC" onChange={event => setQuery(event.target.value)} /></label>}>
      <label className="rt-label">Tahap<select className="rt-input" value={stage} onChange={event => setStage(event.target.value)}>
        <option value="open">Masih berjalan</option><option value="">Semua tahap</option>{[...openStages, 'Menang', 'Kalah'].map(name => <option key={name}>{name}</option>)}</select></label>
      {pics.size > 1 && <label className="rt-label">PIC<select className="rt-input" value={pic} onChange={event => setPic(event.target.value)}>
        <option value="">Semua PIC</option>{[...pics].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
    </ListTools>
    {loadError && <p role="alert" className="rt-notice" data-tone="danger">Daftar terbaru gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>}
    {view === 'calendar' ? <WorkCalendar label="Kalender langkah berikutnya" onOpen={id => show(id, 'detail')}
      items={rows.filter(isOpen).map(row => ({ id: row.id, title: row.name, starts_on: row.next_on, tone: late(row) ? 'danger' : tones[row.stage],
        detail: <span className="text-sm text-muted">{row.next_step ?? row.stage} · {row.pic_name}</span> }))} />
      : rows.length === 0 ? <p className="rt-empty">{data.items.length ? 'Tidak ada mitra yang cocok.' : 'Belum ada mitra di pipeline.'}</p>
      : <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Daftar pipeline"><table className="rt-table">
        <thead><tr><SortHead sorting={sorting} id="name">Mitra</SortHead><SortHead sorting={sorting} id="stage">Tahap</SortHead><SortHead sorting={sorting} id="value" className="rt-num">Perkiraan nilai</SortHead><th scope="col">Langkah berikutnya</th><SortHead sorting={sorting} id="next">Tanggal</SortHead><SortHead sorting={sorting} id="pic">PIC</SortHead></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} data-selected={row.id === openId || undefined}>
          <th scope="row"><button type="button" className="work-link" onClick={() => show(row.id, 'detail')}><RowName>{row.name}</RowName></button>{row.partner_type && <small>{row.partner_type}</small>}</th>
          <td data-label="Tahap"><Badge size="md" dot tone={tones[row.stage]}>{row.stage}</Badge>{waitingSync(row) && <small>Menunggu konfirmasi</small>}</td>
          <td className="rt-num" data-label="Perkiraan nilai">{money(row.value)}</td><td data-label="Langkah berikutnya">{row.next_step ?? '—'}</td>
          <td className="work-nowrap" data-label="Tanggal">{showDate(row.next_on)}{late(row) && <small className="work-late">Terlambat</small>}</td><td data-label="PIC">{row.pic_name}</td>
        </tr>)}</tbody></table></div>}
  </div>;
}
