import ReferenceTable from './components/ReferenceTable';
import { useReferenceEditor } from './components/useReferenceEditor';
import ListTools, { useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import { Button } from './components/affectui/button-clean';
import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import './work.css';
import { PicAccountSelect } from './PicAccounts';
import PayerBulk from './PayerBulk';

type PicScope = 'payer' | 'type' | 'follow';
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
  const [typeFilter, setTypeFilter] = useState('');
  const [picFilter, setPicFilter] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const editor = useReferenceEditor();
  const [editing, setEditing] = useState<Reference | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState('');
  const [picDraft, setPicDraft] = useState<string | null>(null);
  const [picByType, setPicByType] = useState<Map<string, PicReference> | null>(null);
  const [ownPics, setOwnPics] = useState<Map<string, PicReference>>(new Map());
  const [picScope, setPicScope] = useState<PicScope>('type');
  const [picError, setPicError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setListError(false);
    setRows([]);
    const needle = kind === 'payer' ? '' : search.trim().replace(/\s+/g, ' ').toLowerCase().replace(/[\\%_]/g, '\\$&');
    let query = client.from(config.table)
      .select(`payer_key:${config.key},payer_name:${config.name},payer_type:${config.value}`).eq('workspace_id', workspace);
    if (needle) query = query.ilike(config.key, '%' + needle + '%');
    // Penjamin diambil semua supaya filter dan urutannya berlaku untuk seluruh daftar.
    const all = kind === 'payer';
    void (async () => {
      try {
        const found: Reference[] = [];
        for (let start = all ? 0 : page * pageSize; !abort.signal.aborted; start += 500) {
          const { data, error } = await query.order(config.key)
            .range(start, all ? start + 499 : start + pageSize)
            .returns<Reference[]>().abortSignal(abort.signal);
          if (abort.signal.aborted) return;
          if (error || !data) { setListError(true); return; }
          found.push(...data);
          if (!all || data.length < 500) break;
        }
        setRows(found);
      } catch {
        if (!abort.signal.aborted) setListError(true);
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => abort.abort();
  }, [client, workspace, search, kind === 'payer' ? 0 : page, refresh, config, kind]);

  useEffect(() => {
    if (kind !== 'payer') return;
    const abort = new AbortController();
    setPicByType(null);
    setPicError(false);
    void (async () => {
      try {
        const load = async (table: string, key: string) => {
          const map = new Map<string, PicReference>();
          for (let start = 0; !abort.signal.aborted; start += 500) {
            const { data, error } = await client.from(table)
              .select(`name_key:${key},pic_name,pic_user_id,pic_profile_id`).eq('workspace_id', workspace).order(key)
              .range(start, start + 499).returns<PicReference[]>().abortSignal(abort.signal);
            if (error || !data) throw error ?? new Error('Missing PIC references');
            for (const entry of data) map.set(entry.name_key, entry);
            if (data.length < 500) break;
          }
          return map;
        };
        const [types, own] = await Promise.all([load('hospitalops_payer_type_pic_references', 'name_key'), load('runtut_payer_pics', 'payer_key')]);
        if (!abort.signal.aborted) { setOwnPics(own); setPicByType(types); }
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
    setPicScope('type');
    setSaveError('');
  }

  const typePic = picByType?.get(typeKey(type));
  const ownPic = editing ? ownPics.get(editing.payer_key) : undefined;
  const currentPic = ownPic ?? typePic;
  const picValue = picDraft ?? currentPic?.pic_profile_id ?? currentPic?.pic_user_id ?? (currentPic?.pic_name ? 'legacy' : '');
  // Tanpa perubahan PIC atau cakupannya, menyimpan hanya mengubah nama dan tipe.
  const picChanged = picValue !== 'legacy' && (picDraft !== null || Boolean(ownPic) && picScope !== 'payer');
  const scopes: [PicScope, string][] = [['payer', 'Hanya penjamin ini'], ['type', `Semua penjamin tipe ${type.trim()}`],
    ...(ownPic ? [['follow', `Ikut PIC tipe lagi (${typePic?.pic_name ?? 'belum ditetapkan'})`] as [PicScope, string]] : [])];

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
        ? await client.rpc('runtut_save_payer_pic', {
          w: workspace, payer_key: editing?.payer_key ?? null,
          payer_name: payerName, payer_type: payerType,
          scope: picChanged ? picScope : null, pic_account: picScope !== 'follow' && picValue && picValue !== 'legacy' ? picValue : null,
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

  function picOf(item: Reference) {
    const own = ownPics.get(item.payer_key);
    return (own ?? picByType?.get(typeKey(String(item.payer_type ?? ''))))?.pic_name ?? null;
  }
  function picName(item: Reference) {
    const own = ownPics.get(item.payer_key);
    return own ? `${own.pic_name ?? 'Belum ditetapkan'} (khusus)` : picByType?.get(typeKey(String(item.payer_type ?? '')))?.pic_name ?? 'Belum ditetapkan';
  }

  const [importOpen, setImportOpen] = useState(false);
  const payers = kind === 'payer';
  const term = draft.trim().toLowerCase();
  const sorting = useSort<Reference>([{ id: 'name', label: 'Nama', value: item => item.payer_name }, { id: '0', label: config.classification, value: item => item.payer_type },
    { id: '1', label: 'PIC Utama', value: item => picOf(item) }], 'Nama A ke Z');
  const types = [...new Set(rows.map(item => String(item.payer_type ?? '')))].filter(Boolean).sort();
  const pics = [...new Set(rows.map(item => picOf(item) ?? ''))].sort();
  const matches = payers ? sorting.sort(rows.filter(item => (!term || item.payer_name.toLowerCase().includes(term)) && (!typeFilter || item.payer_type === typeFilter) && (!picFilter || (picOf(item) ?? 'none') === picFilter))) : rows;
  const visible = payers ? matches.slice(page * pageSize, (page + 1) * pageSize) : rows.slice(0, pageSize);
  const more = payers ? matches.length > (page + 1) * pageSize : rows.length > pageSize;

  return <section className="space-y-5" aria-label="Setup Referensi">
    <div className="rt-toolbar justify-between">
      {!payers && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); setSearch(draft); setPage(0); }}>
        <label className="text-sm">Cari referensi {config.label}
          <input type="search" className="rt-input mt-1 block max-w-full" value={draft} maxLength={250}
            onChange={(event) => setDraft(event.target.value)} />
        </label>
        <Button variant="secondary" type="submit">Cari</Button>
      </form>}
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
            value={picValue}
            legacyName={currentPic?.pic_user_id || currentPic?.pic_profile_id ? null : currentPic?.pic_name}
            disabled={saving || !type.trim() || !picByType || picScope === 'follow'} emptyLabel="Belum ditetapkan" onChange={setPicDraft} />
          {picDraft !== null || ownPic ? <fieldset className="mt-2" disabled={saving}><legend className="text-sm font-semibold">PIC berlaku untuk</legend>
            {scopes.map(([id, label]) => <label key={id} className="work-check"><input type="radio" name="pic-scope" checked={picScope === id}
              onChange={() => { setPicScope(id); if (id === 'follow') setPicDraft(null); }} />{label}</label>)}
            {picScope === 'type' && <p className="text-xs text-muted">Penjamin lain yang punya PIC khusus tidak ikut berubah.</p>}
          </fieldset> : <p className="mt-1 text-xs text-muted">Ikut PIC tipe penjamin. Ganti PIC untuk memilih berlaku ke mana.</p>}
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

    {payers && rows.length > 0 && <ListTools search={{ label: 'Cari penjamin', placeholder: 'Nama penjamin', value: draft, onChange: value => { setPage(0); setDraft(value); } }} active={Number(Boolean(typeFilter)) + Number(Boolean(picFilter))} sorting={{ ...sorting, choose: id => { setPage(0); sorting.choose(id); } }}>
      <label className="rt-label">Tipe<select className="rt-input" value={typeFilter} onChange={event => { setPage(0); setTypeFilter(event.target.value); }}>
        <option value="">Semua tipe</option>{typeFilter && !types.includes(typeFilter) && <option>{typeFilter}</option>}{types.map(item => <option key={item}>{item}</option>)}</select></label>
      <label className="rt-label">PIC<select className="rt-input" value={picFilter} onChange={event => { setPage(0); setPicFilter(event.target.value); }}>
        <option value="">Semua PIC</option>{pics.map(item => <option key={item} value={item || 'none'}>{item || 'Belum ditetapkan'}</option>)}</select></label>
    </ListTools>}
    {loading && <LoadingRows label="Memuat referensi…" />}
    {listError && <div role="alert"><p>Referensi gagal dimuat.</p>
      <Button variant="secondary" type="button" onClick={() => setRefresh((value) => value + 1)}>Coba lagi</Button></div>}
    {!loading && !listError && matches.length === 0 && <p>Tidak ada referensi {config.label}.</p>}
    {visible.length > 0 && <ReferenceTable sorting={payers ? sorting : undefined} columns={[config.classification, ...(kind === 'payer' ? ['PIC Utama'] : [])]}
      rows={visible.map(item => ({
        id: item.payer_key, name: item.payer_name,
        values: [kind === 'sample' ? rupiah.format(Number(item.payer_type)) : item.payer_type ?? 'Belum ditetapkan',
          ...(kind === 'payer' ? [picName(item)] : [])],
        action: <Button variant="secondary" type="button" disabled={saving} aria-label={'Ubah ' + item.payer_name}
          onClick={() => { setEditing(item); editor.show(); setName(item.payer_name); setType(String(item.payer_type ?? '')); setPicDraft(null); setPicScope('payer'); setMessage(''); setSaveError(''); }}>Ubah</Button>,
      }))} />}
    {(page > 0 || more) && <nav className="rt-pager" aria-label="Halaman referensi">
      <Button variant="secondary" type="button" disabled={loading || page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
      <span className="text-sm">Halaman {page + 1}</span>
      <Button variant="secondary" type="button" disabled={loading || !more} onClick={() => setPage(page + 1)}>Berikutnya</Button>
    </nav>}
  </section>;
}
