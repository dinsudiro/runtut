import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

export const picControl = 'rounded-lg border border-slate-400 bg-white px-3 py-2 text-sm disabled:opacity-50';
type Scope = { client: SupabaseClient; workspace: string };
type Member = { id: string; name: string };

export function PicAccountSelect({ client, workspace, value, legacyName, label, disabled, emptyLabel, onChange }: Scope & {
  value: string; legacyName?: string | null; label: string; disabled?: boolean;
  emptyLabel: string; onChange: (value: string) => void;
}) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setMembers(null); setError(false);
    void (async () => {
      try {
        const result = await client.rpc('hospitalops_pic_members', { target_workspace: workspace })
          .returns<Member[]>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error || !result.data) setError(true);
        else setMembers(result.data);
      } catch { if (!abort.signal.aborted) setError(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, attempt]);
  return <div className="space-y-1">
    <label className="block text-sm">{label}
      <select className={picControl + ' mt-1 block w-full'} value={value}
        disabled={disabled || !members} onChange={(event) => onChange(event.target.value)}>
        <option value="">{emptyLabel}</option>
        {legacyName && <option value="legacy">{legacyName} · Belum tertaut ke akun</option>}
        {value && value !== 'legacy' && !members?.some((m) => m.id === value) &&
          <option value={value}>Akun PIC tersimpan</option>}
        {members?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
    </label>
    {error && <button type="button" className={picControl} onClick={() => retry((n) => n + 1)}>Muat ulang akun PIC</button>}
  </div>;
}

type Claim = { id: string; registration: string | null; requester_name: string; requested_at: string };
export function PicClaims({ client, workspace }: Scope) {
  const [rows, setRows] = useState<Claim[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [decision, setDecision] = useState<{ claim: Claim; approve: boolean } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setRows(null);
    void (async () => {
      try {
        const r = await client.rpc('hospitalops_pic_claim_inbox', { target_workspace: workspace })
          .returns<Claim[]>().abortSignal(abort.signal);
        if (!abort.signal.aborted) {
          if (r.error || !r.data) setError('Daftar pengajuan gagal dimuat.');
          else setRows(r.data);
        }
      } catch {
        if (!abort.signal.aborted) setError('Daftar pengajuan gagal dimuat.');
      }
    })();
    return () => abort.abort();
  }, [client, workspace, refresh]);
  async function review() {
    if (!decision || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await client.rpc('hospitalops_pic_claim_review', {
        target_workspace: workspace, target_claim: decision.claim.id, approve: decision.approve,
      });
      if (response.error) {
        setError(response.error.code === 'PT409' ? 'Pengajuan sudah diproses.' : 'Keputusan gagal disimpan.');
        if (response.error.code !== 'PT409') return;
      } else {
        setMessage(decision.approve ? 'Klaim disetujui. PIC Kunjungan sudah diperbarui.' : 'Klaim ditolak.');
      }
      setDecision(null); setRefresh((value) => value + 1);
    } catch { setError('Keputusan gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-3" aria-label="Pengajuan PIC Kunjungan">
    {message && <p role="status">{message}</p>}
    {error && <div role="alert" className="space-y-1"><p>{error}</p>
      {!rows && <button className={picControl} onClick={() => { setError(''); setRefresh((n) => n + 1); }}>Coba lagi</button>}
    </div>}
    {!rows && !error && <p role="status">Memuat pengajuan…</p>}
    {rows?.length === 0 && <p>Tidak ada pengajuan menunggu ACC.</p>}
    {rows && rows.length > 0 && <ul className="divide-y rounded-lg border">
      {rows.map((row) => <li key={row.id} className="space-y-2 p-3">
        <p className="font-medium">{row.requester_name}</p>
        <p className="text-sm">Registrasi {row.registration ?? '—'}</p>
        {decision?.claim.id === row.id ? <div className="space-y-2 text-sm">
          <p>{decision.approve ? 'Setujui penggantian PIC ke ' : 'Tolak pengajuan dari '}{row.requester_name}?</p>
          <button className={picControl} disabled={busy} onClick={review}>Konfirmasi</button>{' '}
          <button className={picControl} disabled={busy} onClick={() => setDecision(null)}>Batal</button>
        </div> : <div className="flex gap-2">
          <button className={picControl} disabled={busy} onClick={() => setDecision({ claim: row, approve: true })}>ACC</button>
          <button className={picControl} disabled={busy} onClick={() => setDecision({ claim: row, approve: false })}>Tolak</button>
        </div>}
      </li>)}
    </ul>}
  </section>;
}
