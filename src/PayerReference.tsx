import ReferenceTable from './components/ReferenceTable';
import { useReferenceEditor } from './components/useReferenceEditor';
import LoadingRows from './components/LoadingRows';
import { Button } from './components/affectui/button-clean';
import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PicAccountSelect } from './PicAccounts';
import PayerBulk from './PayerBulk';

type PicReference = { name_key: string; pic_name: string | null; pic_user_id: string | null; pic_profile_id: string | null };
const typeKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

type Reference = { payer_key: string; payer_name: string; payer_type: string | number | null };
const pageSize = 25;
const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
const settings = {
  payer: { table: 'hospitalops_payer_references', key: 'payer_key', name: 'payer_name', value: 'payer_type',
    label: 'penjamin', classification: 'Tipe Penjamin' },
  sample: { table: 'hospitalops_referral_sample_references', key: 'name_key', name: 'sample_name', value: 'unit_price',
    label: 'sample rujukan', classification: 'Tarif rujukan (Rp)' },
  procedure: { table: 'hospitalops_procedure_references', key: 'name_key', name: 'procedure_name', value: 'care_category',
    label: 'tindakan', classification: 'Kategori Perawatan' },
} as const;

export default function PayerReference({ client, workspace, kind = 'payer' }: {
  client: SupabaseClient; workspace: string; kind?: keyof typeof settings;
}) {
  const config = settings[kind];
  const [rows, setRows] = useState<Reference[]>([]);
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const editor = useReferenceEditor();
  const [editing, setEditing] = useState<Reference | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState('');
  const [picDraft, setPicDraft] = useState<string | null>(null);
  const [picByType, setPicByType] = useState<Map<string, PicReference> | null>(null);
  const [picError, setPicError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setListError(false);
    setRows([]);
    const needle = search.trim().replace(/\s+/g, ' ').toLowerCase().replace(/[\\%_]/g, '\\$&');
    let query = client.from(config.table)
      .select(`payer_key:${config.key},payer_name:${config.name},payer_type:${config.value}`).eq('workspace_id', workspace);
    if (needle) query = query.ilike(config.key, '%' + needle + '%');
    void (async () => {
      try {
        const { data, error } = await query.order(config.key)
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
  }, [client, workspace, search, page, refresh, config]);

  useEffect(() => {
    if (kind !== 'payer') return;
    const abort = new AbortController();
    setPicByType(null);
    setPicError(false);
    void (async () => {
      try {
        const map = new Map<string, PicReference>();
        for (let start = 0; !abort.signal.aborted; start += 500) {
          const { data, error } = await client.from('hospitalops_payer_type_pic_references')
            .select('name_key,pic_name,pic_user_id,pic_profile_id').eq('workspace_id', workspace).order('name_key')
            .range(start, start + 499).returns<PicReference[]>().abortSignal(abort.signal);
          if (error || !data) throw error ?? new Error('Missing PIC references');
          for (const entry of data) map.set(entry.name_key, entry);
          if (data.length < 500) break;
        }
        if (!abort.signal.aborted) setPicByType(map);
      } catch {
        if (!abort.signal.aborted) setPicError(true);
      }
    })();
    return () => abort.abort();
  }, [client, workspace, kind, refresh]);

  function reset() {
    setEditing(null);
    setName('');
    setType('');
    setPicDraft(null);
    setSaveError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payerName = name.trim();
    const payerType = type.trim();
    if (saving || !payerName || !payerType) return;
    if (kind === 'sample' && (!/^\d{1,10}(?:[.,]\d{1,2})?$/.test(payerType))) {
      setSaveError('Masukkan tarif rupiah tanpa pemisah ribuan, misalnya 150000.');
      return;
    }
    const mappedValue = kind === 'sample' ? payerType.replace(',', '.') : payerType || null;
    setSaving(true);
    setMessage('');
    setSaveError('');
    try {
      const table = client.from(config.table);
      const { data, error } = kind === 'payer'
        ? await client.rpc('hospitalops_save_payer_pic_account', {
          w: workspace, payer_key: editing?.payer_key ?? null,
          payer_name: payerName, payer_type: payerType,
          change_pic: picDraft !== null && picDraft !== 'legacy', pic_account: picDraft && picDraft !== 'legacy' ? picDraft : null,
        })
        : await (editing
          ? table.update({ [config.value]: mappedValue }).eq('workspace_id', workspace).eq(config.key, editing.payer_key)
          : table.insert({ workspace_id: workspace, [config.name]: payerName, [config.value]: mappedValue })
        ).select(config.key).single();
      if (error || !data) {
        setSaveError(error?.code === '23505' ? 'Nama sudah terdaftar. Cari referensinya untuk mengubah nilai.' : 'Referensi gagal disimpan.');
        return;
      }
      reset(); editor.close(true);
      setMessage('Referensi disimpan.');
      setRefresh((value) => value + 1);
    } catch {
      setSaveError('Referensi gagal disimpan. Coba lagi.');
    } finally {
      setSaving(false);
    }
  }

  const [importOpen, setImportOpen] = useState(false);

  return <section className="space-y-5" aria-label="Setup Referensi">
    <div className="rt-toolbar justify-between">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); setSearch(draft); setPage(0); }}>
        <label className="text-sm">Cari referensi {config.label}
          <input type="search" className="rt-input mt-1 block max-w-full" value={draft} maxLength={250}
            onChange={(event) => setDraft(event.target.value)} />
        </label>
        <Button variant="secondary" type="submit">Cari</Button>
      </form>
      <div className="rt-actions">
        {kind === 'payer' && <Button variant="secondary" type="button" aria-expanded={importOpen} aria-controls="payer-import-panel"
          onClick={() => setImportOpen(open => !open)}>Impor Excel</Button>}
        <Button ref={editor.addButtonRef} type="button" onClick={() => { reset(); setMessage(''); editor.show(); }}>Tambah {config.label}</Button>
      </div>
    </div>
    {kind === 'payer' && <div id="payer-import-panel" hidden={!importOpen}>
      <PayerBulk client={client} workspace={workspace} onSaved={() => setRefresh(value => value + 1)} />
    </div>}
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {editor.open && <form ref={editor.formRef} className="space-y-3 rounded-lg border border-line p-3" onSubmit={save}>
      <h3 className="font-semibold">{editing ? 'Ubah ' + config.classification : 'Tambah referensi ' + config.label}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">Nama {config.label}
          <input className="rt-input mt-1 block w-full" value={name} maxLength={250}
            disabled={saving || Boolean(editing)} required onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="text-sm">{config.classification}
          <input className="rt-input mt-1 block w-full" value={type} inputMode={kind === 'sample' ? 'decimal' : undefined} maxLength={120}
            disabled={saving} required onChange={(event) => {
              if (typeKey(type) !== typeKey(event.target.value)) setPicDraft(null);
              setType(event.target.value);
            }} />
        </label>
        {kind === 'payer' && <div>
          <PicAccountSelect client={client} workspace={workspace} label="PIC Utama" includeProfiles
            value={picDraft ?? picByType?.get(typeKey(type))?.pic_profile_id ?? picByType?.get(typeKey(type))?.pic_user_id ?? (picByType?.get(typeKey(type))?.pic_name ? 'legacy' : '')}
            legacyName={picByType?.get(typeKey(type))?.pic_user_id ? null : picByType?.get(typeKey(type))?.pic_name}
            disabled={saving || !type.trim() || !picByType} emptyLabel="Belum ditetapkan" onChange={setPicDraft} />
          <p className="mt-1 text-xs text-muted">Berlaku untuk semua penjamin dengan tipe ini.</p>
        </div>}
      </div>
      {kind === 'payer' && picError && <div role="alert" className="text-sm">
        <p>PIC Utama gagal dimuat.</p>
        <Button variant="ghost" type="button" onClick={() => setRefresh((value) => value + 1)}>Muat ulang PIC</Button>
      </div>}
      <div className="flex gap-2">
        <Button variant="primary" loading={saving} type="submit" disabled={saving || !name.trim() || !type.trim()}>
          {saving ? 'Menyimpan…' : 'Simpan referensi'}
        </Button>
        {<Button variant="ghost" type="button" disabled={saving} onClick={() => { reset(); editor.close(); }}>Batal</Button>}
      </div>

      {saveError && <p role="alert" className="rt-notice" data-tone="danger">{saveError}</p>}
    </form>}

    {loading && <LoadingRows label="Memuat referensi…" />}
    {listError && <div role="alert"><p>Referensi gagal dimuat.</p>
      <Button variant="secondary" type="button" onClick={() => setRefresh((value) => value + 1)}>Coba lagi</Button></div>}
    {!loading && !listError && rows.length === 0 && <p>Tidak ada referensi {config.label}.</p>}
    {rows.length > 0 && <ReferenceTable columns={[config.classification, ...(kind === 'payer' ? ['PIC Utama'] : [])]}
      rows={rows.slice(0, pageSize).map(item => ({
        id: item.payer_key, name: item.payer_name,
        values: [kind === 'sample' ? rupiah.format(Number(item.payer_type)) : item.payer_type ?? 'Belum ditetapkan',
          ...(kind === 'payer' ? [picByType?.get(typeKey(String(item.payer_type ?? '')))?.pic_name ?? 'Belum ditetapkan'] : [])],
        action: <Button variant="secondary" type="button" disabled={saving} aria-label={'Ubah ' + item.payer_name}
          onClick={() => { setEditing(item); editor.show(); setName(item.payer_name); setType(String(item.payer_type ?? '')); setPicDraft(null); setMessage(''); setSaveError(''); }}>Ubah</Button>,
      }))} />}
    {(page > 0 || rows.length > pageSize) && <nav className="rt-pager" aria-label="Halaman referensi">
      <Button variant="secondary" type="button" disabled={loading || page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
      <span className="text-sm">Halaman {page + 1}</span>
      <Button variant="secondary" type="button" disabled={loading || rows.length <= pageSize} onClick={() => setPage(page + 1)}>Berikutnya</Button>
    </nav>}
  </section>;
}
