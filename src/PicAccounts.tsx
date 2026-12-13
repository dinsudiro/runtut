import { useEffect, useState, type FormEvent } from 'react';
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

type RequestStatus = 'pending' | 'approved' | 'rejected';
const statusLabel: Record<RequestStatus, string> = {
  pending: 'Menunggu ACC', approved: 'Disetujui', rejected: 'Ditolak',
};
type UccRequest = { id: string; affiliate_name: string; requester_name: string; status: RequestStatus; reviewed_at?: string | null };
type Claim = {
  status?: RequestStatus;
  reviewed_at?: string | null;
  id: string;
  registration: string | null;
  requester_name: string;
  patient_name: string | null;
  pic_utama: string | null;
  payer_name: string | null;
  payer_type: string | null;
  admitted_on: string | null;
  revenue: number | null;
};
const approvalDate = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' });
const approvalAmount = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });

function ClaimDetails({ row }: { row: Claim }) {
  const fields = [
    ['Pengaju', row.requester_name],
    ['Registrasi', row.registration],
    ['PIC Utama', row.pic_utama],
    ['Jaminan', [row.payer_name, row.payer_type].filter(Boolean).join(' · ') || null],
    ['Tanggal masuk', row.admitted_on ? approvalDate.format(new Date(row.admitted_on + 'T00:00:00Z')) : null],
    ['Tagihan tercatat', row.revenue == null ? null : approvalAmount.format(row.revenue)],
  ];
  return <dl className="grid grid-cols-2 gap-3 text-sm">
    {fields.map(([label, value]) => <div key={label} className="min-w-0">
      <dt className="text-slate-600">{label}</dt>
      <dd className="break-words font-medium">{value ?? '—'}</dd>
    </div>)}
  </dl>;
}
export function PicClaims({ client, workspace, canManage }: Scope & { canManage: boolean }) {
  const [uccRows, setUccRows] = useState<UccRequest[]>([]);
  const [view, setView] = useState<RequestStatus>('pending');
  const [name, setName] = useState('');
  const [rows, setRows] = useState<Claim[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [decision, setDecision] = useState<{ id: string; name: string; approve: boolean; kind: 'pic' | 'ucc' } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setRows(null);
    void (async () => {
      try {
        const r = await client.rpc('hospitalops_approval_requests', { w: workspace, action: canManage && view !== 'pending' ? view : 'list' })
          .returns<{ pic: Claim[]; ucc: UccRequest[] }>().abortSignal(abort.signal);
        if (!abort.signal.aborted) {
          if (r.error || !r.data) setError('Daftar pengajuan gagal dimuat.');
          else { setRows(r.data.pic); setUccRows(r.data.ucc); }
        }
      } catch {
        if (!abort.signal.aborted) setError('Daftar pengajuan gagal dimuat.');
      }
    })();
    return () => abort.abort();
  }, [client, workspace, refresh, canManage, view]);
  async function submitUcc(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await client.rpc('hospitalops_approval_requests', {
        w: workspace, action: 'submit', new_name: name.trim(),
      });
      if (response.error) {
        setError(response.error.code === '23505' ? 'Nama ini sudah terdaftar atau sedang diajukan.' : 'Pengajuan Teman UCC gagal dikirim.');
        return;
      }
      setName(''); setMessage('Pengajuan Teman UCC dikirim ke Manager.');
      setRefresh((value) => value + 1);
    } catch { setError('Pengajuan Teman UCC gagal dikirim. Coba lagi.'); }
    finally { setBusy(false); }
  }
  async function review() {
    if (!decision || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = decision.kind === 'pic'
        ? await client.rpc('hospitalops_pic_claim_review', {
          target_workspace: workspace, target_claim: decision.id, approve: decision.approve,
        })
        : await client.rpc('hospitalops_approval_requests', {
          w: workspace, action: 'review', request_id: decision.id, approve: decision.approve,
        });
      if (response.error) {
        setError(response.error.code === 'PT409' ? 'Pengajuan sudah diproses.' : 'Keputusan gagal disimpan.');
        if (response.error.code !== 'PT409') return;
      } else {
        setMessage(decision.approve ? 'Pengajuan disetujui.' : 'Pengajuan ditolak.');
      }
      setDecision(null); setRefresh((value) => value + 1);
    } catch { setError('Keputusan gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  function reviewControls(id: string, name: string, kind: 'pic' | 'ucc') {
    if (decision?.id === id && decision.kind === kind) return <div className="space-y-2 text-sm">
      <p>{decision.approve ? 'Setujui' : 'Tolak'} pengajuan untuk {name}?</p>
      <button className={picControl} disabled={busy} onClick={review}>Konfirmasi</button>{' '}
      <button className={picControl} disabled={busy} onClick={() => setDecision(null)}>Batal</button>
    </div>;
    return <div className="flex gap-2">
      <button className={picControl} disabled={busy} onClick={() => setDecision({ id, name, kind, approve: true })}>ACC</button>
      <button className={picControl} disabled={busy} onClick={() => setDecision({ id, name, kind, approve: false })}>Tolak</button>
    </div>;
  }
  const canReview = canManage && view === 'pending';
  function decisionStatus(status?: RequestStatus, reviewedAt?: string | null) {
    return <p className="text-sm font-semibold">
      {status && statusLabel[status]}{reviewedAt && ' · ' + approvalDate.format(new Date(reviewedAt))}
    </p>;
  }
  return <section className="space-y-4" aria-label="Approval">
    {canManage && <label className="flex flex-wrap items-center gap-2 text-sm">
      Status pengajuan
      <select className={picControl} value={view} disabled={busy} onChange={(event) => {
        setRows(null); setDecision(null); setError(''); setView(event.target.value as RequestStatus);
      }}>
        <option value="pending">Menunggu ACC</option>
        <option value="approved">Riwayat disetujui</option>
        <option value="rejected">Riwayat ditolak</option>
      </select>
    </label>}
    {message && <p role="status">{message}</p>}
    {error && <div role="alert" className="space-y-1"><p>{error}</p>
      {!rows && <button className={picControl} onClick={() => { setError(''); setRefresh((n) => n + 1); }}>Coba lagi</button>}
    </div>}
    {!canManage && <form className="space-y-2 rounded-lg border p-3" onSubmit={submitUcc}>
      <label className="block text-sm">Nama Teman UCC
        <input className={'mt-1 block w-full ' + picControl} value={name} onChange={(event) => setName(event.target.value)}
          required maxLength={200} disabled={busy} />
      </label>
      <button className={picControl} disabled={busy || !name.trim()}>Ajukan Teman UCC</button>
    </form>}
    {!rows && !error && <p role="status">Memuat pengajuan…</p>}
    {rows && <div className="space-y-4">
      <h3 className="font-semibold">Klaim PIC Kunjungan</h3>
      {rows.length === 0 ? <p className="text-sm">Belum ada klaim untuk ditampilkan.</p> : <ul className="divide-y rounded-lg border">
        {rows.map((row) => <li key={row.id} className="space-y-2 p-3">
          <h4 className="break-words font-semibold">{row.patient_name ?? 'Nama pasien tidak tersedia'}</h4>
          <ClaimDetails row={row} />
          {canReview ? reviewControls(row.id, row.requester_name, 'pic') : decisionStatus(row.status, row.reviewed_at)}
        </li>)}
      </ul>}
      <h3 className="font-semibold">Pengajuan Teman UCC</h3>
      {uccRows.length === 0 ? <p className="text-sm">Belum ada pengajuan untuk ditampilkan.</p> : <ul className="divide-y rounded-lg border">
        {uccRows.map((row) => <li key={row.id} className="space-y-2 p-3">
          <h4 className="break-words font-semibold">{row.affiliate_name}</h4>
          <p className="break-words text-sm">Pengaju {row.requester_name}</p>
          {canReview ? reviewControls(row.id, row.affiliate_name, 'ucc') : decisionStatus(row.status, row.reviewed_at)}
        </li>)}
      </ul>}
    </div>}
  </section>;
}
