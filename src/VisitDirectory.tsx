import ContentPlans from './ContentPlans';
import MyContribution from './MyContribution';
import MyUcc from './MyUcc';
import PartnerDeals from './PartnerDeals';
import Partners from './Partners';
import VisitPartner from './VisitPartner';
import WorkApprovals from './WorkApprovals';
import CampaignLeads from './CampaignLeads';
import { SortHead } from './components/ListTools';
import ActionBadge from './components/ActionBadge';
import { useActionCounts, type ActionCounts } from './useActionCounts';
import LoadingRows from './components/LoadingRows';
import { Button } from './components/affectui/button-clean';
import { Briefcase, ClipboardList, Handshake, ListFilter, Menu, PanelLeftClose, PanelLeftOpen, Search, Settings2, Target, X } from 'lucide-react';
import { IconButton } from './components/affectui/icon-button-clean';
import type { AccountKind } from './CrmAccounts';
import CrmMonitor from './CrmMonitor';
import PayerCrm, { type PayerProfileTab } from './PayerCrm';
import WorkspacePlan, { workspaceTargetKinds } from './WorkspacePlan';
import WorkspaceRbac, { type WorkspaceAccess } from './WorkspaceRbac';
import WorkspaceAnalytics, { analyticsWorkspaceId } from './WorkspaceAnalytics';
import type { PlanKind } from './workspaceWorkbook';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import SimrsImport from './SimrsImport';
import WorkPlans from './WorkPlans';
import WorkTasks from './WorkTasks';
import PayerReference from './PayerReference';
import { PicAccountSelect, PicClaims, type RequestStatus } from './PicAccounts';
import TemanUcc, { AffiliatePicker, type Affiliate } from './TemanUcc';

import { TouchpointPicker, touchpointLabel, type Touchpoint } from './Touchpoints';

type Workspace = { id: string; name: string };
type Membership = { role: "owner" | "member"; hospitalops_workspaces: Workspace | null };
type Procedure = { id: string; procedure_name: string; care_category: string };
type SampleMatch = { status: 'matched' | 'unmapped' | 'ambiguous' | 'ineligible'; name: string | null };
type Visit = {
  touchpoint?: Touchpoint | null;
  sample_referral_match?: SampleMatch;
  procedures?: Procedure[];
  revision: number;
  id: string;
  patient_name: string;
  mrn: string | null;
  registration: string | null;
  admitted_on: string | null;
  discharged_on: string | null;
  unit: string | null;
  doctor_name?: string | null;
  payer_name: string | null;
  payer_group: string | null;
  partner_id?: string | null;
  partner_name?: string | null;
  payer_type?: string | null;
  pic_utama?: string | null;
  pic_override?: string | null;
  pic_user_id?: string | null;
  pic_profile_id?: string | null;
  pic_assignment?: { user_id: string | null; name: string | null; source: string } | null;
  can_edit_attribution?: boolean | null;
  my_pic_claim?: 'pending' | 'approved' | 'rejected' | null;
  ucc_referred?: boolean | null;
  ucc_affiliate_id?: string | null;
  ucc_affiliate_name?: string | null;
  revenue: number | null;
};
type Filters = { search: string; from: string; to: string; unit: string; payerType: string; sort: string };
const emptyFilters: Filters = { search: '', from: '', to: '', unit: '', payerType: '', sort: '' };
const visitSorts = [['name', 'Nama pasien'], ['unit', 'Unit'], ['payer', 'Penjamin'], ['date_desc', 'Tanggal keluar terbaru'], ['date', 'Tanggal keluar terlama'],
  ['name_desc', 'Nama pasien Z ke A'], ['unit_desc', 'Unit Z ke A'], ['payer_desc', 'Penjamin Z ke A']] as const;
type FilterOptions = { units: string[]; payer_types: string[] };
type Page = { rows: Visit[]; more: boolean; next_cursor: string | null };
type Result<T> = { data: T | null; pending: boolean; error: boolean };

const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' });
const formatDate = (value: string | null) => value ? date.format(new Date(value + 'T00:00:00Z')) : '—';

function useQuery<T>(request: (signal: AbortSignal) => PromiseLike<{ data: T | null; error: unknown }>) {
  const [result, setResult] = useState<Result<T>>({ data: null, pending: true, error: false });
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult({ data: null, pending: true, error: false });
    void (async () => {
      try {
        const { data, error } = await request(controller.signal);
        if (!controller.signal.aborted) setResult({ data, error: Boolean(error), pending: false });
      } catch {
        if (!controller.signal.aborted) setResult({ data: null, error: true, pending: false });
      }
    })();
    return () => controller.abort();
  }, [request, attempt]);
  return { ...result, retry: () => retry((value) => value + 1) };
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="space-y-2 text-sm">
    <p className="text-danger">{message}</p>
    <Button variant="secondary" type="button" onClick={retry}>Coba lagi</Button>
  </div>;
}

function sampleMatchLabel(match: SampleMatch) {
  if (match.status === 'matched') return match.name;
  if (match.status === 'ambiguous') return 'Lebih dari satu referensi memiliki tarif ini';
  return 'Belum terpetakan';
}

