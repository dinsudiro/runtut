import RowName from './components/RowName';
import { Button } from './components/affectui/button-clean';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import './campaign-leads.css';
import type { SupabaseClient } from '@supabase/supabase-js';

type Lead = { id: string; name: string; phone: string; service: string; interest: string; campaign_id: string; pic_id: string | null; stage: string; status: string; received_on: string | null; visit_id: string | null; revenue: number | null; registration: string | null };
type Followup = { id: string; lead_id: string; actor: string | null; channel: string; outcome: string; note: string; next_action: string | null; due_at: string | null; done_at: string | null; created_at: string };
type Visit = { id: string; patient_name: string; registration: string | null; discharged_on: string | null; unit: string | null; payer_name: string | null; revenue: number | null };
type Data = { leads: Lead[]; followups: Followup[]; campaigns: { id: string; code: string; name: string }[]; profiles: { id: string; name: string }[] };
type Row = { id: string; cells: (string | number | null)[]; action?: React.ReactNode; display?: Record<number, React.ReactNode> };
const money = (value: number | null) => value == null ? '—' : new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 }).format(value);
const time = (value: string | null) => value ? new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'short' }) : '—';
const leadDate = (value: string | null) => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z')) : 'Perlu cek';
const input = 'rt-input';
const tones: Record<string, BadgeTone> = {
  Terkonversi: 'success', Selesai: 'success', Terjadwal: 'info',
  'Dalam Follow-up': 'info', 'Hari ini': 'warning', Terlambat: 'danger',
  Hot: 'danger', Warm: 'warning',
};

function Table({ columns, rows, actions = false, desc = true, initialColumn = 0 }: { columns: string[]; rows: Row[]; actions?: boolean; desc?: boolean; initialColumn?: number }) {
  const [sort, setSort] = useState({ index: initialColumn, desc });
  const sorted = [...rows].sort((a, b) => {
    const x = a.cells[sort.index], y = b.cells[sort.index];
    if (x == null || y == null) return x == null ? y == null ? 0 : 1 : -1;
    const order = columns[sort.index] === 'Minat' ? ['Hot', 'Warm', 'Cold'].indexOf(String(x)) - ['Hot', 'Warm', 'Cold'].indexOf(String(y)) : typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'id', { numeric: true });
    return sort.desc ? -order : order;
  });
  return <><div className="leads-sort">
    <label className="rt-label">Urutkan<select className={input} value={sort.index} onChange={e => setSort({ index: Number(e.target.value), desc: false })}>
      {columns.map((label, index) => <option key={label} value={index}>{label}</option>)}</select></label>
    <Button variant="secondary" type="button" onClick={() => setSort({ ...sort, desc: !sort.desc })}>{sort.desc ? 'Menurun ↓' : 'Menaik ↑'}</Button>
  </div><div className="rt-table-wrap rt-cards leads-table-wrap" tabIndex={0} role="region" aria-label="Tabel dapat digeser">
    <table className="rt-table leads-table"><thead><tr>{columns.map((label, index) =>
      <th key={label} scope="col" aria-sort={index === sort.index ? sort.desc ? 'descending' : 'ascending' : 'none'}>
        <button className="px-3 py-3" onClick={() => setSort({ index, desc: index === sort.index ? !sort.desc : false })}>{label} {index === sort.index ? sort.desc ? '↓' : '↑' : '↕'}</button>
      </th>)}{actions && <th scope="col" className="px-3">Aksi</th>}</tr></thead>
    <tbody>{sorted.map(row => <tr key={row.id} >{row.cells.map((value, index) =>
      index === 0 ? <th key={index} scope="row">{row.display?.[index] ?? (columns[index] === 'Waktu' ? time(value == null ? null : String(value)) : value == null ? '—' : <RowName>{String(value)}</RowName>)}</th> :
        <td key={index} data-label={columns[index]} className={columns[index] === 'Pendapatan' ? 'rt-num' : undefined}>
          {row.display?.[index] ?? (value == null ? '—' : columns[index] === 'Pendapatan' ? money(Number(value)) :
            ['Follow-up', 'Jatuh tempo'].includes(columns[index]) ? time(String(value)) : ['Minat','Status'].includes(columns[index]) ?
              <Badge size="md" dot tone={tones[String(value)] ?? 'neutral'}>{value}</Badge> : value)}
        </td>)}
      {actions && <td className="px-3 py-2" data-action="">{row.action}</td>}</tr>)}</tbody></table>
    {!rows.length && <p className="p-3 text-sm">Tidak ada data yang cocok.</p>}
  </div></>;
}

