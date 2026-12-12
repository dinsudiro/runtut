import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Workspace = { id: string; name: string };
type Visit = {
  id: string;
  patient_name: string;
  mrn: string | null;
  registration: string | null;
  admitted_on: string | null;
  discharged_on: string | null;
  unit: string | null;
  payer_name: string | null;
  payer_group: string | null;
  revenue: number | null;
};
type Filters = { search: string; from: string; to: string; unit: string; payer: string };
const emptyFilters: Filters = { search: '', from: '', to: '', unit: '', payer: '' };
type Page = { rows: Visit[]; more: boolean; next_cursor: string | null };
type Result<T> = { data: T | null; pending: boolean; error: boolean };

const control = 'rounded-lg border border-slate-400 bg-white px-3 py-2 text-sm font-medium disabled:opacity-50';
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
    <p className="text-red-800">{message}</p>
    <button className={control} onClick={retry}>Coba lagi</button>
  </div>;
}

function VisitDetail({ client, workspace, id, onClose }: {
  client: SupabaseClient; workspace: string; id: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useCallback((signal: AbortSignal) => client.rpc('hospitalops_patient_visit_detail', {
    target_workspace: workspace, target_visit_id: id,
  }).returns<Visit>().abortSignal(signal), [client, workspace, id]);
  const { data, pending, error, retry } = useQuery(request);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const fields = data ? [
    ['No. RM', data.mrn], ['Registrasi', data.registration], ['Unit', data.unit],
    ['Tanggal masuk', formatDate(data.admitted_on)], ['Tanggal keluar', formatDate(data.discharged_on)],
    ['Penjamin', data.payer_name], ['Kelompok penjamin', data.payer_group],
    ['Pendapatan', data.revenue === null ? null : money.format(data.revenue)],
  ] : [];
  return (
    <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); onClose(); }}
      aria-labelledby="visit-title" className="w-[calc(100%-2rem)] max-w-lg rounded-xl p-5 backdrop:bg-slate-950/50">
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 id="visit-title" className="text-xl font-semibold">{data?.patient_name ?? 'Detail kunjungan'}</h2>
        <button className={control} autoFocus onClick={onClose}>Tutup</button>
      </div>
      {pending && <p role="status">Memuat detail…</p>}
      {error && <LoadError message="Detail kunjungan gagal dimuat." retry={retry} />}
      {data && <dl className="grid grid-cols-2 gap-4 text-sm">
        {fields.map(([label, value]) => <div key={label}>
          <dt className="text-slate-600">{label}</dt><dd className="break-words font-medium">{value ?? '—'}</dd>
        </div>)}
      </dl>}
    </dialog>
  );
}

function VisitPage({ client, workspace, filters, cursor, pageNumber, previous, next }: {
  client: SupabaseClient; workspace: string; filters: Filters; cursor: string | null;
  pageNumber: number; previous: () => void; next: (cursor: string) => void;
}) {
  const [selected, select] = useState<string | null>(null);
  const request = useCallback((signal: AbortSignal) => client.rpc('hospitalops_patient_search_page', {
    target_workspace: workspace, before_id: cursor, page_size: 25,
    search_text: filters.search || null,
    discharged_from: filters.from || null, discharged_to: filters.to || null,
    visit_unit: filters.unit || null, payer: filters.payer || null,
  }).returns<Page>().abortSignal(signal), [client, workspace, cursor, filters]);
  const { data, pending, error, retry } = useQuery(request);
  const trigger = useRef<HTMLButtonElement | null>(null);

  return <section aria-label="Daftar kunjungan" className="space-y-4">
    {pending && <p role="status">Memuat kunjungan…</p>}
    {error && <LoadError message="Daftar kunjungan gagal dimuat." retry={retry} />}
    {data?.rows.length === 0 && <p>Tidak ada kunjungan yang cocok.</p>}
    {Boolean(data?.rows.length) && <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
      {data?.rows.map((visit) => <li key={visit.id} className="grid gap-2 px-4 py-3 sm:grid-cols-3 sm:items-center">
        <button className="min-h-10 text-left font-semibold text-brand-900 underline underline-offset-4"
          onClick={(event) => { trigger.current = event.currentTarget; select(visit.id); }}>
          {visit.patient_name}
          {visit.registration && <span className="block text-xs font-normal text-slate-600">{visit.registration}</span>}
        </button>
        <span className="break-words text-sm">{visit.unit ?? '—'}</span>
        <span className="text-sm text-slate-600">Keluar {formatDate(visit.discharged_on)}</span>
      </li>)}
    </ul>}
    <nav aria-label="Paginasi kunjungan" className="flex flex-wrap items-center gap-3">
      <button className={control} disabled={pageNumber === 1} onClick={previous}>Sebelumnya</button>
      <span className="text-sm">Halaman {pageNumber}</span>
      <button className={control} disabled={!data?.more || !data.next_cursor}
        onClick={() => { if (data?.next_cursor) next(data.next_cursor); }}>Berikutnya</button>
    </nav>
    {selected && <VisitDetail client={client} workspace={workspace} id={selected}
      onClose={() => { select(null); requestAnimationFrame(() => trigger.current?.focus()); }} />}
  </section>;
}