function EditVisit({ client, workspace, visit, canManage, onCancel, onSaved, onConflict }: {
  client: SupabaseClient; workspace: string; visit: Visit; canManage: boolean;
  onCancel: () => void; onSaved: (visit: Visit) => void; onConflict: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [ucc, setUcc] = useState(visit.ucc_referred == null ? '' : visit.ucc_referred ? 'yes' : 'no');
  const [affiliate, setAffiliate] = useState<Affiliate | null>(() =>
    visit.ucc_affiliate_id && visit.ucc_affiliate_name
      ? { id: visit.ucc_affiliate_id, affiliate_name: visit.ucc_affiliate_name } : null);
  const [pic, setPic] = useState(visit.pic_profile_id ?? visit.pic_user_id ?? (visit.pic_override ? 'legacy' : ''));
  const [staffAffiliates, setStaffAffiliates] = useState<Affiliate[]>([]);
  const [conflict, setConflict] = useState(false);
  const [payerName, setPayerName] = useState(visit.payer_name ?? '');
  const previewRequest = useCallback((signal: AbortSignal) => {
    if (payerName.trim() === (visit.payer_name ?? '').trim()) {
      return Promise.resolve({ data: visit.sample_referral_match ?? null, error: null });
    }
    return client.rpc('hospitalops_referral_sample_preview', {
      target_workspace: workspace, payer_name: payerName.trim(), amount: visit.revenue,
    }).returns<SampleMatch>().abortSignal(signal);
  }, [client, workspace, payerName, visit.payer_name, visit.revenue, visit.sample_referral_match]);
  const sample = useQuery(previewRequest);
  const [selected, setSelected] = useState(() => visit.procedures?.map(({ id }) => id) ?? []);
  const [choices, setChoices] = useState(visit.procedures ?? []);
  const [procedureStatus, setProcedureStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setProcedureStatus('loading');
    void (async () => {
      try {
        if (!canManage) {
          const { data, error } = await client.rpc('hospitalops_staff_visit_catalog', {
            target_workspace: workspace, target_visit_id: visit.id,
          }).returns<{ procedures: Procedure[]; affiliates: Affiliate[] }>().abortSignal(abort.signal);
          if (error || !data) throw error ?? new Error('Missing visit catalog');
          if (!abort.signal.aborted) {
            setChoices(data.procedures); setStaffAffiliates(data.affiliates); setProcedureStatus('ready');
          }
          return;
        }
        const options: Procedure[] = [];
        for (let offset = 0; !abort.signal.aborted; offset += 500) {
          const { data, error } = await client.from('hospitalops_procedure_references')
            .select('id,procedure_name,care_category').eq('workspace_id', workspace)
            .order('name_key').range(offset, offset + 499).returns<Procedure[]>().abortSignal(abort.signal);
          if (error || !data) throw error ?? new Error('Missing procedure references');
          options.push(...data);
          if (data.length < 500) break;
        }
        if (!abort.signal.aborted) { setChoices(options); setProcedureStatus('ready'); }
      } catch {
        if (!abort.signal.aborted) setProcedureStatus('error');
      }
    })();
    return () => abort.abort();
  }, [client, workspace, attempt, canManage, visit.id]);
  const inFlight = useRef(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || conflict || (ucc === 'yes' && !affiliate)) return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? '').trim() || null;
    const admitted = canManage ? value('admitted') : null;
    const discharged = canManage ? value('discharged') : null;
    if (admitted && discharged && discharged < admitted) {
      setError('Tanggal keluar harus sama atau setelah tanggal masuk.');
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      const { data, error } = await client.rpc('hospitalops_patient_visit_update_touchpoint', {
        target_workspace: workspace, target_visit_id: visit.id, expected_revision: visit.revision,
        new_unit: value('unit'), new_payer_name: value('payer'),
        new_admitted_on: admitted, new_discharged_on: discharged,
        new_procedure_ids: selected.filter(Boolean),
        new_pic_override: pic === 'legacy' ? visit.pic_override ?? null : null,
        new_pic_user_id: pic && pic !== 'legacy' ? pic : null,
        new_ucc_referred: ucc === '' ? null : ucc === 'yes',
        new_ucc_affiliate_id: ucc === 'yes' ? affiliate?.id : null,
        new_touchpoint_id: value('touchpoint'), keep_touchpoint: !fields.has('touchpoint'),
      }).returns<Visit>();
      if (error?.code === 'PT409') {
        setConflict(true);
        setError('Kunjungan sudah diubah. Muat versi terbaru sebelum mengedit lagi.');
      } else if (error || !data) {
        setError('Perubahan gagal disimpan. Periksa akses atau coba lagi.');
      } else {
        onSaved(data);
      }
    } catch {
      setError('Perubahan gagal disimpan. Periksa koneksi dan coba lagi.');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const fields = [
    ['unit', 'Unit', 'text', visit.unit], ['payer', 'Penjamin', 'text', visit.payer_name],
    ['admitted', 'Tanggal masuk', 'date', visit.admitted_on],
    ['discharged', 'Tanggal keluar', 'date', visit.discharged_on],
  ];
  return <form onSubmit={save} className="space-y-3">
    {canManage && <fieldset className="rt-card grid gap-3 sm:grid-cols-2">
      <legend className="px-1 font-semibold">Kunjungan dan penjamin</legend>
      {fields.map(([name, label, type, value]) => <label key={name} className="block text-sm">
      {label}
      <input name={name ?? undefined} type={type ?? undefined} maxLength={120} defaultValue={value ?? ''}
        onChange={name === 'payer' ? (event) => setPayerName(event.target.value) : undefined}
        disabled={pending} className="rt-input mt-1 block w-full" />
    </label>)}</fieldset>}
    <fieldset className="rt-card space-y-3">
      <legend className="px-1 font-semibold">Atribusi</legend>
    {canManage && <PicAccountSelect client={client} workspace={workspace} label="PIC Kunjungan" includeProfiles
      value={pic} legacyName={visit.pic_user_id ? null : visit.pic_override} emptyLabel="Ikuti PIC otomatis"
      disabled={pending} onChange={setPic} />}
    <TouchpointPicker client={client} workspace={workspace} selected={visit.touchpoint} disabled={pending} />
    <fieldset className="space-y-2 rounded-lg border border-line p-3">
      <legend className="px-1 text-sm font-semibold">Teman UCC</legend>
      <label className="rt-label">Pasien dari Teman UCC
        <select className="rt-input mt-1 block w-full" value={ucc} disabled={pending}
          onChange={(event) => { setUcc(event.target.value); if (event.target.value !== 'yes') setAffiliate(null); }}>
          <option value="">Belum ditentukan</option>
          <option value="yes">Ya</option>
          <option value="no">Bukan</option>
        </select>
      </label>
      {ucc === 'yes' && <AffiliatePicker client={client} workspace={workspace}
        selected={affiliate} onSelect={setAffiliate} disabled={pending} options={canManage ? undefined : staffAffiliates}
        requestVisit={!canManage && procedureStatus === 'ready' ? visit.id : undefined} />}
    </fieldset>
    {sample.error && <LoadError message="Sample Rujukan gagal diperiksa." retry={sample.retry} />}
    {sample.data && sample.data.status !== 'ineligible' && <div className="rounded-lg border border-line p-3 text-sm">
      <p>Sample Rujukan</p>
      <p className="font-semibold">{sampleMatchLabel(sample.data)}</p>
    </div>}
    </fieldset>
    <fieldset className="rt-card space-y-2">
      <legend className="px-1 font-semibold">Tindakan</legend>
      {procedureStatus === 'loading' && <p role="status" className="text-sm">Memuat referensi tindakan…</p>}
      {procedureStatus === 'error' && <div role="alert" className="text-sm">
        <p>Referensi tindakan gagal dimuat.</p>
        <Button type="button" variant="secondary" onClick={() => retry((n) => n + 1)}>Coba lagi</Button>
      </div>}
      {procedureStatus === 'ready' && choices.length === 0 && <p className="text-sm">Tambahkan tindakan di Setup Referensi.</p>}
      {selected.map((id, index) => {
        const chosen = choices.find((item) => item.id === id);
        return <div key={index} className="space-y-2 rounded border border-line p-2">
          <label className="rt-label">Nama Tindakan {index + 1}
            <select className="rt-input mt-1 block w-full" value={id}
              disabled={pending || procedureStatus !== 'ready'}
              onChange={(event) => setSelected(selected.map((item, i) => i === index ? event.target.value : item))}>
              <option value="">Pilih tindakan</option>
              {choices.filter((item) => item.id === id || !selected.includes(item.id)).map((item) =>
                <option key={item.id} value={item.id}>{item.procedure_name}</option>)}
            </select>
          </label>
          <p className="text-sm">Kategori Perawatan: <strong>{chosen?.care_category ?? '—'}</strong></p>
          <Button variant="destructive" type="button" disabled={pending} onClick={() => setSelected(selected.filter((_, i) => i !== index))}>Hapus baris</Button>
        </div>;
      })}
      <Button variant="secondary" type="button"
        disabled={pending || procedureStatus !== 'ready' || selected.length >= Math.min(50, choices.length) || selected.includes('')}
        onClick={() => setSelected([...selected, ''])}>Tambah tindakan</Button>
    </fieldset>
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    <div className="rt-actions visit-edit-actions">
      {conflict ? <Button type="button" variant="ghost" onClick={onConflict}>Muat versi terbaru</Button>
        : <Button type="submit" variant="primary" loading={pending} disabled={pending || (ucc === 'yes' && !affiliate)}>{pending ? 'Menyimpan…' : 'Simpan'}</Button>}
      <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>Batal</Button>
    </div>
  </form>;
}

