import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Reference = { payer_key: string; payer_name: string; payer_type: string };
const control = 'rounded-lg border border-slate-400 bg-white px-3 py-2 text-sm disabled:opacity-50';
const pageSize = 25;

export default function PayerReference({ client, workspace }: { client: SupabaseClient; workspace: string }) {
  const [rows, setRows] = useState<Reference[]>([]);
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [editing, setEditing] = useState<Reference | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setListError(false);
    setRows([]);
    const needle = search.trim().replace(/\s+/g, ' ').toLowerCase().replace(/[\\%_]/g, '\\$&');
    let query = client.from('hospitalops_payer_references')
      .select('payer_key,payer_name,payer_type').eq('workspace_id', workspace);
    if (needle) query = query.ilike('payer_key', '%' + needle + '%');
    void (async () => {
      try {
        const { data, error } = await query.order('payer_key')
          .range(page * pageSize, (page + 1) * pageSize)
          .returns<Reference[]>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        setRows(data ?? []);
        setListError(Boolean(error));
      } catch {
        if (!abort.signal.aborted) setListError(true);
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => abort.abort();
  }, [client, workspace, search, page, refresh]);

  function reset() {
    setEditing(null);
    setName('');
    setType('');
    setSaveError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payerName = name.trim();
    const payerType = type.trim();
    if (saving || !payerName || !payerType) return;
    setSaving(true);
    setMessage('');
    setSaveError('');
    try {
      const table = client.from('hospitalops_payer_references');
      const request = editing
        ? table.update({ payer_type: payerType }).eq('workspace_id', workspace).eq('payer_key', editing.payer_key)
        : table.insert({ workspace_id: workspace, payer_name: payerName, payer_type: payerType });
      const { data, error } = await request.select('payer_key').single();
      if (error || !data) {
        setSaveError(error?.code === '23505' ? 'Penjamin sudah ada. Cari penjamin itu untuk mengubah tipenya.' : 'Referensi gagal disimpan.');
        return;
      }
      reset();
      setMessage('Referensi disimpan.');
      setRefresh((value) => value + 1);
    } catch {
      setSaveError('Referensi gagal disimpan. Coba lagi.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="space-y-5" aria-label="Setup Referensi">
    <form className="space-y-3 rounded-lg border border-slate-200 p-3" onSubmit={save}>
      <h3 className="font-semibold">{editing ? 'Ubah tipe penjamin' : 'Tambah referensi penjamin'}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">Nama penjamin
          <input className={control + ' mt-1 block w-full'} value={name} maxLength={250}
            disabled={saving || Boolean(editing)} required onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="text-sm">Tipe penjamin
          <input className={control + ' mt-1 block w-full'} value={type} maxLength={120}
            disabled={saving} required onChange={(event) => setType(event.target.value)} />
        </label>
      </div>
      <div className="flex gap-2">
        <button className={control} type="submit" disabled={saving || !name.trim() || !type.trim()}>
          {saving ? 'Menyimpan…' : 'Simpan referensi'}
        </button>
        {editing && <button className={control} type="button" disabled={saving} onClick={reset}>Batal</button>}
      </div>
      {message && <p role="status">{message}</p>}
      {saveError && <p role="alert" className="text-red-800">{saveError}</p>}
    </form>
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); setSearch(draft); setPage(0); }}>
      <label className="text-sm">Cari referensi penjamin
        <input type="search" className={control + ' mt-1 block'} value={draft} maxLength={250}
          onChange={(event) => setDraft(event.target.value)} />
      </label>
      <button className={control}>Cari</button>
    </form>
    {loading && <p role="status">Memuat referensi…</p>}
    {listError && <div role="alert"><p>Referensi gagal dimuat.</p>
      <button className={control} onClick={() => setRefresh((value) => value + 1)}>Coba lagi</button></div>}
    {!loading && !listError && rows.length === 0 && <p>Tidak ada referensi penjamin.</p>}
    {rows.length > 0 && <ul className="divide-y rounded-lg border border-slate-200">
      {rows.slice(0, pageSize).map((item) => <li key={item.payer_key} className="flex items-center justify-between gap-3 p-3">
        <div className="min-w-0 break-words"><p className="font-medium">{item.payer_name}</p>
          <p className="text-sm text-slate-600">{item.payer_type}</p></div>
        <button className={control} disabled={saving} aria-label={'Ubah ' + item.payer_name}
          onClick={() => { setEditing(item); setName(item.payer_name); setType(item.payer_type); setMessage(''); setSaveError(''); }}>Ubah</button>
      </li>)}
    </ul>}
    {(page > 0 || rows.length > pageSize) && <nav className="flex items-center gap-2" aria-label="Halaman referensi">
      <button className={control} disabled={loading || page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</button>
      <span className="text-sm">Halaman {page + 1}</span>
      <button className={control} disabled={loading || rows.length <= pageSize} onClick={() => setPage(page + 1)}>Berikutnya</button>
    </nav>}
  </section>;
}
