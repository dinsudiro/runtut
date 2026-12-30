import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Lead = { id: string; name: string; phone: string; service: string; interest: string; campaign_id: string; pic_id: string | null; stage: string; status: string; created_at: string; visit_id: string | null; revenue: number | null; registration: string | null };
type Followup = { id: string; lead_id: string; actor: string | null; channel: string; outcome: string; note: string; next_action: string | null; due_at: string | null; done_at: string | null; created_at: string };
type Visit = { id: string; patient_name: string; registration: string | null; discharged_on: string | null; unit: string | null; payer_name: string | null; revenue: number | null };
type Data = { leads: Lead[]; followups: Followup[]; campaigns: { id: string; code: string; name: string }[]; profiles: { id: string; name: string }[] };
type Row = { id: string; cells: (string | number | null)[]; action?: React.ReactNode };
const money = (value: number | null) => value == null ? '—' : new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 }).format(value);
const time = (value: string | null) => value ? new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'short' }) : '—';
const btn = 'rounded-md border border-slate-300 px-3 py-2 text-sm dark:border-slate-600';
const primary = 'rounded-md bg-indigo-700 px-3 py-2 text-sm text-white disabled:opacity-50';
const input = 'min-w-0 rounded-md border border-slate-300 bg-transparent px-2 py-2 text-sm dark:border-slate-600';

function Table({ columns, rows, actions = false, desc = true }: { columns: string[]; rows: Row[]; actions?: boolean; desc?: boolean }) {
  const [sort, setSort] = useState({ index: 0, desc });
  const sorted = [...rows].sort((a, b) => {
    const x = a.cells[sort.index], y = b.cells[sort.index];
    if (x == null || y == null) return x == null ? y == null ? 0 : 1 : -1;
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'id', { numeric: true });
    return sort.desc ? -order : order;
  });
  return <div className="max-w-full overflow-x-auto rounded-md border border-slate-200 dark:border-slate-700" tabIndex={0} aria-label="Tabel dapat digeser">
    <table className="w-full whitespace-nowrap text-left text-sm"><thead><tr>{columns.map((label, index) =>
      <th key={label} scope="col" aria-sort={index === sort.index ? sort.desc ? 'descending' : 'ascending' : 'none'}>
        <button className="px-3 py-3" onClick={() => setSort({ index, desc: index === sort.index ? !sort.desc : false })}>{label} {index === sort.index ? sort.desc ? '↓' : '↑' : '↕'}</button>
      </th>)}{actions && <th scope="col" className="px-3">Aksi</th>}</tr></thead>
    <tbody>{sorted.map(row => <tr key={row.id} className="border-t border-slate-200 dark:border-slate-700">{row.cells.map((value, index) =>
      <td key={index} className="px-3 py-2">{value == null ? '—' : columns[index] === 'Pendapatan' ? money(Number(value)) : columns[index] === 'Masuk' || columns[index] === 'Waktu' || columns[index] === 'Jatuh tempo' ? time(String(value)) : value}</td>)}
      {actions && <td className="px-3 py-2">{row.action}</td>}</tr>)}</tbody></table>
    {!rows.length && <p className="p-3 text-sm">Tidak ada data yang cocok.</p>}
  </div>;
}