function VisitDetail({ client, workspace, id, canEdit, readOnly = false, onClose, onChange, startEditing = false, inline = false }: {
  client: SupabaseClient; workspace: string; id: string; canEdit: boolean; readOnly?: boolean; startEditing?: boolean; inline?: boolean; onClose: () => void; onChange: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState(startEditing);
  const [saved, setSaved] = useState<Visit | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState(false);
  const request = useCallback((signal: AbortSignal) => client.rpc('hospitalops_patient_visit_detail', {
    target_workspace: workspace, target_visit_id: id,
  }).returns<Visit>().abortSignal(signal), [client, workspace, id]);
  const { data: loaded, pending, error, retry } = useQuery(request);
  const data = saved ?? loaded;
  const canChange = Boolean(data && !readOnly && (canEdit || data.can_edit_attribution));
  const showEditor = editing && canChange;
  async function claim() {
    if (claiming || !data) return;
    setClaiming(true); setClaimError(false);
    try {
      const result = await client.rpc('hospitalops_pic_claim_request', {
        target_workspace: workspace, target_visit_id: id,
      });
      if (result.error) setClaimError(true);
      else setSaved({ ...data, my_pic_claim: 'pending' });
    } catch { setClaimError(true); }
    finally { setClaiming(false); }
  }
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [inline]);
  const groups = data ? [
    { title: 'Kunjungan', fields: [
      ['No. RM', data.mrn], ['Registrasi', data.registration], ['Unit', data.unit], ['Dokter', data.doctor_name],
      ['Tanggal masuk', formatDate(data.admitted_on)], ['Tanggal keluar', formatDate(data.discharged_on)],
    ] },
    { title: 'Penjamin dan pendapatan', fields: [
      ['Penjamin', data.payer_name], ['Tipe Penjamin', data.payer_type ?? 'Belum terpetakan'],
      ['Pendapatan', data.revenue === null ? null : money.format(data.revenue)],
    ] },
    { title: 'Atribusi', fields: [
      ['Mitra asal', data.partner_name ?? 'Tanpa mitra'], ...(data.payer_group ? [['Group SIMRS', data.payer_group]] : []),
      ['Teman UCC', data.ucc_referred === true ? data.ucc_affiliate_name : data.ucc_referred === false ? 'Bukan' : 'Belum ditentukan'],
      ['PIC Kunjungan', data.pic_assignment?.name ?? data.pic_override ?? data.pic_utama ?? 'Belum ditetapkan'],
      ...(data.pic_override ? [['PIC Utama (referensi)', data.pic_utama ?? 'Belum ditetapkan']] : []),
      ['Touch Point Pertama', data.touchpoint ? touchpointLabel(data.touchpoint) : 'Belum ditentukan'],
      ...(data.sample_referral_match && data.sample_referral_match.status !== 'ineligible'
        ? [['Sample Rujukan', sampleMatchLabel(data.sample_referral_match)]] : []),
    ] },
  ] : [];
  const content = <>
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 id="visit-title" className="text-xl font-semibold">{data?.patient_name ?? 'Detail kunjungan'}</h2>
        <Button variant="ghost" type="button" autoFocus onClick={onClose}>Tutup</Button>
      </div>
      {pending && <LoadingRows label="Memuat detail…" />}
      {error && <LoadError message="Detail kunjungan gagal dimuat." retry={retry} />}
      {saved && !showEditor && <p role="status" className="rt-notice" data-tone="success">Perubahan disimpan.</p>}
      {data && !showEditor && <div className="space-y-4">
        {groups.map(group => <section className="rt-card space-y-2" key={group.title}>
          <h3 className="font-semibold">{group.title}</h3>
          <dl className="rt-dl">{group.fields.map(([label, value]) => <div key={label}>
            <dt>{label}</dt><dd>{value ?? '—'}</dd>
          </div>)}</dl>
          {group.title === 'Atribusi' && canEdit && <VisitPartner key={data.partner_id ?? 'none'} client={client} workspace={workspace} visit={id} current={data.partner_id ?? null}
            onSaved={() => { setSaved(null); retry(); onChange(); }} />}
        </section>)}
        {data.procedures?.length ? <section className="rt-card space-y-2">
          <h3 className="font-semibold">Tindakan dan Kategori Perawatan</h3>
          <ul className="space-y-1">
            {data.procedures.map((item) => <li key={item.id}>{item.procedure_name} · {item.care_category}</li>)}
          </ul>
        </section> : null}
      </div>}
      {data && canChange && !pending && (showEditor
        ? <EditVisit client={client} workspace={workspace} visit={data} canManage={canEdit} onCancel={() => setEditing(false)}
            onSaved={(visit) => { setSaved(visit); setEditing(false); onChange(); }}
            onConflict={() => { setSaved(null); setEditing(false); retry(); onChange(); }} />
        : <Button variant="secondary" type="button" className="mt-4" onClick={() => setEditing(true)}>Edit kunjungan</Button>)}
      {data && !canEdit && !showEditor && <div className="mt-3 space-y-2 text-sm">
        {data.my_pic_claim === 'pending' && <p role="status">Klaim PIC menunggu ACC Manager.</p>}
        {data.my_pic_claim === 'rejected' && <p>Klaim PIC terakhir ditolak.</p>}
        {data.my_pic_claim === 'approved' && <p>Klaim PIC terakhir disetujui.</p>}
        {!readOnly && !data.can_edit_attribution && data.my_pic_claim !== 'pending' &&
          <Button variant="secondary" type="button" disabled={claiming} onClick={claim}>
            {claiming ? 'Mengajukan…' : 'Klaim PIC Kunjungan'}
          </Button>}
        {claimError && <p role="alert" className="rt-notice" data-tone="danger">Klaim PIC gagal diajukan. Coba lagi.</p>}
      </div>}
    </>;
  return inline
    ? <section className="runtut-detail-panel" aria-labelledby="visit-title">{content}</section>
    : <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); onClose(); }}
        aria-labelledby="visit-title" className="runtut-sheet">{content}</dialog>;
}

