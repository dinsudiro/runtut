import ReferenceTable from './components/ReferenceTable';
import { useReferenceEditor } from './components/useReferenceEditor';
import { Button } from './components/affectui/button-clean';
import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Kind = 'campaign' | 'event';
export type Touchpoint = { id: string; kind: Kind; name: string; code: string };
type Reference = Touchpoint & { spend: number; pic_user_id: string | null; pic_profile_id?: string | null };
type Catalog = { items: Reference[]; staff: { id: string; name: string }[]; profiles?: { id: string; name: string; user_id: string | null }[] };
type Scope = { client: SupabaseClient; workspace: string };
const labels = { campaign: 'Leads Campaign', event: 'Event' };
const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
export const touchpointLabel = (item: Touchpoint) => `${labels[item.kind]} · ${item.name}`;

function useCatalog({ client, workspace }: Scope) {
  const [data, setData] = useState<Catalog | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setData(null);
    setError(false);
    void (async () => {
      try {
        const result = await client.rpc('hospitalops_touchpoint_references', { w: workspace, action: 'list' })
          .returns<Catalog>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error || !result.data) setError(true);
        else setData(result.data);
      } catch { if (!abort.signal.aborted) setError(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, attempt]);
  return { data, error, reload: () => setAttempt((value) => value + 1) };
}

export function TouchpointPicker({ client, workspace, selected, disabled }: Scope & {
  selected?: Touchpoint | null; disabled: boolean;
}) {
  const { data, error, reload } = useCatalog({ client, workspace });
  const [value, setValue] = useState<Touchpoint | null>(selected ?? null);
  const [changing, setChanging] = useState(false);
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = term ? data?.items.filter((item) =>
    item.name.toLowerCase().includes(term) || item.code.toLowerCase().includes(term),
  ).slice(0, 9) : undefined;
  const searching = !value || changing;

  return <div className="space-y-2">
    <input type="hidden" name="touchpoint" value={value?.id ?? ''} />
    {searching ? <label className="rt-label">Touch Point Pertama
      <input type="search" className="rt-input mt-1 block w-full" placeholder="Ketik nama atau kode Campaign / Event"
        value={query} disabled={disabled} onChange={(event) => setQuery(event.target.value)} />
    </label> : <p className="text-sm">Touch Point Pertama</p>}
    {value && <div className="space-y-2 rounded border p-2 text-sm border-line">
      <p className="break-words font-medium">{touchpointLabel(value)}</p>
      <p className="break-words text-muted">{value.code}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={disabled} onClick={() => {
          setQuery(''); setChanging(!changing);
        }}>{changing ? 'Batal ganti' : 'Ganti'}</Button>
        <Button type="button" variant="secondary" disabled={disabled} onClick={() => {
          setValue(null); setQuery(''); setChanging(false);
        }}>Hapus pilihan</Button>
      </div>
    </div>}
    {searching && error && <Button type="button" variant="ghost" onClick={reload}>Muat ulang Campaign &amp; Event</Button>}
    {searching && term && !data && !error && <p role="status" className="text-sm">Memuat referensi…</p>}
    {searching && matches?.length === 0 && <p role="status" className="text-sm">Campaign atau Event tidak ditemukan.</p>}
    {searching && matches && matches.length > 0 && <ul aria-label="Hasil pencarian Touch Point Pertama"
      className="max-h-48 divide-y overflow-y-auto rounded border border-line divide-line">
      {matches.slice(0, 8).map((item) => <li key={item.id}>
        <button type="button" className="min-h-10 w-full break-words px-3 py-2 text-left text-sm hover:bg-subtle"
          disabled={disabled} onClick={() => { setValue(item); setQuery(''); setChanging(false); }}>
          <span className="block font-medium">{touchpointLabel(item)}</span>
          <span className="block text-muted">{item.code}</span>
        </button>
      </li>)}
    </ul>}
    {searching && matches && matches.length > 8 && <p className="text-xs text-muted">Ketik lebih lengkap untuk mempersempit hasil.</p>}
  </div>;
}

export default function TouchpointSetup({ client, workspace }: Scope) {
  const { data, error, reload } = useCatalog({ client, workspace });
  const editor = useReferenceEditor();
  const [editing, setEditing] = useState<Reference | null>(null);
  const [kind, setKind] = useState<Kind>('campaign');
  const [name, setName] = useState('');
  const [spend, setSpend] = useState('');
  const [pic, setPic] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  function select(item: Reference | null) {
    setEditing(item); setKind(item?.kind ?? 'campaign'); setName(item?.name ?? '');
    setSpend(item ? String(item.spend) : ''); setPic(item?.pic_profile_id ?? item?.pic_user_id ?? '');
    setMessage(''); setSaveError('');
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim() || !spend || !pic) return;
    setBusy(true); setSaveError(''); setMessage('');
    try {
      const response = await client.rpc('hospitalops_touchpoint_references', {
        w: workspace, action: 'save', ref: editing?.id ?? null,
        ref_kind: kind, ref_name: name.trim(), ref_spend: spend, pic,
      });
      if (response.error) {
        setSaveError(response.error.code === '23505' ? 'Nama sudah dipakai pada jenis yang sama.' : 'Referensi gagal disimpan.');
        return;
      }
      select(null); editor.close(true); setMessage('Referensi disimpan.'); reload();
    } catch { setSaveError('Referensi gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4" aria-label="Campaign & Event">
    <Button ref={editor.addButtonRef} type="button" onClick={() => { select(null); editor.show(); }}>Tambah Campaign atau Event</Button>
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {editor.open && <form ref={editor.formRef} className="space-y-3" onSubmit={save}>
      <label className="rt-label">Jenis
        <select className="rt-input mt-1 block w-full" value={kind} disabled={busy || !!editing}
          onChange={(event) => setKind(event.target.value as Kind)}>
          <option value="campaign">Campaign</option><option value="event">Event</option>
        </select>
      </label>
      <label className="rt-label">Nama {kind === 'campaign' ? 'Campaign' : 'Event'}
        <input className="rt-input mt-1 block w-full" value={name} required maxLength={160} disabled={busy}
          onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="rt-label">Kode
        <input className="rt-input mt-1 block w-full" value={editing?.code ?? ''} readOnly
          placeholder={kind === 'campaign' ? 'CMP-… (otomatis)' : 'EVT-… (otomatis)'} />
      </label>
      <label className="rt-label">Amount Spend (Rp)
        <input className="rt-input mt-1 block w-full" type="number" min="0" max="99999999999999.99" step="0.01"
          value={spend} required disabled={busy} onChange={(event) => setSpend(event.target.value)} />
      </label>
      <label className="rt-label">PIC
        <select className="rt-input mt-1 block w-full" value={pic} required disabled={busy || !data}
          onChange={(event) => setPic(event.target.value)}>
          <option value="">Pilih akun staf</option>
          {data?.staff.map((staff) => <option key={staff.id} value={staff.id}>{staff.name}</option>)}
          {data?.profiles?.filter(profile => !profile.user_id || profile.id === pic).map(profile =>
            <option key={profile.id} value={profile.id}>{profile.name}{profile.user_id ? '' : ' · Belum terhubung'}</option>)}
        </select>
      </label>
      {data?.staff.length === 0 && !data.profiles?.length && <p className="text-sm">Belum ada akun staf bernama di workspace ini.</p>}
      <div className="flex gap-2">
        <Button variant="primary" type="submit" loading={busy} disabled={busy || !data || !pic}>{editing ? 'Simpan perubahan' : 'Tambah referensi'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { select(null); editor.close(); }}>Batal</Button>
      </div>
    </form>}

    {saveError && <p role="alert" className="rt-notice" data-tone="danger">{saveError}</p>}
    {error && <Button type="button" variant="ghost" onClick={reload}>Muat ulang referensi</Button>}
    {data && data.items.length > 0 && <ReferenceTable columns={['Kode', 'Biaya', 'PIC']} rows={data.items.map(item => ({
      id: item.id, name: touchpointLabel(item),
      values: [item.code, <span className="rt-num">{currency.format(item.spend)}</span>,
        data.profiles?.find(profile => profile.id === item.pic_profile_id)?.name ?? data.staff.find(staff => staff.id === item.pic_user_id)?.name ?? 'Akun staf tidak tersedia'],
      action: <Button type="button" variant="secondary" disabled={busy} aria-label={'Ubah ' + item.name}
        onClick={() => { select(item); editor.show(); }}>Ubah</Button>,
    }))} />}
  </section>;
}