export default function CampaignLeads({ client, workspace, canLink, readOnly = false }: { client: SupabaseClient; workspace: string; canLink: boolean; readOnly?: boolean }) {
  const [data, setData] = useState<Data>();
  const [tab, setTab] = useState('Daftar Lead');
  const [filter, setFilter] = useState<Record<string, string>>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const visitSearch = useRef<HTMLInputElement>(null);
  const confirmationHeading = useRef<HTMLParagraphElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [panel, setPanel] = useState<{ mode: 'profile' | 'edit' | 'history' | 'followup' | 'link'; id?: string }>();
  const [confirmation, setConfirmation] = useState<{
    payload: Record<string, unknown>; previous: string; next: string;
  }>();
  const [visits, setVisits] = useState<Visit[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const r = await client.rpc('runtut_campaign_leads', { w: workspace, action: 'list' }).returns<Data>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (r.error) setError(r.error.message); else setData(r.data ?? undefined);
      } catch { if (!abort.signal.aborted) setError('Daftar lead gagal dimuat.'); }
    })();
    return () => abort.abort();
  }, [client, workspace, reload]);
  const lead = data?.leads.find(l => l.id === panel?.id);
  const nextFollowup = data?.followups.filter(f => f.lead_id === lead?.id && f.due_at && !f.done_at)
    .sort((a, b) => Date.parse(a.due_at!) - Date.parse(b.due_at!))[0];
  const campaign = (id: string) => data?.campaigns.find(c => c.id === id)?.code ?? '—';
  const pic = (id: string | null) => data?.profiles.find(p => p.id === id)?.name ?? '—';
  const choose = (key: string, value: string) => setFilter(old => ({ ...old, [key]: value }));
  const show = (mode: NonNullable<typeof panel>['mode'], id?: string) => {
    if (!panel) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError(''); setVisits([]); setSearched(false); setConfirmation(undefined); setPanel({ mode, id });
    requestAnimationFrame(() => (mode === 'link' ? visitSearch.current : detailHeading.current)?.focus());
  };
  const close = () => {
    setConfirmation(undefined);
    setPanel(undefined);
    requestAnimationFrame(() => opener.current?.focus());
  };
  async function mutate(action: string, payload: Record<string, unknown>) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const r = await client.rpc('runtut_campaign_leads', { w: workspace, action, payload });
      if (action === 'link' && r.error?.code === 'PT412') {
        const d = JSON.parse(r.error.details) as { id: string; version: number; previous: string; next: string };
        setConfirmation({ previous: d.previous, next: d.next,
          payload: { ...payload, confirm_touchpoint_id: d.id, confirm_touchpoint_version: d.version } });
        requestAnimationFrame(() => confirmationHeading.current?.focus());
      } else if (r.error) setError(r.error.message);
      else {
        setConfirmation(undefined);
        if (action === 'link' || action === 'unlink') show('profile', String(payload.id)); else close();
        setReload(x => x + 1);
      }
    } catch { setError('Perubahan gagal disimpan.'); } finally { setBusy(false); }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (fields.due_at) fields.due_at = String(fields.due_at) + '+07:00';
    void mutate(panel?.mode === 'followup' ? 'followup' : 'save', { ...fields, id: panel?.id });
  }
  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true); setError(''); setVisits([]); setSearched(false); setConfirmation(undefined);
    try {
      const r = await client.rpc('hospitalops_patient_search_page_v2', {
        target_workspace: workspace, before_id: null, page_size: 25, search_text: String(f.get('name')).trim(),
        discharged_from: f.get('from') || null, discharged_to: f.get('to') || null, visit_unit: f.get('unit') || null, payer_type: null,
      }).returns<{ rows: Visit[] }>();
      if (r.error) setError(r.error.message); else { setVisits(r.data?.rows ?? []); setSearched(true); }
    } catch { setError('Pencarian gagal.'); } finally { setBusy(false); }
  }
  const opts = (key: string, label: string, options: { id: string; name: string }[]) =>
    <label className="rt-label">{label}<select className={input} value={filter[key] ?? ''} onChange={e => choose(key, e.target.value)}>
      <option value="">Semua</option>{options.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;
  const values = (items: string[]) => items.map(name => ({ id: name, name }));
  const stages = ['Baru', 'Dalam Follow-up', 'Terkonversi', 'Ditutup'];
  const interests = ['Hot', 'Warm', 'Cold'];
  const agendaStatus = (f: Followup) => f.done_at ? 'Selesai' : !f.due_at ? '—' : Date.parse(f.due_at) < Date.now() ? 'Terlambat' :
    new Date(f.due_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }) === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }) ? 'Hari ini' : 'Terjadwal';
  const leads = data?.leads.filter(l => (!filter.q || (l.name + ' ' + l.phone).toLowerCase().includes(filter.q.toLowerCase()))
    && (!filter.campaign || l.campaign_id === filter.campaign) && (!filter.pic || l.pic_id === filter.pic)
    && (!filter.service || l.service === filter.service) && (!filter.interest || l.interest === filter.interest)
    && (!filter.status || l.status === filter.status)
    && (tab === 'Agenda Follow-up' || ((!filter.month || l.received_on?.startsWith(filter.month))
      && (!filter.dateStatus || (filter.dateStatus === 'Perlu cek' ? !l.received_on : Boolean(l.received_on)))))) ?? [];
  const campaignTotals = new Map<string, { leads: number; converted: number; revenue: number; review: number }>();
  for (const item of leads) {
    const totals = campaignTotals.get(item.campaign_id) ?? { leads: 0, converted: 0, revenue: 0, review: 0 };
    totals.leads++;
    if (!item.received_on) totals.review++;
    if (item.visit_id) {
      totals.converted++;
      totals.revenue += item.revenue ?? 0;
    }
    campaignTotals.set(item.campaign_id, totals);
  }
  const leadMap = new Map(leads.map(l => [l.id, l]));
  const followups = data?.followups.filter(f => leadMap.has(f.lead_id) && (!filter.channel || f.channel === filter.channel)
    && (!filter.outcome || f.outcome === filter.outcome) && (tab !== 'Agenda Follow-up' || Boolean(f.due_at) && (!filter.agenda || agendaStatus(f) === filter.agenda))
    && (!filter.month || (tab === 'Agenda Follow-up' ? f.due_at : f.created_at)?.startsWith(filter.month))) ?? [];
  const channels = ['WhatsApp', 'Telepon', 'Tatap muka', 'Lainnya'];
  return <div className="min-w-0 space-y-4">
    <div className={'leads-layout' + (panel ? ' leads-layout-open' : '')}>
      <section className="leads-list min-w-0 space-y-3" aria-label="Daftar dan agenda leads">
    <nav className="runtut-tabs" aria-label="Leads Campaign Ads">{['Daftar Lead', 'Agenda Follow-up', 'Rekap Campaign'].map(t => <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>{t}</button>)}</nav>
    {error && !panel && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
        <div className="leads-toolbar">
      <label className="rt-label">Cari lead<input className={input} value={filter.q ?? ''} onChange={e => choose('q', e.target.value)} placeholder="Nama atau nomor telepon" /></label>
          <Button variant="secondary"  aria-controls="leads-filters" aria-expanded={filterOpen}
            onClick={() => setFilterOpen(open => !open)}>Filter{Object.entries(filter).filter(([key, value]) => key !== 'q' && value).length ? ' · Aktif' : ''}</Button>
          {!readOnly && <Button  onClick={() => show('edit')}>+ Tambah Lead</Button>}
        </div>
        <section id="leads-filters" className="leads-toolbar rt-card" hidden={!filterOpen} aria-label="Filter lead">
      <label className="rt-label">{tab === 'Agenda Follow-up' ? 'Periode follow-up' : 'Periode lead masuk'}<input type="month" className={input} value={filter.month ?? ''} onChange={e => choose('month', e.target.value)} /></label>
      {tab !== 'Agenda Follow-up' && opts('dateStatus', 'Status tanggal lead', values(['Tercatat', 'Perlu cek']))}
      {opts('campaign', 'Campaign', data?.campaigns.map(c => ({ id: c.id, name: c.code })) ?? [])}
      {opts('service', 'Layanan', values([...new Set(data?.leads.map(l => l.service))].sort()))}
      {opts('interest', 'Minat', values(interests))}{opts('status', 'Status lead', values(stages))}
      {opts('pic', 'PIC', data?.profiles ?? [])}
      {tab === 'Jejak Follow-up' && <>{opts('channel', 'Kanal', values(channels))}{opts('outcome', 'Hasil', values([...new Set(data?.followups.map(f => f.outcome))].sort()))}</>}
      {tab === 'Agenda Follow-up' && opts('agenda', 'Status agenda', values(['Terlambat', 'Hari ini', 'Terjadwal', 'Selesai']))}
      <Button variant="ghost"  onClick={() => setFilter({})}>Reset filter</Button>
        </section>
    {!data && !error && <p role="status">Memuat lead…</p>}
    {data && (tab === 'Daftar Lead' ?
      <Table key={tab} initialColumn={1} columns={['Lead', 'Tanggal Lead Masuk', 'Campaign / Layanan', 'Minat', 'Follow-up', 'Status', 'Pendapatan']}
        rows={leads.map(l => ({ id: l.id, cells: [l.name, l.received_on, campaign(l.campaign_id) + ' · ' + l.service, l.interest,
          data.followups.find(f => f.lead_id === l.id && f.due_at && !f.done_at)?.due_at ?? null, l.status, l.revenue],
          display: { 1: l.received_on ? leadDate(l.received_on) : <Badge size="md" tone="warning">Perlu cek</Badge>, 0: <button className="leads-name text-left font-semibold underline" onClick={() => show('profile', l.id)}><RowName>{l.name}</RowName><span className="block text-xs font-normal opacity-80">{l.phone}</span></button> },
        }))} /> : tab === 'Rekap Campaign' ?
      <Table key={tab} desc={false} columns={['Campaign', 'Lead', 'Terkonversi', ...(canLink ? ['Pendapatan'] : []), 'Perlu cek']}
        rows={[...campaignTotals].map(([id, totals]) => ({
          id, cells: [data.campaigns.find(c => c.id === id)?.name ?? campaign(id), totals.leads, totals.converted,
            ...(canLink ? [totals.revenue] : []), totals.review],
        }))} /> :
      <Table key={tab} initialColumn={tab === 'Agenda Follow-up' ? 1 : 0} desc={tab !== 'Agenda Follow-up'} actions={tab === 'Agenda Follow-up'}
        columns={tab === 'Jejak Follow-up' ? ['Waktu', 'Lead', 'Petugas', 'Kanal', 'Hasil', 'Catatan', 'Tindak lanjut'] : ['Lead', 'Jatuh tempo', 'Minat', 'Campaign', 'PIC', 'Aksi berikutnya', 'Status']}
        rows={followups.map(f => { const l = leadMap.get(f.lead_id)!; return { id: f.id,
          cells: tab === 'Jejak Follow-up' ? [f.created_at, l.name, f.actor, f.channel, f.outcome, f.note, f.next_action ? f.next_action + ' · ' + time(f.due_at) : null] :
            [l.name, f.due_at, l.interest, campaign(l.campaign_id), pic(l.pic_id), f.next_action, agendaStatus(f)],
          action: readOnly || f.done_at ? '—' : <Button variant="secondary"  onClick={() => show('followup', l.id)}>Catat hasil / Jadwal ulang</Button> }; })} />)}
      </section>
    {panel && <section className="leads-detail rt-card min-w-0 space-y-4" aria-label="Rincian lead">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={detailHeading} tabIndex={-1} className="text-lg font-semibold">{lead?.name ?? 'Tambah Lead'}</h2>
        <Button variant="ghost"  disabled={busy} onClick={close}>Kembali ke daftar</Button>
      </div>
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      {lead && <nav className="runtut-tabs" aria-label="Detail Lead">
        <button aria-current={(['profile', 'edit', 'link'].includes(panel.mode)) ? 'page' : undefined} onClick={() => show('profile', lead.id)}>Ringkasan</button>
        <button aria-current={(panel.mode === 'history' || panel.mode === 'followup') ? 'page' : undefined} onClick={() => show('history', lead.id)}>Jejak Follow-up</button>
      </nav>}
      {(panel.mode === 'profile' || panel.mode === 'link') && lead && <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {lead.phone && <a className="underline" href={'tel:' + lead.phone}>{lead.phone}</a>}
          <Badge size="md" tone={tones[lead.interest] ?? 'neutral'}>{lead.interest}</Badge>
          {lead.status !== 'Terkonversi' && <Badge size="md" tone={tones[lead.status] ?? 'neutral'}>{lead.status}</Badge>}
        </div>
        <dl className="grid gap-2 sm:grid-cols-2">{[
          ['Campaign', data?.campaigns.find(c => c.id === lead.campaign_id)?.name ?? '—'],
          ['Tanggal Lead Masuk', leadDate(lead.received_on)], ['Layanan diminati', lead.service], ['PIC', pic(lead.pic_id)],
        ].map(([label, value]) => <div key={label}><dt className="text-sm opacity-80">{label}</dt><dd>{value}</dd></div>)}</dl>
        {!readOnly && <div className="rt-actions">
          <Button variant="secondary" disabled={busy} onClick={() => show('edit', lead.id)}>Ubah profil</Button>
          <Button disabled={busy} onClick={() => show('followup', lead.id)}>Catat Follow-up</Button>
        </div>}
        {nextFollowup && <p className="text-sm">Follow-up berikutnya · {time(nextFollowup.due_at)}{nextFollowup.next_action && ` · ${nextFollowup.next_action}`}</p>}
        {canLink && <section className="rt-card space-y-2" aria-label="Konversi SIMRS">
          <h3 className="font-semibold">Konversi SIMRS</h3>
          {lead.visit_id ? <>
            <p><Badge size="md" tone="success">Terkonversi</Badge> <strong>{money(lead.revenue)}</strong></p>
            <p className="text-sm">Registrasi {lead.registration ?? '—'}</p>
          </> : <p className="text-sm">Belum tertaut</p>}
          {!readOnly && <div className="rt-actions">
            <Button variant="secondary" disabled={busy} aria-expanded={panel.mode === 'link'}
              onClick={() => show(panel.mode === 'link' ? 'profile' : 'link', lead.id)}>
              {panel.mode === 'link' ? 'Tutup pencarian' : lead.visit_id ? 'Ganti kunjungan' : 'Cari kunjungan SIMRS'}
            </Button>
            {lead.visit_id && <Button variant="ghost" disabled={busy} onClick={() => void mutate('unlink', { id: lead.id })}>Lepas tautan</Button>}
          </div>}
        </section>}
      </div>}
      {panel.mode === 'history' && lead && <>
        {!readOnly && <Button  onClick={() => show('followup', lead.id)}>+ Catat Follow-up</Button>}
        <Table key="history" columns={['Waktu', 'Petugas', 'Kanal', 'Hasil', 'Catatan', 'Tindak lanjut']}
          rows={(data?.followups ?? []).filter(f => f.lead_id === lead.id).map(f => ({
            id: f.id, cells: [f.created_at, f.actor, f.channel, f.outcome, f.note, f.next_action ? f.next_action + ' · ' + time(f.due_at) : null],
          }))} />
      </>}
      {panel.mode === 'edit' && <form key={lead?.id ?? 'new'} className="grid gap-2 sm:grid-cols-2" onSubmit={save}>
        <label className="rt-label">Nama<input className={input} name="name" required maxLength={160} defaultValue={lead?.name} /></label>
        <label className="rt-label">Tanggal Lead Masuk<input className={input} name="received_on" type="date" required={!lead} defaultValue={lead?.received_on ?? ''} /></label>
        <label className="rt-label">No. telepon<input className={input} name="phone" type="tel" required maxLength={40} defaultValue={lead?.phone} /></label>
        <label className="rt-label">Layanan diminati<input className={input} name="service" required maxLength={160} defaultValue={lead?.service} /></label>
        <label className="rt-label">Minat<select className={input} name="interest" defaultValue={lead?.interest ?? 'Warm'}>{interests.map(x => <option key={x}>{x}</option>)}</select></label>
        <label className="rt-label">Kode campaign<select className={input} name="campaign_id" required defaultValue={lead?.campaign_id ?? ''}><option value="">Pilih campaign</option>{data?.campaigns.map(c => <option value={c.id} key={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <label className="rt-label">PIC<select className={input} name="pic_id" defaultValue={lead?.pic_id ?? ''}><option value="">Belum ditetapkan</option>{data?.profiles.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
        {lead && !lead.visit_id && <label className="rt-label">Status<select className={input} name="stage" defaultValue={lead.stage}>{stages.filter(s => s !== 'Terkonversi').map(s => <option key={s}>{s}</option>)}</select></label>}
        <Button type="submit" loading={busy} disabled={busy} className="justify-self-start">Simpan Lead</Button>
      </form>}
      {panel.mode === 'followup' && <form className="grid gap-2 sm:grid-cols-2" onSubmit={save}>
        <label className="rt-label">Kanal<select className={input} name="channel">{channels.map(x => <option key={x}>{x}</option>)}</select></label>
        <label className="rt-label">Hasil<input className={input} name="outcome" required maxLength={160} /></label>
        <label className="rt-label sm:col-span-2">Catatan<textarea className={input} name="note" maxLength={2000} /></label>
        <label className="rt-label">Aksi berikutnya<input className={input} name="next_action" maxLength={300} /></label>
        <label className="rt-label">Jatuh tempo (WIB)<input className={input} name="due_at" type="datetime-local" /></label>
        <Button type="submit" loading={busy} disabled={busy} className="justify-self-start">Simpan Follow-up</Button>
      </form>}
      {panel.mode === 'link' && lead && canLink && <>
        {confirmation && <section className="rt-notice space-y-2" data-tone="warning" aria-label="Konfirmasi penggantian Touch Point">
          <p ref={confirmationHeading} tabIndex={-1}>Ganti Touch Point <strong>{confirmation.previous}</strong> menjadi <strong>{confirmation.next}</strong>?</p>
          <div className="rt-actions">
            <Button disabled={busy} loading={busy} onClick={() => void mutate('link', confirmation.payload)}>Ganti dan tautkan</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmation(undefined)}>Batal</Button>
          </div>
        </section>}
        <form className="space-y-2" onSubmit={search}>
          <div className="flex flex-wrap items-end gap-2">
            <label className="rt-label">Nama pasien<input ref={visitSearch} name="name" className={input} required minLength={2} defaultValue={lead.name} /></label>
            <Button type="submit" variant="secondary" loading={busy} disabled={busy}>Cari SIMRS</Button>
          </div>
          <details>
            <summary className="cursor-pointer text-sm">Filter tambahan</summary>
            <div className="flex flex-wrap items-end gap-2 pt-2">
              <label className="rt-label">Keluar dari<input className={input} name="from" type="date" /></label>
              <label className="rt-label">Keluar sampai<input className={input} name="to" type="date" /></label>
              <label className="rt-label">Unit<input className={input} name="unit" /></label>
            </div>
          </details>
        </form>
        {searched && <Table key="simrs" columns={['Nama pasien', 'No. registrasi', 'Tanggal keluar', 'Pendapatan', 'Unit', 'Penjamin']} actions rows={visits.map(v => {
          const taken = data?.leads.some(l => l.id !== lead.id && String(l.visit_id) === String(v.id));
          const current = String(lead.visit_id) === String(v.id);
          return { id: v.id, cells: [v.patient_name, v.registration, v.discharged_on, v.revenue, v.unit, v.payer_name],
            action: taken ? 'Sudah tertaut' : current ? 'Kunjungan terpilih' : <Button variant="secondary"  disabled={busy} onClick={() => void mutate('link', { id: lead.id, visit_id: String(v.id) })}>Tautkan</Button> };
        })} />}
      </>}
    </section>}
    </div>
  </div>;
}
