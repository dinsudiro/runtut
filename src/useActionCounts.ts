import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

export type ActionCounts = Partial<Record<'task' | 'monitor' | 'pipeline' | 'content' | 'approvals' | 'leads', number>>;
const savedEvent = 'runtut:saved';
const reads = ['list', 'monitor', 'detail', 'payers', 'partners', 'patients', 'summary', 'by_payer', 'options', 'approved', 'rejected'];
const writes = /review|request$|save|submit|update|import/;

// Setiap simpan yang berhasil memberi tahu badge supaya angkanya langsung ikut berubah.
export const fetchAndNotify: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const name = String(input instanceof Request ? input.url : input).match(/\/rpc\/(\w+)/)?.[1];
  if (name && response.ok && typeof init?.body === 'string') {
    const action = (JSON.parse(init.body) as { action?: string }).action;
    if (action ? !reads.includes(action) : writes.test(name)) window.dispatchEvent(new Event(savedEvent));
  }
  return response;
};

// Angka badge dimuat ulang saat pindah halaman, setelah menyimpan, dan saat Runtut dibuka lagi.
export function useActionCounts(client: SupabaseClient, workspace: string | undefined, place: string): ActionCounts {
  const [result, setResult] = useState<{ workspace: string; counts: ActionCounts }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') setAttempt(value => value + 1); };
    window.addEventListener(savedEvent, refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.removeEventListener(savedEvent, refresh); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  useEffect(() => {
    if (!workspace) return;
    const abort = new AbortController();
    // Gagal memuat angka tidak mengganggu halaman. Angka terakhir tetap dipakai.
    void Promise.resolve(client.rpc('runtut_action_counts', { w: workspace }).returns<ActionCounts>().abortSignal(abort.signal)).then(response => {
      if (!abort.signal.aborted && !response.error && response.data) setResult({ workspace, counts: response.data as ActionCounts });
    }).catch(() => {});
    return () => abort.abort();
  }, [client, workspace, place, attempt]);
  return result && result.workspace === workspace ? result.counts : {};
}
