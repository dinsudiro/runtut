import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowLeft } from 'lucide-react';
import ListTools, { SortHead, useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import RowName from './components/RowName';
import { Button } from './components/affectui/button-clean';
import { dateBases, type DateBasis } from './dateBasis';
import { showDate, type Person } from './useWork';
import './work.css';

type Dim = 'payer' | 'procedure' | 'ucc' | 'partner' | 'plan' | 'unit' | 'source';
type Row = { key: string; name: string | null; visits: number; revenue: number };
type Plan = { id: string; name: string; visits: number; revenue: number; own: number };
type Summary = {
  basis: DateBasis; manager: boolean; can_open: boolean; me: string; person: string; from: string; to: string; people: Person[];
  total: { visits: number; revenue: number; blank: number };
  groups: Partial<Record<Dim, Row[]>>; plans: Plan[]; members: Row[] | null;
};
type Patient = {
  id: string; patient_name: string; registration: string | null; admitted_on: string | null; discharged_on: string; unit: string | null; payer_name: string | null;
  revenue: number | null; source: string | null; pic_name: string | null; procedures: string | null; ucc: string | null; partner: string | null; plan: string | null;
};
type Patients = { total: number; revenue: number; rows: Patient[] };
type Drill = { title: string; dim?: Dim; key?: string; note?: string };

// Judul rincian, dan nama untuk kunjungan yang isiannya kosong.
const dims: [Dim, string, string][] = [
  ['payer', 'Penjamin', 'Tanpa penjamin'], ['procedure', 'Tindakan', 'Tindakan belum dicatat'], ['ucc', 'Teman UCC', 'Bukan rujukan Teman UCC'],
  ['partner', 'Mitra', 'Tanpa mitra'], ['plan', 'Event & campaign', 'Bukan dari event atau campaign'], ['unit', 'Unit layanan', 'Tanpa unit'],
  ['source', 'Dasar hitungan', 'Belum ada PIC'],
];
const sources: Record<string, string> = { kunjungan: 'PIC ditetapkan di kunjungan', teman_ucc: 'PIC Teman UCC', mitra: 'PIC mitra', penjamin: 'PIC khusus penjamin', tipe_penjamin: 'PIC tipe penjamin' };
const periods = [['latest', 'Bulan data terakhir'], ['month', 'Bulan ini'], ['previous', 'Bulan lalu'], ['quarter', '3 bulan terakhir'], ['year', 'Tahun ini'], ['last-year', 'Tahun lalu'], ['custom', 'Pilih tanggal']] as const;
type Period = typeof periods[number][0];
const pageSize = 25, topRows = 10;
const number = new Intl.NumberFormat('id-ID');
const rupiah = (value: number | null) => value === null ? '—' : 'Rp ' + number.format(value);

function rangeOf(period: Period): { from: string; to: string } | null {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()).split('-').map(Number);
  const day = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  if (period === 'month') return { from: day(year, month - 1, 1), to: day(year, month, 0) };
  if (period === 'previous') return { from: day(year, month - 2, 1), to: day(year, month - 1, 0) };
  if (period === 'quarter') return { from: day(year, month - 3, 1), to: day(year, month, 0) };
  if (period === 'year') return { from: day(year, 0, 1), to: day(year, 11, 31) };
  if (period === 'last-year') return { from: day(year - 1, 0, 1), to: day(year - 1, 11, 31) };
  return null;
}

