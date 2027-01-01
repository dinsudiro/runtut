import { useEffect, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './affectui/button-clean';

type Found = { key?: string | null; id?: string; name: string; type?: string | null; pic_name?: string | null };
const tidy = (value: string) => value.trim().replace(/\s+/g, ' ');
export const sameName = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase();

// Mencari mitra atau penjamin yang sudah ada sebelum memakai nama baru, supaya tidak ada nama kembar.
export default function PartySearch({ client, workspace, action, label, placeholder, initial = '', busy, hint, newLabel, onPick }: {
  client: SupabaseClient; workspace: string; action: 'partners' | 'payers'; label: string; placeholder: string; initial?: string; busy: boolean;
  hint: (row: Found) => ReactNode; newLabel: (name: string) => string; onPick: (name: string, known: boolean) => void;
}) {
  const [query, setQuery] = useState(initial);
  const [result, setResult] = useState<{ term: string; rows: Found[]; error: boolean }>();
  const term = tidy(query);
  useEffect(() => {
    if (term.length < 2) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const { data, error } = await client.rpc('runtut_partner_deals', { w: workspace, action, payload: { query: term } }).returns<Found[]>().abortSignal(abort.signal);
          if (!abort.signal.aborted) setResult({ term, rows: (data ?? []) as Found[], error: Boolean(error) });
        } catch { if (!abort.signal.aborted) setResult({ term, rows: [], error: true }); }
      })();
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [client, workspace, action, term]);
  const ready = term.length >= 2 && result?.term === term ? result : null;
  function pick(name: string, known: boolean) { setQuery(''); onPick(name, known); }
  return <div className="space-y-2">
    <label className="rt-label">{label}<input type="search" className="rt-input" value={query} maxLength={200} disabled={busy} placeholder={placeholder}
      onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} onChange={event => setQuery(event.target.value)} /></label>
    {ready?.error && <p role="alert" className="rt-notice" data-tone="danger">Pencarian gagal. Ubah kata kunci untuk mencoba lagi.</p>}
    {!!ready?.rows.length && <ul aria-label={`Hasil ${label.toLowerCase()}`} className="max-h-56 divide-y overflow-y-auto rounded-lg border border-line divide-line">
      {ready.rows.map(row => <li key={row.id ?? row.key ?? row.name}><button type="button" className="min-h-10 w-full px-3 py-2 text-left text-sm hover:bg-subtle"
        disabled={busy} onClick={() => pick(row.name, true)}><span className="block font-semibold">{row.name}</span><span className="text-muted">{hint(row)}</span></button></li>)}</ul>}
    {ready && !ready.error && !ready.rows.some(row => sameName(row.name, term)) &&
      <Button type="button" variant="secondary" disabled={busy} onClick={() => pick(term, false)}>{newLabel(term)}</Button>}
  </div>;
}

export function PayerPicker({ client, workspace, value, busy, onChange }: {
  client: SupabaseClient; workspace: string; value: string[]; busy: boolean; onChange: (names: string[]) => void;
}) {
  return <div className="space-y-2">
    {value.length > 0 && <ul aria-label="Penjamin dipilih" className="divide-y divide-line rounded-lg border border-line">{value.map(name => <li key={name} className="flex items-center justify-between gap-2 px-3 py-1">
      <span className="min-w-0 break-words text-sm font-semibold">{name}</span>
      <Button type="button" variant="ghost" disabled={busy} aria-label={`Hapus penjamin ${name}`} onClick={() => onChange(value.filter(item => item !== name))}>Hapus</Button></li>)}</ul>}
    {value.length < 20 && <PartySearch client={client} workspace={workspace} action="payers" busy={busy} label={value.length ? 'Tambah penjamin lain' : 'Cari penjamin'}
      placeholder="Misalnya BPJS Ketenagakerjaan atau Umum" hint={row => row.type ?? 'Ada di SIMRS, belum terdaftar di Runtut'} newLabel={name => `Pakai “${name}”`}
      onPick={name => { if (!value.some(item => sameName(item, name))) onChange([...value, name]); }} />}
  </div>;
}
