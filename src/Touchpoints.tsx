import { Button } from './components/affectui/button-clean';
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Kind = 'campaign' | 'event';
export type Touchpoint = { id: string; kind: Kind; name: string; code: string };
type Catalog = { items: Touchpoint[] };
type Scope = { client: SupabaseClient; workspace: string };
const labels = { campaign: 'Leads Campaign', event: 'Event' };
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
