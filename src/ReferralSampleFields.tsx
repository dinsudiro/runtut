import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Tariff = { id: string; sample_name: string; unit_price: number };
export type SampleSelection = { id: string; quantity: number };
export type SavedSample = Tariff & SampleSelection;

const control = 'rounded-lg border border-slate-400 bg-white px-3 py-2 text-sm disabled:opacity-50';
const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
export const isValidSample = ({ id, quantity }: SampleSelection) =>
  Boolean(id) && Number.isInteger(quantity) && quantity >= 1 && quantity <= 10000;

export default function ReferralSampleFields({ client, workspace, rows, snapshots, disabled, onChange }: {
  client: SupabaseClient; workspace: string; rows: SampleSelection[];
  snapshots: SavedSample[]; disabled: boolean; onChange: (rows: SampleSelection[]) => void;
}) {
  const [options, setOptions] = useState<Tariff[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setStatus('loading');
    void (async () => {
      try {
        const results: Tariff[] = [];
        for (let start = 0; !abort.signal.aborted; start += 500) {
          const { data, error } = await client.from('hospitalops_referral_sample_references')
            .select('id,sample_name,unit_price').eq('workspace_id', workspace).order('name_key')
            .range(start, start + 499).returns<Tariff[]>().abortSignal(abort.signal);
          if (error || !data) throw error ?? new Error('Missing tariffs');
          results.push(...data);
          if (data.length < 500) break;
        }
        if (!abort.signal.aborted) { setOptions(results); setStatus('ready'); }
      } catch {
        if (!abort.signal.aborted) setStatus('error');
      }
    })();
    return () => abort.abort();
  }, [client, workspace, attempt]);

  const prices = new Map<string, Tariff>();
  for (const option of [...options, ...snapshots]) prices.set(option.id, option);
  const total = rows.reduce((sum, row) => sum + (isValidSample(row)
    ? Math.round((prices.get(row.id)?.unit_price ?? 0) * 100) * row.quantity : 0), 0);
  function change(index: number, value: Partial<SampleSelection>) {
    onChange(rows.map((row, i) => i === index ? { ...row, ...value } : row));
  }

  return <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3">
    <legend className="px-1 text-sm font-semibold">Sample Rujukan</legend>
    {status === 'loading' && <p role="status" className="text-sm">Memuat tarif sampel…</p>}
    {status === 'error' && <div role="alert" className="text-sm">
      <p>Tarif sampel gagal dimuat.</p>
      <button type="button" className={control} onClick={() => retry((value) => value + 1)}>Coba lagi</button>
    </div>}
    {status === 'ready' && options.length === 0 && <p className="text-sm">Tambahkan sampel dan tarif di Setup Referensi.</p>}
    {rows.map((row, index) => {
      const chosen = prices.get(row.id);
      const selectable = options.filter(({ id }) => id === row.id || !rows.some((item) => item.id === id));
      return <div key={index} className="space-y-2 rounded border border-slate-200 p-2">
        <label className="block text-sm">Nama sampel {index + 1}
          <select className={control + ' mt-1 block w-full'} value={row.id}
            disabled={disabled || status !== 'ready'} required onChange={(event) => change(index, { id: event.target.value })}>
            <option value="">Pilih sampel</option>
            {chosen && !selectable.some(({ id }) => id === row.id) && <option value={row.id}>{chosen.sample_name}</option>}
            {selectable.map(({ id, sample_name }) => <option key={id} value={id}>{sample_name}</option>)}
          </select>
        </label>
        <label className="block text-sm">Jumlah sampel {index + 1}
          <input className={control + ' mt-1 block w-full'} type="number" inputMode="numeric"
            min={1} max={10000} step={1} disabled={disabled} required value={row.quantity || ''}
            onChange={(event) => change(index, { quantity: Number(event.target.value) })} />
        </label>
        <p className="text-sm">Tarif per sampel: {chosen ? money.format(chosen.unit_price) : '—'}</p>
        <button type="button" className={control} disabled={disabled}
          onClick={() => onChange(rows.filter((_, i) => i !== index))}>Hapus sampel</button>
      </div>;
    })}
    <button type="button" className={control}
      disabled={disabled || status !== 'ready' || rows.length >= Math.min(50, options.length) || rows.some((row) => !row.id)}
      onClick={() => onChange([...rows, { id: '', quantity: 1 }])}>Tambah sampel</button>
    {rows.length > 0 && <p className="text-sm font-medium">Pendapatan Sampel Rujukan: {money.format(total / 100)}</p>}
  </fieldset>;
}
