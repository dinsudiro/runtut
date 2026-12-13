import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { picControl as control } from './PicAccounts';

type Kind = 'campaign' | 'event';
export type Touchpoint = { id: string; kind: Kind; name: string; code: string };
type Reference = Touchpoint & { spend: number; pic_user_id: string };
type Catalog = { items: Reference[]; staff: { id: string; name: string }[] };
type Scope = { client: SupabaseClient; workspace: string };
const kinds: Kind[] = ['campaign', 'event'];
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
  const [value, setValue] = useState(selected?.id ?? '');
  return <div className="space-y-2">
    <label className="block text-sm">Touch Point Pertama
      <select name="touchpoint" className={control + ' mt-1 block w-full'}
        disabled={disabled || !data} value={value} onChange={(event) => setValue(event.target.value)}>
        <option value="">Belum ditentukan</option>
        {selected && !data?.items.some((item) => item.id === selected.id) &&
          <option value={selected.id}>{touchpointLabel(selected)}</option>}
        {kinds.map((kind) => <optgroup key={kind} label={labels[kind]}>
          {data?.items.filter((item) => item.kind === kind).map((item) =>
            <option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}
        </optgroup>)}
      </select>
    </label>
    {error && <button type="button" className={control} onClick={reload}>Muat ulang Campaign &amp; Event</button>}
    {data?.items.length === 0 && <p className="text-sm text-slate-600">Belum ada referensi Campaign &amp; Event.</p>}
  </div>;
}

export default function TouchpointSetup({ client, workspace }: Scope) {
  const { data, error, reload } = useCatalog({ client, workspace });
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
    setSpend(item ? String(item.spend) : ''); setPic(item?.pic_user_id ?? '');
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
      select(null); setMessage('Referensi disimpan.'); reload();
    } catch { setSaveError('Referensi gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4" aria-label="Campaign & Event">
    <form className="space-y-3" onSubmit={save}>
      <label className="block text-sm">Jenis
        <select className={control + ' mt-1 block w-full'} value={kind} disabled={busy || !!editing}
          onChange={(event) => setKind(event.target.value as Kind)}>
          <option value="campaign">Campaign</option><option value="event">Event</option>
        </select>
      </label>
      <label className="block text-sm">Nama {kind === 'campaign' ? 'Campaign' : 'Event'}
        <input className={control + ' mt-1 block w-full'} value={name} required maxLength={160} disabled={busy}
          onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="block text-sm">Kode
        <input className={control + ' mt-1 block w-full'} value={editing?.code ?? ''} readOnly
          placeholder={kind === 'campaign' ? 'CMP-… (otomatis)' : 'EVT-… (otomatis)'} />
      </label>
      <label className="block text-sm">Amount Spend (Rp)
        <input className={control + ' mt-1 block w-full'} type="number" min="0" max="99999999999999.99" step="0.01"
          value={spend} required disabled={busy} onChange={(event) => setSpend(event.target.value)} />
      </label>
      <label className="block text-sm">PIC
        <select className={control + ' mt-1 block w-full'} value={pic} required disabled={busy || !data}
          onChange={(event) => setPic(event.target.value)}>
          <option value="">Pilih akun staf</option>
          {data?.staff.map((staff) => <option key={staff.id} value={staff.id}>{staff.name}</option>)}
        </select>
      </label>
      {data?.staff.length === 0 && <p className="text-sm">Belum ada akun staf bernama di workspace ini.</p>}
      <div className="flex gap-2">
        <button className={control} disabled={busy || !data || !pic}>{editing ? 'Simpan perubahan' : 'Tambah referensi'}</button>
        {editing && <button type="button" className={control} disabled={busy} onClick={() => select(null)}>Batal</button>}
      </div>
    </form>
    {message && <p role="status">{message}</p>}
    {saveError && <p role="alert">{saveError}</p>}
    {error && <button type="button" className={control} onClick={reload}>Muat ulang referensi</button>}
    {data && data.items.length > 0 && <ul className="divide-y rounded-lg border">
      {data.items.map((item) => <li key={item.id} className="space-y-2 p-3 text-sm">
        <p className="break-words font-semibold">{touchpointLabel(item)}</p>
        <p>{item.code}</p>
        <p>{currency.format(item.spend)} · {data.staff.find((staff) => staff.id === item.pic_user_id)?.name ?? 'Akun staf tidak tersedia'}</p>
        <button type="button" className={control} disabled={busy} onClick={() => select(item)}>Ubah</button>
      </li>)}
    </ul>}
  </section>;
}