export default function CampaignLeads({ client, workspace, canLink }: { client: SupabaseClient; workspace: string; canLink: boolean }) {
  const [data, setData] = useState<Data>();
  const [tab, setTab] = useState('Daftar Lead');
  const [filter, setFilter] = useState<Record<string, string>>({});
  const [panel, setPanel] = useState<{ mode: 'edit' | 'followup' | 'link'; id?: string }>();
  const [visits, setVisits] = useState<Visit[]>([]);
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
  const campaign = (id: string) => data?.campaigns.find(c => c.id === id)?.code ?? '—';
  const pic = (id: string | null) => data?.profiles.find(p => p.id === id)?.name ?? '—';
  const choose = (key: string, value: string) => setFilter(old => ({ ...old, [key]: value }));
  const show = (mode: NonNullable<typeof panel>['mode'], id?: string) => { setError(''); setVisits([]); setPanel({ mode, id }); };
  async function mutate(action: string, payload: Record<string, unknown>) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const r = await client.rpc('runtut_campaign_leads', { w: workspace, action, payload });
      if (r.error) setError(r.error.message); else { setPanel(undefined); setReload(x => x + 1); }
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
    setBusy(true); setError(''); setVisits([]);
    try {
      const r = await client.rpc('hospitalops_patient_search_page_v2', {
        target_workspace: workspace, before_id: null, page_size: 25, search_text: String(f.get('name')).trim(),
        discharged_from: f.get('from') || null, discharged_to: f.get('to') || null, visit_unit: f.get('unit') || null, payer_type: null,
      }).returns<{ rows: Visit[] }>();
      if (r.error) setError(r.error.message); else setVisits(r.data?.rows ?? []);
    } catch { setError('Pencarian gagal.'); } finally { setBusy(false); }
  }
  const opts = (key: string, label: string, options: { id: string; name: string }[]) =>
    <label className="grid gap-1 text-sm">{label}<select className={input} value={filter[key] ?? ''} onChange={e => choose(key, e.target.value)}>
      <option value="">Semua</option>{options.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;
  const values = (items: string[]) => items.map(name => ({ id: name, name }));
  const stages = ['Baru', 'Dalam Follow-up', 'Terkonversi', 'Ditutup'];
  const interests = ['Hot', 'Warm', 'Cold'];
  const agendaStatus = (f: Followup) => f.done_at ? 'Selesai' : !f.due_at ? '—' : Date.parse(f.due_at) < Date.now() ? 'Terlambat' :
    new Date(f.due_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }) === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }) ? 'Hari ini' : 'Terjadwal';
  const leads = data?.leads.filter(l => (!filter.q || (l.name + ' ' + l.phone).toLowerCase().includes(filter.q.toLowerCase()))
    && (!filter.campaign || l.campaign_id === filter.campaign) && (!filter.pic || l.pic_id === filter.pic)
    && (!filter.service || l.service === filter.service) && (!filter.interest || l.interest === filter.interest)
    && (!filter.status || l.status === filter.status) && (!filter.month || (tab !== 'Daftar Lead' || l.created_at.startsWith(filter.month)))) ?? [];
  const leadMap = new Map(leads.map(l => [l.id, l]));
  const followups = data?.followups.filter(f => leadMap.has(f.lead_id) && (!filter.channel || f.channel === filter.channel)
    && (!filter.outcome || f.outcome === filter.outcome) && (tab !== 'Agenda Follow-up' || Boolean(f.due_at) && (!filter.agenda || agendaStatus(f) === filter.agenda))
    && (!filter.month || (tab === 'Agenda Follow-up' ? f.due_at : f.created_at)?.startsWith(filter.month))) ?? [];
  const channels = ['WhatsApp', 'Telepon', 'Tatap muka', 'Lainnya'];
  return <div className="min-w-0 space-y-4">
    <nav className="flex flex-wrap gap-2" aria-label="Leads Campaign Ads">{['Daftar Lead', 'Jejak Follow-up', 'Agenda Follow-up'].map(t => <button key={t} aria-pressed={tab === t} className={tab === t ? primary : btn} onClick={() => setTab(t)}>{t}</button>)}</nav>
    {error && <p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-sm">Cari lead<input className={input} value={filter.q ?? ''} onChange={e => choose('q', e.target.value)} placeholder="Nama atau nomor telepon" /></label>
      <label className="grid gap-1 text-sm">Periode<input type="month" className={input} value={filter.month ?? ''} onChange={e => choose('month', e.target.value)} /></label>
      {opts('campaign', 'Campaign', data?.campaigns.map(c => ({ id: c.id, name: c.code })) ?? [])}
      {opts('service', 'Layanan', values([...new Set(data?.leads.map(l => l.service))].sort()))}
      {opts('interest', 'Minat', values(interests))}{opts('status', 'Status lead', values(stages))}
      {opts('pic', 'PIC', data?.profiles ?? [])}
      {tab === 'Jejak Follow-up' && <>{opts('channel', 'Kanal', values(channels))}{opts('outcome', 'Hasil', values([...new Set(data?.followups.map(f => f.outcome))].sort()))}</>}
      {tab === 'Agenda Follow-up' && opts('agenda', 'Status agenda', values(['Terlambat', 'Hari ini', 'Terjadwal', 'Selesai']))}
      <button className={btn} onClick={() => setFilter({})}>Reset filter</button>
      <button className={primary} onClick={() => show('edit')}>+ Tambah Lead</button>
    </div>
    {panel && <section className="space-y-3 rounded-lg border p-3" aria-label="Rincian lead">
      <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{lead?.name ?? 'Tambah Lead'}</h2>
        {lead && <><button className={btn} onClick={() => show('edit', lead.id)}>Detail lead</button><button className={btn} onClick={() => show('followup', lead.id)}>Catat Follow-up</button>
          {canLink && <button className={btn} onClick={() => show('link', lead.id)}>Tautkan Kunjungan SIMRS</button>}
          <button className={btn} onClick={() => { setFilter({ q: lead.phone }); setTab('Jejak Follow-up'); setPanel(undefined); }}>Lihat jejak</button></>}
        <button className={btn} disabled={busy} onClick={() => setPanel(undefined)}>Tutup rincian</button>
      </div>
      {panel.mode === 'edit' && <form key={lead?.id ?? 'new'} className="grid gap-2 sm:grid-cols-2" onSubmit={save}>
        <label className="grid gap-1">Nama<input className={input} name="name" required maxLength={160} defaultValue={lead?.name} /></label>
        <label className="grid gap-1">No. telepon<input className={input} name="phone" type="tel" required maxLength={40} defaultValue={lead?.phone} /></label>
        <label className="grid gap-1">Layanan diminati<input className={input} name="service" required maxLength={160} defaultValue={lead?.service} /></label>
        <label className="grid gap-1">Minat<select className={input} name="interest" defaultValue={lead?.interest ?? 'Warm'}>{interests.map(x => <option key={x}>{x}</option>)}</select></label>
        <label className="grid gap-1">Kode campaign<select className={input} name="campaign_id" required defaultValue={lead?.campaign_id ?? ''}><option value="">Pilih campaign</option>{data?.campaigns.map(c => <option value={c.id} key={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <label className="grid gap-1">PIC<select className={input} name="pic_id" defaultValue={lead?.pic_id ?? ''}><option value="">Belum ditetapkan</option>{data?.profiles.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
        {lead && !lead.visit_id && <label className="grid gap-1">Status<select className={input} name="stage" defaultValue={lead.stage}>{stages.filter(s => s !== 'Terkonversi').map(s => <option key={s}>{s}</option>)}</select></label>}
        <button className={primary} disabled={busy}>Simpan Lead</button>
      </form>}
      {panel.mode === 'followup' && <form className="grid gap-2 sm:grid-cols-2" onSubmit={save}>
        <label className="grid gap-1">Kanal<select className={input} name="channel">{channels.map(x => <option key={x}>{x}</option>)}</select></label>
        <label className="grid gap-1">Hasil<input className={input} name="outcome" required maxLength={160} /></label>
        <label className="grid gap-1 sm:col-span-2">Catatan<textarea className={input} name="note" maxLength={2000} /></label>
        <label className="grid gap-1">Aksi berikutnya<input className={input} name="next_action" maxLength={300} /></label>
        <label className="grid gap-1">Jatuh tempo (WIB)<input className={input} name="due_at" type="datetime-local" /></label>
        <button className={primary} disabled={busy}>Simpan Follow-up</button>
      </form>}
      {panel.mode === 'link' && lead && <>
        {lead.visit_id && <p>Registrasi {lead.registration ?? '—'} · Pendapatan {money(lead.revenue)} <button className={btn} disabled={busy} onClick={() => void mutate('unlink', { id: lead.id })}>Lepas tautan</button></p>}
        <form className="flex flex-wrap items-end gap-2" onSubmit={search}>
          <label className="grid gap-1">Nama pasien<input name="name" className={input} required minLength={2} defaultValue={lead.name} /></label>
          <label className="grid gap-1">Keluar dari<input className={input} name="from" type="date" /></label>
          <label className="grid gap-1">Keluar sampai<input className={input} name="to" type="date" /></label>
          <label className="grid gap-1">Unit<input className={input} name="unit" /></label>
          <button className={primary} disabled={busy}>Cari SIMRS</button>
        </form>
        <Table key="simrs" columns={['Nama pasien', 'No. registrasi', 'Tanggal keluar', 'Unit', 'Penjamin', 'Pendapatan']} actions rows={visits.map(v => {
          const taken = data?.leads.some(l => l.id !== lead.id && String(l.visit_id) === String(v.id));
          const current = String(lead.visit_id) === String(v.id);
          return { id: v.id, cells: [v.patient_name, v.registration, v.discharged_on, v.unit, v.payer_name, v.revenue],
            action: taken ? 'Sudah tertaut' : current ? 'Kunjungan terpilih' : <button className={btn} disabled={busy} onClick={() => void mutate('link', { id: lead.id, visit_id: String(v.id) })}>Tautkan</button> };
        })} />
      </>}
    </section>}
    {!data && !error && <p role="status">Memuat lead…</p>}
    {data && (tab === 'Daftar Lead' ?
      <Table key={tab} columns={['Masuk', 'Nama / No. Telepon', 'Minat', 'Layanan', 'Campaign', 'PIC', 'Follow-up berikutnya', 'Status', 'Pendapatan']} actions
        rows={leads.map(l => ({ id: l.id, cells: [l.created_at, l.name + ' · ' + l.phone, l.interest, l.service, campaign(l.campaign_id), pic(l.pic_id),
          data.followups.find(f => f.lead_id === l.id && f.due_at && !f.done_at)?.due_at ?? null, l.status, l.revenue],
          action: <button className={btn} onClick={() => show(l.visit_id && canLink ? 'link' : 'edit', l.id)}>{l.visit_id && canLink ? 'Lihat kunjungan' : 'Buka'}</button> }))} /> :
      <Table key={tab} desc={tab !== 'Agenda Follow-up'} actions={tab === 'Agenda Follow-up'}
        columns={tab === 'Jejak Follow-up' ? ['Waktu', 'Lead', 'Petugas', 'Kanal', 'Hasil', 'Catatan', 'Tindak lanjut'] : ['Jatuh tempo', 'Lead', 'Minat', 'Campaign', 'PIC', 'Aksi berikutnya', 'Status']}
        rows={followups.map(f => { const l = leadMap.get(f.lead_id)!; return { id: f.id,
          cells: tab === 'Jejak Follow-up' ? [f.created_at, l.name, f.actor, f.channel, f.outcome, f.note, f.next_action ? f.next_action + ' · ' + time(f.due_at) : null] :
            [f.due_at, l.name, l.interest, campaign(l.campaign_id), pic(l.pic_id), f.next_action, agendaStatus(f)],
          action: f.done_at ? '—' : <button className={btn} onClick={() => show('followup', l.id)}>Catat hasil / Jadwal ulang</button> }; })} />)}
  </div>;
}