function WorkspaceVisits({ client, workspace }: { client: SupabaseClient; workspace: string }) {
  const [draft, setDraft] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors[cursors.length - 1];
  const invalidRange = Boolean(draft.from && draft.to && draft.from > draft.to);
  const activeFilters = Object.values(filters).some(Boolean);
  const fields = [
    { name: 'from', label: 'Tanggal keluar dari', type: 'date' },
    { name: 'to', label: 'Tanggal keluar sampai', type: 'date' },
    { name: 'unit', label: 'Nama unit', type: 'text' },
    { name: 'payer', label: 'Nama penjamin', type: 'text' },
  ] as const;

  return <>
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (invalidRange) return;
      setFilters({ ...draft, search: draft.search.trim(), unit: draft.unit.trim(), payer: draft.payer.trim() });
      setCursors([null]);
    }}>
      <label className="block text-sm font-medium">
        Cari kunjungan
        <input type="search" className={control + ' mt-1 block w-full'} maxLength={120}
          placeholder="Nama pasien, nomor RM, atau registrasi"
          value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} />
      </label>
      <details className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm font-medium">Filter kunjungan{activeFilters ? ' · aktif' : ''}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {fields.map(({ name, label, type }) => <label key={name} className="block min-w-0 text-sm">
            {label}
            <input type={type} className={control + ' mt-1 block w-full min-w-0'} maxLength={120}
              value={draft[name]} onChange={(event) => setDraft({ ...draft, [name]: event.target.value })} />
          </label>)}
        </div>
      </details>
      {invalidRange && <p role="alert" className="text-sm text-red-800">Tanggal akhir harus sama atau setelah tanggal awal.</p>}
      <div className="flex gap-2">
        <button type="submit" className={control} disabled={invalidRange}>Terapkan</button>
        {(activeFilters || Object.values(draft).some(Boolean)) && <button type="button" className={control}
          onClick={() => { setDraft(emptyFilters); setFilters(emptyFilters); setCursors([null]); }}>Reset</button>}
      </div>
    </form>
    <VisitPage key={JSON.stringify([filters, cursor])} client={client} workspace={workspace}
      filters={filters} cursor={cursor} pageNumber={cursors.length}
      previous={() => setCursors((current) => current.length > 1 ? current.slice(0, -1) : current)}
      next={(next) => setCursors((current) => current[current.length - 1] === next ? current : [...current, next])} />
  </>;
}

export default function VisitDirectory({ client }: { client: SupabaseClient }) {
  const [chosen, choose] = useState('');
  const request = useCallback((signal: AbortSignal) => client.from('hospitalops_workspaces')
    .select('id,name').order('name').order('id').returns<Workspace[]>().abortSignal(signal), [client]);
  const { data, pending, error, retry } = useQuery(request);
  if (pending) return <p role="status">Memuat workspace…</p>;
  if (error) return <LoadError message="Workspace gagal dimuat." retry={retry} />;
  const workspace = data?.find((item) => item.id === chosen) ?? data?.[0];
  if (!workspace) return <p>Akun ini belum punya akses ke workspace.</p>;
  return <section className="space-y-4 border-t border-slate-200 pt-5">
    <h2 className="text-xl font-semibold">Kunjungan</h2>
    <label className="flex flex-wrap items-center gap-2 text-sm">
      Workspace
      <select className={control} value={workspace.id} onChange={(event) => choose(event.target.value)}>
        {data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    <WorkspaceVisits key={workspace.id} client={client} workspace={workspace.id} />
  </section>;
}