export default function MyContribution({ client, workspace }: { client: SupabaseClient; workspace: string }) {
  const [period, setPeriod] = useState<Period>('latest');
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [draft, setDraft] = useState({ from: '', to: '' });
  const [person, setPerson] = useState('');
  const [basis, setBasis] = useState<DateBasis>('keluar');
  const [dim, setDim] = useState<Dim>('payer');
  const [full, setFull] = useState(false);
  const [data, setData] = useState<Summary>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [drill, setDrill] = useState<Drill | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true); setFailed(false);
    void client.rpc('runtut_contribution', { w: workspace, action: 'summary', payload: { ...range, person, basis } }).abortSignal(abort.signal).then(result => {
      if (abort.signal.aborted) return;
      setLoading(false);
      if (result.error) setFailed(true); else setData(result.data as Summary);
    });
    return () => abort.abort();
  }, [client, workspace, range, person, basis, attempt]);

  function open(next: Drill) { opener.current = document.activeElement as HTMLElement | null; setDrill(next); window.scrollTo({ top: 0 }); }
  const retry = <p role="alert" className="rt-notice" data-tone="danger">Kontribusi gagal dimuat. <Button variant="secondary" onClick={() => setAttempt(value => value + 1)}>Coba lagi</Button></p>;
  if (!data) return failed ? retry : <LoadingRows label="Memuat kontribusi…" />;

  const all = data.person === 'all';
  const choosing = data.manager || data.people.length > 1;
  const own = !data.manager && data.person === data.me;
  const openable = data.can_open ? open : undefined;
  const label = all ? 'Semua anggota' : data.person === 'none' ? 'Belum ada PIC' : data.people.find(item => item.id === data.person)?.name ?? '';
  const [, dimLabel, blankName] = dims.find(([key]) => key === dim)!;
  const rows = data.groups[dim] ?? [];
  const nameOf = (row: Row) => row.key === '' ? blankName : dim === 'source' ? sources[row.key] ?? row.key : row.name ?? 'Nama tidak tersedia';
  const choosePerson = (value: string) => { setFull(false); setPerson(value); };
  const between = `${data.basis} ${showDate(data.from)} sampai ${showDate(data.to)}`;
  const rowCount = dim === 'plan' && !all ? rows.length + data.plans.filter(plan => plan.own === 0).length : rows.length;
  return <>
    {drill && <ContributionPatients client={client} workspace={workspace} drill={drill} scope={{ from: data.from, to: data.to, person: data.person, basis: data.basis }}
      manager={data.manager} context={[data.manager ? label : '', `Pasien ${between}`].filter(Boolean).join(' · ')}
      onClose={() => { setDrill(null); requestAnimationFrame(() => opener.current?.focus()); }} />}
    <div className="space-y-4" hidden={Boolean(drill)}>
      <div className="rt-toolbar">
        <label className="rt-label">Periode<select className="rt-input" value={period} onChange={event => {
          const next = event.target.value as Period; setPeriod(next); setFull(false);
          if (next === 'custom') setDraft({ from: data.from, to: data.to }); else setRange(rangeOf(next));
        }}>{periods.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
        <label className="rt-label">Berdasarkan<select className="rt-input" value={basis} onChange={event => { setFull(false); setBasis(event.target.value as DateBasis); }}>
          {dateBases.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
        {choosing && <label className="rt-label">Anggota<select className="rt-input" value={data.person} onChange={event => choosePerson(event.target.value)}>
          {data.manager && <option value="all">Semua anggota</option>}
          {data.people.map(item => <option key={item.id} value={item.id}>{item.name}{item.me ? ' (saya)' : ''}</option>)}
          {data.manager && <option value="none">Belum ada PIC</option>}</select></label>}
      </div>
      {period === 'custom' && <form className="rt-toolbar" aria-label="Pilih tanggal" onSubmit={event => { event.preventDefault(); setFull(false); setRange({ ...draft }); }}>
        <label className="rt-label">Dari<input type="date" className="rt-input" required max={draft.to || undefined} value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
        <label className="rt-label">Sampai<input type="date" className="rt-input" required min={draft.from || undefined} value={draft.to} onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
        <Button type="submit" variant="secondary">Terapkan</Button>
      </form>}
      {failed && retry}
      <p className="text-muted" role="status">{loading ? 'Memuat…' : `Pasien ${between}`}</p>

      <dl className="contribution-total" aria-busy={loading}>
        <div className="rt-card"><dt>{all ? 'Pendapatan semua anggota' : own ? 'Pendapatan kontribusi saya' : 'Pendapatan kontribusi'}</dt><dd>{rupiah(data.total.revenue)}</dd></div>
        <div className="rt-card"><dt>Kunjungan</dt><dd>{number.format(data.total.visits)}</dd>
          {data.total.blank > 0 && <dd className="contribution-note">{number.format(data.total.blank)} belum ada nominal</dd>}</div>
      </dl>

      {data.total.visits === 0 ? <><div className="rt-empty"><p>Belum ada kunjungan yang dihitung pada periode ini.</p>
        {period !== 'latest' && <Button type="button" variant="secondary" onClick={() => { setPeriod('latest'); setRange(null); }}>Lihat bulan data terakhir</Button>}</div>
        {!all && data.plans.length > 0 && <section className="space-y-3" aria-label="Event dan campaign"><h2 className="font-semibold">Event & campaign</h2>
          <PlanTable rows={[]} plans={data.plans} mine={own} full blankName="" onOpen={openable} /></section>}</> : <>
        {openable ? <div className="rt-actions"><Button type="button" variant="secondary" onClick={() => openable({ title: 'Semua kunjungan' })}>Lihat {number.format(data.total.visits)} kunjungan</Button></div>
          : <p className="text-muted">Nama pasien hanya bisa dilihat oleh PIC-nya dan manager.</p>}
        {data.members && <section className="space-y-3" aria-label="Kontribusi per anggota">
          <h2 className="font-semibold">Per anggota</h2>
          <ContributionTable label="Kontribusi per anggota" first="Anggota" rows={data.members} nameOf={row => row.key === 'none' ? 'Belum ada PIC' : row.name ?? '—'} onOpen={row => choosePerson(row.key)} />
        </section>}
        <section className="space-y-3" aria-label="Rincian kontribusi">
          <h2 className="font-semibold">Rincian</h2>
          <nav className="runtut-tabs" aria-label="Rincian berdasarkan">{dims.map(([key, name]) => <button key={key} type="button" aria-current={dim === key ? 'page' : undefined}
            onClick={() => { setDim(key); setFull(false); }}>{name}</button>)}</nav>
          {dim === 'procedure' && <p className="text-muted">Satu kunjungan bisa punya beberapa tindakan, jadi jumlah baris di sini bisa lebih besar dari totalnya.</p>}
          {dim === 'source' && <p className="text-muted">Tiap kunjungan dihitung untuk satu PIC. Urutannya: PIC di kunjungan, Teman UCC, mitra, lalu tipe penjamin.</p>}
          {dim === 'plan' && !all && data.plans.length > 0 ? <PlanTable rows={rows} plans={data.plans} mine={own} full={full} blankName={blankName} onOpen={openable} /> : <ContributionTable label={`Kontribusi per ${dimLabel}`} first={dimLabel} rows={rows} limit={full ? undefined : topRows} nameOf={nameOf}
            onOpen={openable && (row => openable({ title: nameOf(row), dim, key: row.key }))} />}
          {rowCount > topRows && <Button type="button" variant="ghost" onClick={() => setFull(!full)}>{full ? 'Tampilkan 10 saja' : `Tampilkan semua ${number.format(rowCount)}`}</Button>}
        </section>
      </>}
    </div>
  </>;
}

// Event dan campaign di kontribusi satu anggota. Yang dikelolanya juga menampilkan total seluruh event, yang tidak ikut dijumlahkan.
function PlanTable({ rows, plans, mine, full, blankName, onOpen }: { rows: Row[]; plans: Plan[]; mine: boolean; full: boolean; blankName: string; onOpen?: (drill: Drill) => void }) {
  const managed = new Map(plans.map(plan => [plan.id, plan]));
  const sorting = useSort<Row>([{ id: 'name', label: 'Nama', value: row => row.key === '' ? blankName : row.name }, { id: 'visits', label: 'Kunjungan', value: row => row.visits, desc: true }, { id: 'revenue', label: 'Pendapatan', value: row => row.revenue, desc: true },
    { id: 'eventVisits', label: 'Total kunjungan event', value: row => managed.get(row.key)?.visits, desc: true }, { id: 'eventRevenue', label: 'Total pendapatan event', value: row => managed.get(row.key)?.revenue, desc: true }], 'Kontribusi terbesar');
  const list = sorting.sort([...rows, ...plans.filter(plan => plan.own === 0).map(plan => ({ key: plan.id, name: plan.name, visits: 0, revenue: 0 }))]);
  return <>
    <p className="text-muted">Total event mencakup semua pasien dari event dan campaign yang {mine ? 'saya' : 'anggota ini'} kelola, termasuk yang PIC-nya orang lain. Total ini tidak ditambahkan ke kontribusi.</p>
    {list.length > 1 && <ListTools sorting={sorting} />}
    <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Kontribusi per Event & campaign"><table className="rt-table">
      <thead><tr><SortHead sorting={sorting} id="name">Event & campaign</SortHead><SortHead sorting={sorting} id="visits" className="rt-num">Kunjungan</SortHead><SortHead sorting={sorting} id="revenue" className="rt-num">Pendapatan</SortHead>
        <SortHead sorting={sorting} id="eventVisits" className="rt-num">Total kunjungan event</SortHead><SortHead sorting={sorting} id="eventRevenue" className="rt-num">Total pendapatan event</SortHead></tr></thead>
      <tbody>{(full ? list : list.slice(0, topRows)).map(row => {
        const plan = managed.get(row.key);
        const name = row.key === '' ? blankName : row.name ?? 'Nama tidak tersedia';
        return <tr key={row.key}>
          <th scope="row">{row.visits > 0 && onOpen ? <button type="button" className="work-link" onClick={() => onOpen({ title: name, dim: 'plan', key: row.key,
            note: plan && plan.own < plan.visits ? `${number.format(plan.visits - plan.own)} pasien lain dihitung untuk PIC lain, jadi tidak ada di daftar ini.` : undefined })}><RowName>{name}</RowName></button> : <RowName>{name}</RowName>}</th>
          <td className="rt-num" data-label="Kunjungan">{number.format(row.visits)}</td><td className="rt-num" data-label="Pendapatan">{rupiah(row.revenue)}</td>
          <td className="rt-num" data-label="Total kunjungan event">{plan ? number.format(plan.visits) : '—'}</td>
          <td className="rt-num" data-label="Total pendapatan event">{plan ? rupiah(plan.revenue) : '—'}</td></tr>;
      })}</tbody></table></div>
  </>;
}

function ContributionTable({ label, first, rows, limit, nameOf, onOpen }: { label: string; first: string; rows: Row[]; limit?: number; nameOf: (row: Row) => string; onOpen?: (row: Row) => void }) {
  const sorting = useSort<Row>([{ id: 'name', label: 'Nama', value: nameOf }, { id: 'visits', label: 'Kunjungan', value: row => row.visits, desc: true }, { id: 'revenue', label: 'Pendapatan', value: row => row.revenue, desc: true }], 'Kontribusi terbesar');
  return <>{rows.length > 1 && <ListTools sorting={sorting} />}<div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label={label}><table className="rt-table">
    <thead><tr><SortHead sorting={sorting} id="name">{first}</SortHead><SortHead sorting={sorting} id="visits" className="rt-num">Kunjungan</SortHead><SortHead sorting={sorting} id="revenue" className="rt-num">Pendapatan</SortHead></tr></thead>
    <tbody>{sorting.sort(rows).slice(0, limit).map(row => <tr key={row.key}><th scope="row">{onOpen ? <button type="button" className="work-link" onClick={() => onOpen(row)}><RowName>{nameOf(row)}</RowName></button> : <RowName>{nameOf(row)}</RowName>}</th>
      <td className="rt-num" data-label="Kunjungan">{number.format(row.visits)}</td><td className="rt-num" data-label="Pendapatan">{rupiah(row.revenue)}</td></tr>)}</tbody></table></div></>;
}

function ContributionPatients({ client, workspace, drill, scope, manager, context, onClose }: {
  client: SupabaseClient; workspace: string; drill: Drill; scope: { from: string; to: string; person: string; basis: DateBasis }; manager: boolean; context: string; onClose: () => void;
}) {
  const [page, setPage] = useState(0);
  const [data, setData] = useState<Patients>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const { from, to, person, basis } = scope;
  const dateLabel = dateBases.find(item => item.key === basis)!.label;
  const { dim, key } = drill;
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void client.rpc('runtut_contribution', { w: workspace, action: 'patients', payload: { from, to, person, basis, dim, key, offset: page * pageSize } }).abortSignal(abort.signal).then(result => {
      if (abort.signal.aborted) return;
      if (result.error) setFailed(true); else setData(result.data as Patients);
    });
    return () => abort.abort();
  }, [client, workspace, from, to, person, basis, dim, key, page, attempt]);
  return <section className="space-y-4" aria-label="Daftar pasien">
    <Button type="button" variant="ghost" onClick={onClose}><span className="rt-actions"><ArrowLeft size={16} aria-hidden="true" />Kembali ke kontribusi</span></Button>
    <div><h2 ref={heading} tabIndex={-1} className="text-lg font-semibold">{drill.title}</h2><p className="text-muted">{context}</p></div>
    {failed && <p role="alert" className="rt-notice" data-tone="danger">Daftar pasien gagal dimuat. <Button variant="secondary" onClick={() => setAttempt(value => value + 1)}>Coba lagi</Button></p>}
    {!data ? !failed && <LoadingRows label="Memuat pasien…" /> : <>
      <p role="status">{number.format(data.total)} kunjungan · {rupiah(data.revenue)}</p>
      {drill.note && <p className="text-muted">{drill.note}</p>}
      {data.rows.length > 0 && <div className="rt-table-wrap rt-cards contribution-patients" tabIndex={0} role="region" aria-label="Pasien"><table className="rt-table">
        <thead><tr><th scope="col">Pasien</th><th scope="col">{dateLabel}</th><th scope="col">Unit</th><th scope="col">Penjamin</th><th scope="col" className="rt-num">Pendapatan</th><th scope="col">Tindakan</th><th scope="col">Asal</th><th scope="col">Dasar hitungan</th></tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.id}>
          <th scope="row"><RowName>{row.patient_name}</RowName><small>{row.registration ?? 'Tanpa registrasi'}</small></th>
          <td className="work-nowrap" data-label={dateLabel}>{showDate(basis === 'masuk' ? row.admitted_on : row.discharged_on)}</td><td data-label="Unit">{row.unit ?? '—'}</td><td data-label="Penjamin">{row.payer_name ?? '—'}</td>
          <td className="rt-num" data-label="Pendapatan">{rupiah(row.revenue)}</td><td data-label="Tindakan">{row.procedures ?? '—'}</td>
          <td data-label="Asal">{[row.ucc, row.partner, row.plan].filter(Boolean).join(', ') || '—'}</td>
          <td data-label="Dasar hitungan">{row.source ? sources[row.source] : 'Belum ada PIC'}{manager && row.pic_name && <small>{row.pic_name}</small>}</td></tr>)}</tbody></table></div>}
      {data.total > pageSize && <nav className="rt-pager" aria-label="Halaman pasien">
        <Button variant="secondary" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
        <span>{page + 1} / {number.format(Math.ceil(data.total / pageSize))}</span>
        <Button variant="secondary" type="button" disabled={(page + 1) * pageSize >= data.total} onClick={() => setPage(page + 1)}>Berikutnya</Button></nav>}
    </>}
  </section>;
}
