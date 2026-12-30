import ReferenceTable from './components/ReferenceTable';
import { useReferenceEditor } from './components/useReferenceEditor';
import LoadingRows from './components/LoadingRows';
import { Button } from './components/affectui/button-clean';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PicAccountSelect } from './PicAccounts';

export type Affiliate = { id: string; affiliate_name: string; pic_name?: string | null; pic_user_id?: string | null; pic_profile_id?: string | null };
type Scope = { client: SupabaseClient; workspace: string };
const pageSize = 20;

function useAffiliateSearch({ client, workspace }: Scope, query: string, page: number, refresh: number, enabled: boolean) {
  const [response, setResponse] = useState<{
    query: string; page: number; refresh: number; rows: Affiliate[]; error: boolean;
  }>();
  const term = query.trim().replace(/\s+/g, ' ').toLowerCase();
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          let request = client.from('hospitalops_ucc_affiliates')
            .select('id,affiliate_name,pic_name,pic_user_id,pic_profile_id').eq('workspace_id', workspace);
          if (term) request = request.ilike('name_key', '%' + term.replace(/[\\%_]/g, '\\$&') + '%');
          const { data, error } = await request.order('name_key')
            .range(page * pageSize, (page + 1) * pageSize).returns<Affiliate[]>().abortSignal(abort.signal);
          if (!abort.signal.aborted) setResponse({ query: term, page, refresh, rows: data ?? [], error: Boolean(error) });
        } catch {
          if (!abort.signal.aborted) setResponse({ query: term, page, refresh, rows: [], error: true });
        }
      })();
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [client, workspace, term, page, refresh, enabled]);
  const current = enabled && response?.query === term && response.page === page && response.refresh === refresh;
  return { pending: enabled && !current, error: current && response.error, rows: current ? response.rows : [] };
}

export function AffiliatePicker({ client, workspace, selected, onSelect, disabled, options, requestVisit }: Scope & {
  selected: Affiliate | null; onSelect: (item: Affiliate | null) => void; disabled: boolean; options?: Affiliate[]; requestVisit?: string;
}) {
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const searching = !selected && Boolean(query.trim());
  const remote = useAffiliateSearch({ client, workspace }, query, 0, refresh, searching && !options);
  const result = options ? { pending: false, error: false, rows: searching
    ? options.filter((item) => item.affiliate_name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, pageSize + 1)
    : [] } : remote;

  const [submitting, setSubmitting] = useState(false);
  const [requestStatus, setRequestStatus] = useState('');
  const [pendingName, setPendingName] = useState<string | null | undefined>();
  const [requestRetry, setRequestRetry] = useState(0);
  const [requestError, setRequestError] = useState(false);
  useEffect(() => {
    if (!requestVisit) return;
    const abort = new AbortController();
    setPendingName(undefined);
    setRequestError(false);
    void (async () => {
      try {
        const { data, error } = await client.rpc('hospitalops_submit_visit_ucc', {
          w: workspace, visit_id: requestVisit, new_name: null,
        }).returns<{ pending_name: string | null }>().abortSignal(abort.signal);
        if (error || !data) throw error;
        if (!abort.signal.aborted) setPendingName(data.pending_name);
      } catch {
        if (!abort.signal.aborted) setRequestError(true);
      }
    })();
    return () => abort.abort();
  }, [client, workspace, requestVisit, requestRetry]);
  async function submitName() {
    if (!requestVisit || !query.trim() || submitting || pendingName !== null) return;
    setSubmitting(true); setRequestStatus('');
    try {
      const response = await client.rpc('hospitalops_submit_visit_ucc', {
        w: workspace, visit_id: requestVisit, new_name: query.trim(),
      });
      if (!response.error) setPendingName(query.trim());
      if (response.error?.code === 'PT409') setRequestRetry((value) => value + 1);
      setRequestStatus(response.error
        ? response.error.code === 'PT409' ? '' : response.error.code === '23505' ? 'Nama ini sudah terdaftar atau sedang diajukan.' : 'Pengajuan gagal dikirim.'
        : '');
    } catch { setRequestStatus('Pengajuan gagal dikirim. Coba lagi.'); }
    finally { setSubmitting(false); }
  }

  const pendingNotice = pendingName && <p className="text-sm" role="status">
    Nama Teman UCC <strong>{pendingName}</strong> sudah diajukan dan menunggu approval Manager.
  </p>;

  if (selected) return <div className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm border-line">
    <span>Teman UCC: <strong>{selected.affiliate_name}</strong></span>
    <Button type="button" variant="secondary" disabled={disabled} onClick={() => { setQuery(''); onSelect(null); }}>Ganti affiliator</Button>
    {pendingNotice}
  </div>;

  return <div className="space-y-2">
    <label className="rt-label">Cari nama Teman UCC
      <input type="search" className="rt-input mt-1 block w-full" value={query}
        placeholder="Ketik nama affiliator" maxLength={200} disabled={disabled || submitting}
        onChange={(event) => { setQuery(event.target.value); setRequestStatus(''); }} />
    </label>
    {pendingNotice}
    {requestError && <p role="alert" className="rt-notice" data-tone="danger">Status pengajuan gagal dimuat.{' '}
      <Button type="button" variant="secondary" onClick={() => setRequestRetry((value) => value + 1)}>Coba lagi</Button>
    </p>}
    {result.pending && <p role="status" className="text-sm">Mencari Teman UCC…</p>}
    {result.error && <div role="alert" className="text-sm">
      <p>Pencarian gagal.</p>
      <Button type="button" variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Coba lagi</Button>
    </div>}
    {searching && !result.pending && !result.error && result.rows.length === 0 && <div className="space-y-2 text-sm">
      <p>Nama tidak ditemukan.</p>
      {requestVisit && pendingName === null && <Button type="button" variant="secondary" disabled={disabled || submitting}
        onClick={submitName}>{submitting ? 'Mengajukan…' : 'Ajukan Teman UCC'}</Button>}
    </div>}
    {requestStatus && <p className="text-sm" role="status">{requestStatus}</p>}
    {result.rows.length > 0 && <ul aria-label="Hasil pencarian Teman UCC" className="max-h-48 divide-y overflow-y-auto rounded border border-line divide-line">
      {result.rows.slice(0, pageSize).map((item) => <li key={item.id}>
        <button type="button" className="min-h-10 w-full break-words px-3 py-2 text-left text-sm hover:bg-subtle"
          disabled={disabled} onClick={() => onSelect(item)}>{item.affiliate_name}</button>
      </li>)}
    </ul>}
    {result.rows.length > pageSize && <p className="text-xs text-muted">Ketik nama lebih lengkap untuk mempersempit hasil.</p>}
  </div>;
}

