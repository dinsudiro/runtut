import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './components/affectui/button-clean';

// Mengubah mitra asal satu kunjungan dari halaman detailnya. Hanya untuk manager.
export default function VisitPartner({ client, workspace, visit, current, onSaved }: {
  client: SupabaseClient; workspace: string; visit: string; current: string | null; onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<{ id: string; name: string }[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open || options) return;
    const abort = new AbortController();
    void Promise.resolve(client.rpc('runtut_partners', { w: workspace, action: 'options' }).returns<{ id: string; name: string }[]>().abortSignal(abort.signal)).then(result => {
      if (abort.signal.aborted) return;
      if (result.error || !result.data) setError('Daftar mitra gagal dimuat. Tutup lalu buka lagi.'); else setOptions(result.data as { id: string; name: string }[]);
    }).catch(() => { if (!abort.signal.aborted) setError('Daftar mitra gagal dimuat. Tutup lalu buka lagi.'); });
    return () => abort.abort();
  }, [client, workspace, open, options]);
  async function save(id: string) {
    setBusy(true); setError('');
    try {
      const result = await client.rpc('runtut_partners', { w: workspace, action: 'assign', payload: { id, visits: [visit] } });
      if (result.error) setError('Mitra asal gagal disimpan. Coba lagi.'); else onSaved();
    } catch { setError('Mitra asal gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  if (!open) return <Button type="button" variant="secondary" onClick={() => { setError(''); setOpen(true); }}>Ubah mitra asal</Button>;
  return <div className="space-y-2">
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    <label className="rt-label">Mitra asal<select className="rt-input" autoFocus defaultValue={current ?? ''} key={options ? 'ready' : 'loading'} disabled={busy || !options} onChange={event => void save(event.target.value)}>
      <option value="">{options ? 'Tanpa mitra' : 'Memuat…'}</option>{options?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    {options?.length === 0 && <p className="text-sm text-muted">Belum ada mitra. Tambah dulu lewat CRM, menu Mitra.</p>}
    <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Batal</Button>
  </div>;
}