function VisitPage({ client, workspace, canEdit, readOnly, filters, cursor, pageNumber, previous, next, onVisitChange, onSort }: {
  client: SupabaseClient; workspace: string; canEdit: boolean; readOnly: boolean; filters: Filters; cursor: string | null;
  pageNumber: number; previous: () => void; next: (cursor: string) => void; onVisitChange: () => void; onSort: (sort: string) => void;
}) {
  const [id, direction] = filters.sort.split('_');
  const sorting = { state: id ? { id, desc: direction === 'desc' } : null, columns: [], initial: '', choose: onSort,
    // Tanggal keluar dimulai dari yang terbaru.
    toggle: (next: string) => onSort(next === id ? direction ? next : next + '_desc' : next === 'date' ? 'date_desc' : next) };
  const [selected, select] = useState<string | null>(null);
  const request = useCallback((signal: AbortSignal) => client.rpc('runtut_visit_page', { w: workspace, payload: {
    cursor, search: filters.search, from: filters.from, to: filters.to, unit: filters.unit, payer_type: filters.payerType, sort: filters.sort,
  } }).returns<Page>().abortSignal(signal), [client, workspace, cursor, filters]);
  const { data, pending, error, retry } = useQuery(request);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [inline, setInline] = useState(() => window.matchMedia('(min-width: 1280px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1280px)');
    const update = () => setInline(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return <div className={inline && selected ? 'runtut-split' : undefined}>
    <section aria-label="Daftar kunjungan" className="min-w-0 space-y-4">
    {pending && <LoadingRows label="Memuat kunjungan…" />}
    {error && <LoadError message="Daftar kunjungan gagal dimuat." retry={retry} />}
    {data?.rows.length === 0 && <p className="rt-empty">Tidak ada kunjungan yang cocok.</p>}
    {!!data?.rows.length && <div className="rt-table-wrap visit-table-wrap">
      <table className="rt-table visit-table" aria-label="Daftar pasien">
        <thead><tr><SortHead sorting={sorting} id="name">Pasien</SortHead><SortHead sorting={sorting} id="unit">{inline && selected ? 'Unit dan penjamin' : 'Unit'}</SortHead>
          {!(inline && selected) && <SortHead sorting={sorting} id="payer">Penjamin</SortHead>}
          <SortHead sorting={sorting} id="date">Tanggal keluar</SortHead></tr></thead>
        <tbody>{data.rows.map(visit => <tr key={visit.id} data-selected={selected === visit.id ? true : undefined}>
          <th scope="row">
            <button type="button" className="min-h-10 text-left font-semibold text-link underline underline-offset-4"
              aria-current={selected === visit.id ? 'true' : undefined}
              onClick={event => { trigger.current = event.currentTarget; select(visit.id); }}>
              {visit.patient_name}{visit.registration && <small>{visit.registration}</small>}
            </button>
          </th>
          <td><span className="visit-card-label">Unit</span>{visit.unit ?? '—'}
            {inline && selected && <small>{visit.payer_name ?? '—'} · {visit.payer_type ?? 'Belum terpetakan'}</small>}
          </td>
          {!(inline && selected) && <td><span className="visit-card-label">Penjamin</span>
            <div>{visit.payer_name ?? '—'}<small>{visit.payer_type ?? 'Belum terpetakan'}</small></div>
          </td>}
          <td><span className="visit-card-label">Tanggal keluar</span>{formatDate(visit.discharged_on)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    <nav aria-label="Paginasi kunjungan" className="rt-pager">
      <span>Halaman {pageNumber}</span>
      <div className="rt-actions">
      <Button variant="secondary" type="button" disabled={pageNumber === 1} onClick={previous}>Sebelumnya</Button>
      <Button variant="secondary" type="button" disabled={!data?.more || !data.next_cursor}
        onClick={() => { if (data?.next_cursor) next(data.next_cursor); }}>Berikutnya</Button>
      </div>
    </nav>
    </section>
    {selected && <VisitDetail key={selected} client={client} workspace={workspace} id={selected} canEdit={canEdit} readOnly={readOnly} inline={inline} onChange={() => { retry(); onVisitChange(); }}
      onClose={() => { select(null); requestAnimationFrame(() => trigger.current?.focus()); }} />}
  </div>;
}

function WorkspaceVisits({ client, workspace, canEdit, readOnly, units }: { client: SupabaseClient; workspace: string; canEdit: boolean; readOnly: boolean; units: string[] }) {
  // Filter awal tim bisa berisi beberapa unit layanan, dikirim dengan pemisah |.
  const teamUnits = units.join('|');
  const [filterOpen, setFilterOpen] = useState(false);
  const optionsRequest = useCallback((signal: AbortSignal) => filterOpen
    ? client.rpc('hospitalops_patient_filter_options', { target_workspace: workspace })
      .returns<FilterOptions>().abortSignal(signal)
    : Promise.resolve({ data: null, error: null }), [client, workspace, filterOpen]);
  const options = useQuery<FilterOptions>(optionsRequest);
  const [draft, setDraft] = useState({ ...emptyFilters, unit: teamUnits });
  const [filters, setFilters] = useState({ ...emptyFilters, unit: teamUnits });
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors[cursors.length - 1];
  const invalidRange = Boolean(draft.from && draft.to && draft.from > draft.to);
  const activeFilters = Object.values(filters).some(Boolean);
  const advancedFilters = Boolean(filters.from || filters.to || filters.unit || filters.payerType || filters.sort);
  const fields = [
    { name: 'from', label: 'Tanggal keluar dari', type: 'date' },
    { name: 'to', label: 'Tanggal keluar sampai', type: 'date' },
  ] as const;

  return <>
    <form className="visit-filters" onSubmit={(event) => {
      event.preventDefault();
      if (invalidRange) return;
      setFilters({ ...draft, search: draft.search.trim() });
      setCursors([null]);
    }}>
      <label className="visit-search">
        <span className="sr-only">Cari kunjungan</span>
        <Search size={16} aria-hidden="true" />
        <input type="search" className="rt-input" maxLength={120}
          placeholder="Nama, RM, atau registrasi"
          value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} />
      </label>
      <details className="visit-filter-details" onToggle={(event) => setFilterOpen(event.currentTarget.open)}>
        <summary className="visit-filter-toggle"><ListFilter size={16} aria-hidden="true" /> Filter{advancedFilters ? ' · aktif' : ''}</summary>
        <div className="visit-filter-panel rt-card space-y-2">
          <div className="visit-filter-fields">
            {fields.map(({ name, label, type }) => <label key={name} className="block min-w-0 text-sm">
              {label}
              <input type={type} className="rt-input mt-1 block w-full min-w-0" maxLength={120}
                value={draft[name]} onChange={(event) => setDraft({ ...draft, [name]: event.target.value })} />
            </label>)}
            {([
              ['unit', 'Nama unit', options.data?.units ?? []],
              ['payerType', 'Tipe Penjamin', options.data?.payer_types ?? []],
            ] as const).map(([name, label, values]) => <label key={name} className="block min-w-0 text-sm">
              {label}
              <select className="rt-input mt-1 block w-full min-w-0" value={draft[name]}
                disabled={options.pending || options.error}
                onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}>
                <option value="">Semua {name === 'unit' ? 'unit' : 'tipe penjamin'}</option>
                {name === 'unit' && units.length > 1 && <option value={teamUnits}>{units.join(' + ')}</option>}
                {draft[name] && !values.includes(draft[name]) && !(name === 'unit' && units.length > 1 && draft[name] === teamUnits) && <option value={draft[name]}>{draft[name]}</option>}
                {values.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>)}
            <label className="block min-w-0 text-sm">Urutkan
              <select className="rt-input mt-1 block w-full min-w-0" value={draft.sort} onChange={event => setDraft({ ...draft, sort: event.target.value })}>
                <option value="">Data terbaru masuk</option>
                {/* Urutan Z ke A hanya dari judul kolom, jadi tampil di sini kalau sedang dipakai. */}
                {visitSorts.filter(([id]) => id === draft.sort || !id.endsWith('_desc') || id === 'date_desc').map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></label>
          </div>
          {options.pending && <p role="status" className="mt-2 text-sm">Memuat pilihan filter…</p>}
          {options.error && <LoadError message="Pilihan filter gagal dimuat." retry={options.retry} />}
          <Button type="button" variant="ghost" disabled={!activeFilters && !Object.values(draft).some(Boolean)}
            onClick={() => { setDraft(emptyFilters); setFilters(emptyFilters); setCursors([null]); }}>Reset</Button>
        </div>
      </details>
      <Button className="visit-filter-submit" type="submit" variant="primary" disabled={invalidRange}>Terapkan</Button>
      {invalidRange && <p role="alert" className="rt-notice" data-tone="danger">Tanggal akhir harus sama atau setelah tanggal awal.</p>}
    </form>
    <VisitPage key={JSON.stringify([filters, cursor])} client={client} workspace={workspace}
      canEdit={canEdit} readOnly={readOnly} onVisitChange={options.retry} filters={filters}
      onSort={sort => { setDraft(current => ({ ...current, sort })); setFilters(current => ({ ...current, sort })); setCursors([null]); }} cursor={cursor} pageNumber={cursors.length}
      previous={() => setCursors((current) => current.length > 1 ? current.slice(0, -1) : current)}
      next={(next) => setCursors((current) => current[current.length - 1] === next ? current : [...current, next])} />
  </>;
}

const workspacePages = [
  ['space', 'Ruang Kerja'],
  ['plan', 'Target & Analitik'],
  ['visits', 'Kunjungan'],
  ['crm', 'CRM'],
  ['leads', 'Leads Campaign Ads'],
  ['reference', 'Setup Referensi'],
] as const;
type WorkspacePage = typeof workspacePages[number][0];
const references = [
  ['payer', 'Penjamin'], ['procedure', 'Tindakan'], ['sample', 'Sample Rujukan'],
  ['ucc', 'Teman UCC'],
] as const;
const spaces = [['task', 'Tugas Saya'], ['monitor', 'Monitoring CRM'], ['event', 'Event'], ['campaign', 'Campaign'], ['pipeline', 'Pipeline Mitra'],
  ['ucc', 'Teman UCC Saya'], ['content', 'Rencana Konten'], ['contribution', 'Kontribusi Saya'], ['approvals', 'Approval']] as const;
const crmViews = [['payer', 'Penjamin'], ['partner', 'Mitra']] as const;
const approvalViews: [RequestStatus, string][] = [
  ['pending', 'Menunggu ACC'], ['approved', 'Riwayat disetujui'], ['rejected', 'Riwayat ditolak'],
];
type Submenu = { id: string; label: string; selected: boolean; choose: () => void; count?: number };
function submenu<T extends string>(items: readonly (readonly [T, string])[], active: T, change: (id: T) => void): Submenu[] {
  return items.map(([id, label]) => ({ id, label, selected: id === active, choose: () => change(id) }));
}


export default function VisitDirectory({ client, userId, account, themeToggle }: { client: SupabaseClient; userId: string; account: ReactNode; themeToggle: ReactNode }) {
  const [page, setPage] = useState<WorkspacePage>('visits');
  const [menuOpen, setMenuOpen] = useState(false);
  const [rail, setRail] = useState(false);
  const menuDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 880px)');
    const closeOnDesktop = () => { if (desktop.matches) menuDialog.current?.close(); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);
  const [chosen, choose] = useState('');
  const [approvalVisit, setApprovalVisit] = useState<string | null>(null);
  const [referenceKind, setReferenceKind] = useState<typeof references[number][0] | 'rbac'>('payer');
  const [spaceView, setSpaceView] = useState<typeof spaces[number][0]>('task');
  const [planKind, setPlanKind] = useState<PlanKind | 'analytics'>('service');
  const [visitPage, setVisitPage] = useState<'directory' | 'import'>('directory');
  const [approvalView, setApprovalView] = useState<RequestStatus>('pending');
  const [payer, setPayer] = useState<string | null>(null);
  const [partner, setPartner] = useState<string | null>(null);
  const [crmView, setCrmView] = useState<typeof crmViews[number][0]>('payer');
  const [payerTab, setPayerTab] = useState<PayerProfileTab>('Profil Penjamin');
  const request = useCallback((signal: AbortSignal) => client.rpc('runtut_workspace_bootstrap')
    .returns<{ memberships: Membership[]; initial_access: WorkspaceAccess | null }>().abortSignal(signal), [client]);
  const { data, pending, error, retry } = useQuery(request);
  const workspaces = data?.memberships;
  const membership = workspaces?.find(item => item.hospitalops_workspaces?.id === chosen) ?? workspaces?.[0];
  const workspace = membership?.hospitalops_workspaces;
  const workspaceId = workspace?.id;
  const counts = useActionCounts(client, workspaceId, page + spaceView);
  const [accessResult, setAccessResult] = useState<{ id: string; access: WorkspaceAccess | null }>();
  const [accessVersion, reloadAccess] = useState(0);
  const useInitialAccess = !chosen && accessVersion === 0;
  useEffect(() => {
    if (!workspaceId || useInitialAccess) return;
    const abort = new AbortController();
    void Promise.resolve(client.rpc('runtut_feature_access', { w: workspaceId })
      .returns<WorkspaceAccess>().abortSignal(abort.signal)).then(result => {
      if (!abort.signal.aborted) setAccessResult({ id: workspaceId, access: result.error ? null : result.data });
    }).catch(() => { if (!abort.signal.aborted) setAccessResult({ id: workspaceId, access: null }); });
    return () => abort.abort();
  }, [client, workspaceId, accessVersion, useInitialAccess]);
  if (pending) return <LoadingRows label="Memuat workspace…" />;
  if (error) return <div className="runtut-content"><LoadError message="Workspace gagal dimuat." retry={retry} />{account}</div>;
  if (!workspace) return <div className="runtut-content"><p>Akun ini belum punya akses ke workspace.</p>{account}</div>;
  if (!useInitialAccess && accessResult?.id !== workspace.id) return <LoadingRows label="Memuat izin fitur…" />;
  const access = useInitialAccess ? data?.initial_access : accessResult?.access;
  if (!access) return <div className="runtut-content"><LoadError message="Izin fitur gagal dimuat." retry={() => reloadAccess(n => n + 1)} />{account}</div>;
  const canEdit = membership?.role === 'owner';
  const { features: allowed, menus } = access;
  const canAnalyze = allowed.plan && access.role === 'manager' && workspace.id === analyticsWorkspaceId;
  const activePlan = planKind === 'analytics' && !canAnalyze ? 'service' : planKind;
  const visiblePages = workspacePages.filter(([key]) =>
    key === 'reference' ? allowed.references || access.admin
    : key === 'visits' ? menus.visits > 0 || allowed.import
    : key === 'space' ? spaces.some(([item]) => menus[item] > 0)
    : menus[key] > 0);
  const active = visiblePages.some(([key]) => key === page) ? page : visiblePages[0]?.[0];
  if (!active) return <div className="runtut-content"><p>Belum ada fitur yang diizinkan untuk akun ini.</p>{account}</div>;
  const spaceItems = spaces.filter(([key]) => menus[key] > 0);
  const activeSpace = spaceItems.some(([key]) => key === spaceView) ? spaceView : spaceItems[0]?.[0] ?? 'task';
  const importing = allowed.import && (visitPage === 'import' || !allowed.visits);
  const viewOnly = active !== 'reference' && !(active === 'visits' && importing) && !(active === 'space' && activeSpace === 'contribution') && menus[active === 'space' ? activeSpace : active] === 1;
  const claimsOpen = active === 'space' && activeSpace === 'approvals';
  const referenceView = allowed.references ? referenceKind : 'rbac';
  const visitItems: ['directory' | 'import', string][] = [];
  if (allowed.visits) visitItems.push(['directory', 'Daftar Kunjungan']);
  if (allowed.import) visitItems.push(['import', 'Impor Excel SIMRS']);
  const children: Record<WorkspacePage, Submenu[]> = {
    space: submenu(spaceItems, activeSpace, setSpaceView).map(item => ({ ...item, count: counts[item.id as keyof ActionCounts] })),
    plan: submenu([...workspaceTargetKinds, ...(canAnalyze ? [['analytics','Analitik'] as const] : [])], activePlan, setPlanKind),
    visits: allowed.import ? submenu(visitItems, importing ? 'import' : 'directory', setVisitPage) : [],
    reference: submenu([
      ...(allowed.references ? references : []),
      ...(access.admin ? [['rbac', 'Kelola Anggota Tim'] as const] : []),
    ], referenceView, setReferenceKind),
    crm: submenu(crmViews, crmView, view => { setPayer(null); setPartner(null); setCrmView(view); }), leads: [],
  };
  const pageCount = (key: WorkspacePage) => key === 'leads' ? counts.leads ?? 0 : children[key].reduce((sum, item) => sum + (item.count ?? 0), 0);
  const title = children[active].find(item => item.selected)?.label ?? workspacePages.find(([key]) => key === active)?.[1];
  function openPartner(id: string) { setPayer(null); setPartner(id); setCrmView('partner'); setPage('crm'); }
  function openAccount(kind: AccountKind, id: string) {
    if (kind === 'partner') return openPartner(id);
    setPartner(null); setPayerTab('Jejak Relasi'); setPayer(id); setCrmView('payer'); setPage('crm');
  }
  const menuIcons = {
    space: Briefcase, plan: Target, visits: ClipboardList,
    crm: Handshake, leads: Target, reference: Settings2,
  };
  const mobileLabels = { space: 'Kerja', plan: 'Target', visits: 'Kunjungan', crm: 'CRM', leads: 'Leads', reference: 'Setup' };
  const RailIcon = rail ? PanelLeftOpen : PanelLeftClose;
  const navigation = (compact = false) => <>
      {!compact && <label className="runtut-workspace-picker">
        Workspace
        <select value={workspace.id} onChange={(event) => { setApprovalVisit(null); setPayer(null); setPartner(null); choose(event.target.value); }}>
          {workspaces?.flatMap(({ hospitalops_workspaces: item }) => item ? [<option key={item.id} value={item.id}>{item.name}</option>] : [])}
        </select>
      </label>}
      <nav className="runtut-menu" aria-label="Navigasi utama">
        {visiblePages.map(([key,label]) => {
          const Icon = menuIcons[key];
          const current = active === key ? (children[key].length ? 'true' : 'page') : undefined;
          const navigate = () => {
            if (!children[key].length) menuDialog.current?.close();
            if (key === 'crm' && active === 'crm') setPayer(null);
            setApprovalVisit(null);
            setPage(key);
            if (compact) {
              setRail(false);
              requestAnimationFrame(() => document.getElementById('runtut-main-content')?.focus({ preventScroll: true }));
            }
          };
          return <div key={key} className="runtut-menu-group">
            {compact ? <span className="runtut-rail-item"><IconButton icon={<Icon size={18} strokeWidth={1.75} aria-hidden="true" />} label={pageCount(key) ? `${label}, ${pageCount(key)} perlu ditindaklanjuti` : label} aria-current={current} onClick={navigate} /><span aria-hidden="true"><ActionBadge count={pageCount(key)} /></span></span>
              : <button className="runtut-menu-label" type="button" aria-current={current}
                aria-expanded={children[key].length ? active === key : undefined} onClick={navigate}>
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />{label}
                {(active !== key || !children[key].length) && <ActionBadge count={pageCount(key)} />}
              </button>}
            {!compact && active === key && !!children[key].length && <ul className="runtut-submenu">
              {children[key].map(item => <li key={item.id}>
                <button type="button" aria-current={item.selected ? 'page' : undefined}
                  onClick={() => { item.choose(); setApprovalVisit(null); menuDialog.current?.close(); }}>
                  {item.label}<ActionBadge count={item.count} />
                </button>
              </li>)}
            </ul>}
          </div>;
        })}
      </nav>
  </>;
  return <div className={rail ? "runtut-shell runtut-shell-rail" : "runtut-shell"}>
    <a className="runtut-skip-link" href="#runtut-main-content">Lewati ke konten utama</a>
    <header className="runtut-page-heading">
      <button type="button" className="runtut-mobile-toggle" aria-label="Buka menu" aria-haspopup="dialog"
        aria-controls="runtut-mobile-menu" aria-expanded={menuOpen}
        onClick={() => {
          const dialog = menuDialog.current;
          if (dialog && !dialog.open) { dialog.showModal(); setMenuOpen(true); }
        }}>
        <Menu size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <h1 id="runtut-page-title">{title}</h1>
      {themeToggle}
    </header>
    {children[active].length > 1 && <nav className="runtut-tabs runtut-tabs-mobile" aria-label="Submenu">
      {children[active].map(item => <button key={item.id} type="button"
        aria-current={item.selected ? 'page' : undefined}
        onClick={() => { item.choose(); setApprovalVisit(null); }}>{item.label}<ActionBadge count={item.count} /></button>)}
    </nav>}
    <aside id="runtut-desktop-sidebar" className="runtut-sidebar">
      <div className="runtut-sidebar-heading">
        {!rail && <div className="runtut-brand">Runtut</div>}
        <button className="runtut-rail-toggle" type="button" aria-controls="runtut-desktop-sidebar"
          aria-expanded={!rail} aria-label={rail ? 'Lebarkan sidebar' : 'Ringkas sidebar'} title={rail ? 'Lebarkan sidebar' : 'Ringkas sidebar'}
          onClick={() => setRail(!rail)}><RailIcon size={16} strokeWidth={1.75} aria-hidden="true" /></button>
      </div>
      {navigation(rail)}
      {!rail && account}
    </aside>
    <dialog id="runtut-mobile-menu" className="runtut-mobile-drawer" ref={menuDialog}
      aria-labelledby="runtut-menu-title" onClose={() => setMenuOpen(false)}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="runtut-drawer-panel">
        <header className="runtut-drawer-heading">
          <h2 id="runtut-menu-title">Menu Runtut</h2>
          <IconButton label="Tutup menu" icon={<X size={16} strokeWidth={1.75} aria-hidden="true" />} onClick={() => menuDialog.current?.close()} />
        </header>
        {navigation()}
        {account}
      </div>
    </dialog>
    <section id="runtut-main-content" tabIndex={-1} className="runtut-content space-y-4" aria-labelledby="runtut-page-title">
    {viewOnly && <p className="rt-notice">Lihat saja untuk tim {access.teams.join(' dan ')}.</p>}
    {active === 'space' ? activeSpace === 'approvals' ? <>
      {canEdit && <nav className="runtut-tabs" aria-label="Status pengajuan">
        {approvalViews.map(([id, label]) => <button key={id} type="button" aria-current={approvalView === id ? 'page' : undefined}
          onClick={() => { setApprovalVisit(null); setApprovalView(id); }}>{label}</button>)}
      </nav>}
      <WorkApprovals key={workspace.id + approvalView + 'work'} client={client} workspace={workspace.id} view={canEdit ? approvalView : 'pending'} />
      <PicClaims key={workspace.id + approvalView} view={canEdit ? approvalView : 'pending'} client={client} workspace={workspace.id} canManage={canEdit}
      onOpenVisit={id => { if (allowed.visits) setApprovalVisit(id); }} />
    </> : activeSpace === 'pipeline' ? <PartnerDeals key={workspace.id} client={client} workspace={workspace.id} readOnly={menus.pipeline < 2}
        onOpenCrm={allowed.crm ? openPartner : undefined} />
      : activeSpace === 'ucc' ? <MyUcc key={workspace.id} client={client} workspace={workspace.id} readOnly={menus.ucc < 2} />
      : activeSpace === 'content' ? <ContentPlans key={workspace.id} client={client} workspace={workspace.id} readOnly={menus.content < 2} />
      : activeSpace === 'contribution' ? <MyContribution key={workspace.id} client={client} workspace={workspace.id} />
      : activeSpace === 'task' ? <WorkTasks key={workspace.id} client={client} workspace={workspace.id} readOnly={menus.task < 2} />
      : activeSpace === 'monitor' ? <CrmMonitor key={workspace.id} client={client} workspace={workspace.id} readOnly={menus.monitor < 2 || menus.crm < 2} onOpen={menus.crm > 0 ? openAccount : undefined} />
      : <WorkPlans key={workspace.id + activeSpace} client={client} workspace={workspace.id} kind={activeSpace} readOnly={menus[activeSpace] < 2} /> : active === 'leads' ? <CampaignLeads key={workspace.id} client={client} workspace={workspace.id} canLink={allowed.visits} readOnly={menus.leads < 2} /> : active === 'plan' ? activePlan === 'analytics'
      ? <WorkspaceAnalytics key={workspace.id} client={client} workspace={workspace.id} />
      : <WorkspacePlan key={workspace.id} client={client} workspace={workspace.id} userId={userId} canManage={canEdit} readOnly={menus.plan < 2} defaultUnit={access.plan_unit} kind={activePlan} /> : active === 'crm' ? crmView === 'partner' ? <Partners key={workspace.id + (partner ?? '')} client={client} workspace={workspace.id} initial={partner} readOnly={menus.crm < 2} /> : <PayerCrm key={workspace.id} client={client} workspace={workspace.id} readOnly={menus.crm < 2} selected={payer}
      onSelect={value => { setPayerTab('Profil Penjamin'); setPayer(value); }} tab={payerTab} onTabChange={setPayerTab} onOpenPartner={openPartner} /> : active === 'reference'
      ? referenceView === 'rbac'
        ? <WorkspaceRbac key={workspace.id} client={client} workspace={workspace.id} userId={userId} onChange={() => reloadAccess(n => n + 1)} />
        : referenceView === 'ucc'
          ? <TemanUcc key={workspace.id} client={client} workspace={workspace.id} />
          : <PayerReference key={workspace.id + referenceView} kind={referenceView} client={client} workspace={workspace.id} />
      : importing
        ? <SimrsImport key={workspace.id} client={client} workspace={workspace.id} />
        : <WorkspaceVisits key={workspace.id} client={client} workspace={workspace.id} canEdit={canEdit} readOnly={menus.visits < 2} units={access.visit_units} />}
    {claimsOpen && allowed.visits && approvalVisit && <VisitDetail key={approvalVisit} client={client} workspace={workspace.id}
      id={approvalVisit} canEdit={canEdit} readOnly={menus.visits < 2} startEditing onClose={() => setApprovalVisit(null)} onChange={() => {}} />}
    </section>
    {visiblePages.length > 1 && <nav className="runtut-bottom-nav" aria-label="Navigasi cepat">
      {/* Setup Referensi dibuka lewat menu supaya navigasi bawah tetap muat. */}
      {visiblePages.filter(([key]) => key !== 'reference').map(([key, label]) => {
        const Icon = menuIcons[key];
        return <button key={key} type="button" aria-label={pageCount(key) ? `${label}, ${pageCount(key)} perlu ditindaklanjuti` : label}
          aria-current={active === key ? 'page' : undefined}
          onClick={() => { setApprovalVisit(null); setPage(key); }}>
          <Icon size={20} strokeWidth={1.75} aria-hidden="true" />{mobileLabels[key]}<ActionBadge count={pageCount(key)} />
        </button>;
      })}
    </nav>}
  </div>;
}