export default function TemanUcc({ client, workspace }: Scope) {
  const [name, setName] = useState('');
  const [pic, setPic] = useState('');
  const [picChanged, setPicChanged] = useState(false);
  const editor = useReferenceEditor();
  const [editing, setEditing] = useState<Affiliate | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const result = useAffiliateSearch({ client, workspace }, search, page, refresh, true);


  function reset() {
    setEditing(null); setName(''); setPic(''); setPicChanged(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true); setStatus(''); setError('');
    try {
      const response = await client.rpc('hospitalops_save_ucc_pic_account', {
        w: workspace, affiliate: editing?.id ?? null,
        affiliate_name: name.trim(), change_pic: picChanged && pic !== 'legacy', pic_account: pic && pic !== 'legacy' ? pic : null,
      });
      if (response.error || !response.data) {
        setError(response.error?.code === '23505' ? 'Nama Teman UCC sudah terdaftar.' : 'Teman UCC gagal disimpan.');
        return;
      }
      setStatus(editing ? 'Perubahan Teman UCC disimpan.' : 'Teman UCC terdaftar.');
      reset(); editor.close(true); setSearch(''); setPage(0); setRefresh((value) => value + 1);
    } catch {
      setError('Teman UCC gagal disimpan. Coba lagi.');
    } finally { setBusy(false); }
  }

  return <section className="space-y-4" aria-label="Teman UCC">
    <label className="rt-label">Cari Teman UCC
      <input type="search" className="rt-input mt-1 block w-full" value={search} maxLength={200}
        onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
    </label>
    <Button ref={editor.addButtonRef} type="button" onClick={() => { reset(); setStatus(''); setError(''); editor.show(); }}>Tambah Teman UCC</Button>
    {status && <p role="status" className="rt-notice" data-tone="success">{status}</p>}
    {editor.open && <form ref={editor.formRef} className="space-y-2 rounded-lg border border-line p-3" onSubmit={save}>
      <label className="rt-label">Nama affiliator Ummi Care Club
        <input ref={nameInput} className="rt-input mt-1 block w-full" value={name} maxLength={200}
          required disabled={busy} onChange={(event) => setName(event.target.value)} />
      </label>
      <PicAccountSelect client={client} workspace={workspace} label="Nama PIC" includeProfiles
        value={pic} legacyName={editing?.pic_user_id ? null : editing?.pic_name} disabled={busy}
        emptyLabel="Belum ditetapkan" onChange={(value) => { setPic(value); setPicChanged(true); }} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" type="submit" loading={busy} disabled={busy || !name.trim()}>
          {busy ? 'Menyimpan…' : editing ? 'Simpan perubahan' : 'Daftarkan Teman UCC'}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { reset(); setError(''); editor.close(); }}>Batal</Button>
      </div>
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    </form>}

    {result.pending && <LoadingRows label="Memuat Teman UCC…" />}
    {result.error && <div role="alert"><p>Daftar gagal dimuat.</p>
      <Button variant="secondary" type="button" onClick={() => setRefresh((value) => value + 1)}>Coba lagi</Button></div>}
    {!result.pending && !result.error && result.rows.length === 0 && <p>Belum ada nama yang cocok.</p>}
    {result.rows.length > 0 && <ReferenceTable columns={['PIC']} rows={result.rows.slice(0, pageSize).map(item => ({
      id: item.id, name: item.affiliate_name, values: [item.pic_name ?? 'Belum ditetapkan'],
      action: <Button type="button" variant="secondary" disabled={busy} aria-label={'Ubah ' + item.affiliate_name}
        onClick={() => { setEditing(item); editor.show(); setName(item.affiliate_name); setPic(item.pic_profile_id ?? item.pic_user_id ?? (item.pic_name ? 'legacy' : '')); setPicChanged(false); setStatus(''); setError(''); }}>Ubah</Button>,
    }))} />}
    {(page > 0 || result.rows.length > pageSize) && <nav className="rt-pager" aria-label="Halaman Teman UCC">
      <Button variant="secondary" type="button" disabled={result.pending || page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
      <span className="text-sm">Halaman {page + 1}</span>
      <Button variant="secondary" type="button" disabled={result.pending || result.rows.length <= pageSize} onClick={() => setPage(page + 1)}>Berikutnya</Button>
    </nav>}
  </section>;
}
