import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

export type Person = { id: string; name: string; me: boolean };
const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' });
export const showDate = (value: string | null | undefined) => value ? dateFormat.format(new Date(value + 'T00:00:00Z')) : '—';

// Memuat daftar Ruang Kerja dan menjalankan perubahan. Daftar lama tetap tampil selama dimuat ulang.
export function useWork<T>(client: SupabaseClient, rpc: 'runtut_work_plans' | 'runtut_work_tasks' | 'runtut_teams' | 'runtut_content_plans' | 'runtut_partner_deals' | 'runtut_my_ucc' | 'runtut_partners', workspace: string, kind?: string) {
  const [data, setData] = useState<T>();
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setLoadError(false);
    void (async () => {
      try {
        const result = await client.rpc(rpc, { w: workspace, action: 'list', payload: { kind } }).returns<T>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error || !result.data) setLoadError(true); else setData(result.data as T);
      } catch { if (!abort.signal.aborted) setLoadError(true); }
    })();
    return () => abort.abort();
  }, [client, rpc, workspace, kind, attempt]);
  const reload = () => setAttempt(value => value + 1);
  async function run(action: string, payload: Record<string, unknown>, done: string | ((result: unknown) => string)) {
    if (busy) return false;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await client.rpc(rpc, { w: workspace, action, payload });
      if (result.error) {
        const { code, message: detail } = result.error;
        setError(code === '23505' ? 'Nama ini sudah dipakai. Tambahkan pembeda, misalnya bulan atau tahun.'
          : ['22023', '42501', 'PT404', 'PT409'].includes(code) && /[a-z] /.test(detail) && !/[A-Z]{3}|_/.test(detail) ? detail : 'Perubahan gagal disimpan. Periksa isian lalu coba lagi.');
        if (code === 'PT409' || code === 'PT404') reload();
        return false;
      }
      setMessage(typeof done === 'string' ? done : done(result.data)); reload();
      return true;
    } catch { setError('Perubahan gagal disimpan. Coba lagi.'); return false; }
    finally { setBusy(false); }
  }
  return { data, loadError, reload, busy, error, message, run, clear: () => { setError(''); setMessage(''); } };
}
