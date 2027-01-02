import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CrmRecords, type CrmData, type RecordTab } from './PayerCrm';
import LoadingRows from './components/LoadingRows';
import { PayerPicker } from './components/PartySearch';
import { Button } from './components/affectui/button-clean';

const tabs: RecordTab[] = ['Kontrak', 'Jejak Relasi', 'Agenda Follow-up'];

// Penjamin yang disepakati, kontrak, riwayat, dan agenda satu mitra.
export default function PartnerCrm({ client, workspace, partner, readOnly = false, onActivity }: { onActivity?: () => void; client: SupabaseClient; workspace: string; partner: string; readOnly?: boolean }) {
  const [data, setData] = useState<CrmData & { payers: string[] }>();
  const [tab, setTab] = useState<RecordTab>('Kontrak');
  const [draft, setDraft] = useState<string[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void (async () => {
      try {
        const result = await client.rpc('runtut_partner_crm', { w: workspace, action: 'detail', payload: { partner } }).returns<CrmData & { payers: string[] }>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error || !result.data) setFailed(true); else setData(result.data as CrmData & { payers: string[] });
      } catch { if (!abort.signal.aborted) setFailed(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, partner, attempt]);
  async function save(action: string, input: Record<string, unknown>) {
    if (busy) return false;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await client.rpc('runtut_partner_crm', { w: workspace, action, payload: { ...input, partner } });
      if (result.error) { setError('Perubahan gagal disimpan. Periksa isian lalu coba lagi.'); return false; }
      setMessage(action === 'complete' ? 'Follow-up selesai.' : 'Perubahan disimpan.'); setAttempt(value => value + 1);
      if (action === 'activity') onActivity?.();
      return true;
    } catch { setError('Perubahan gagal disimpan. Coba lagi.'); return false; }
    finally { setBusy(false); }
  }
  if (!data) return failed ? <p role="alert" className="rt-notice" data-tone="danger">Kontrak dan riwayat gagal dimuat. <Button variant="secondary" onClick={() => setAttempt(value => value + 1)}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat kontrak dan riwayat…" />;
  return <div className="space-y-4">
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    <div className="space-y-2"><h3 className="font-semibold">Penjamin yang disepakati</h3>
      {draft ? <><PayerPicker client={client} workspace={workspace} value={draft} busy={busy} onChange={setDraft} />
        <div className="rt-actions"><Button type="button" loading={busy} disabled={busy} onClick={() => void save('payers', { payers: draft }).then(done => { if (done) setDraft(null); })}>Simpan penjamin</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setDraft(null)}>Batal</Button></div></>
        : <div className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words">{data.payers.join(', ') || 'Belum ditentukan'}</span>
          {!readOnly && <Button type="button" variant="ghost" disabled={busy} onClick={() => setDraft(data.payers)}>Ubah penjamin</Button>}</div>}</div>
    <nav className="runtut-tabs" aria-label="Catatan mitra">{tabs.map(value => <button type="button" key={value} aria-current={tab === value ? 'page' : undefined} onClick={() => { setError(''); setMessage(''); setTab(value); }}>{value}</button>)}</nav>
    <CrmRecords readOnly={readOnly} tab={tab} records={data} busy={busy} onTabChange={setTab} onError={text => { setMessage(''); setError(text); }} onSave={save} />
  </div>;
}
