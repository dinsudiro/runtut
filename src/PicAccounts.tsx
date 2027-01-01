import { Badge } from './components/affectui/badge-clean';
import LoadingRows from './components/LoadingRows';
import { Button } from './components/affectui/button-clean';
import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Scope = { client: SupabaseClient; workspace: string };
type Member = { id: string; name: string };

export type PlanPicProfile = { id: string; name: string; user_id: string | null };

export function PicAccountSelect({ client, workspace, value, legacyName, label, disabled, emptyLabel, onChange, profiles = [], includeProfiles = false }: Scope & {
  value: string; legacyName?: string | null; label: string; disabled?: boolean;
  includeProfiles?: boolean; profiles?: PlanPicProfile[]; emptyLabel: string; onChange: (value: string) => void;
}) {
  const [references, setReferences] = useState<PlanPicProfile[]>([]);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setMembers(null); setError(false);
    void (async () => {
      try {
        const [result, reference] = await Promise.all([
          client.rpc('hospitalops_pic_members', { target_workspace: workspace }).returns<Member[]>().abortSignal(abort.signal),
          includeProfiles ? client.rpc('runtut_reference_pic_profiles', { w: workspace }).returns<PlanPicProfile[]>().abortSignal(abort.signal) : null,
        ]);
        if (abort.signal.aborted) return;
        if (result.error || !result.data || reference?.error) setError(true);
        else { setMembers(result.data); setReferences(reference?.data ?? []); }
      } catch { if (!abort.signal.aborted) setError(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, attempt, includeProfiles]);
  const profileValue = (id: string) => includeProfiles ? id : 'profile:' + id;
  const profileOptions = (includeProfiles ? references : profiles).filter(p => !p.user_id || value === profileValue(p.id));
  return <div className="space-y-1">
    <label className="rt-label">{label}
      <select className="rt-input mt-1 block w-full" value={value}
        disabled={disabled || !members} onChange={(event) => onChange(event.target.value)}>
        <option value="">{emptyLabel}</option>
        {legacyName && <option value="legacy">{legacyName} · Belum tertaut ke akun</option>}
        {value && value !== 'legacy' && !members?.some((m) => m.id === value) && !profileOptions.some(p => profileValue(p.id) === value) &&
          <option value={value}>Akun PIC tersimpan</option>}
        {members?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        {profileOptions.map(p => <option key={p.id} value={profileValue(p.id)}>
          {p.name}{p.user_id ? '' : ' · Belum terhubung'}
        </option>)}
      </select>
    </label>
    {error && <Button type="button" variant="ghost" onClick={() => retry((n) => n + 1)}>Muat ulang akun PIC</Button>}
  </div>;
}

export type RequestStatus = 'pending' | 'approved' | 'rejected';
const statusLabel: Record<RequestStatus, string> = {
  pending: 'Menunggu ACC', approved: 'Disetujui', rejected: 'Ditolak',
};
type UccRequest = Claim & { affiliate_name: string; status: RequestStatus; as_pic?: boolean };
type Claim = {
  status?: RequestStatus;
  visit_id?: string;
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
  return <dl className="rt-dl approval-data">
    {fields.map(([label, value]) => <div key={label} className="min-w-0">
      <dt className="text-muted">{label}</dt>
      <dd className="break-words font-medium">{value ?? '—'}</dd>
    </div>)}
  </dl>;
}
export function PicClaims({ client, workspace, canManage, view, onOpenVisit }: Scope & { canManage: boolean; view: RequestStatus; onOpenVisit: (id: string) => void }) {
  const [uccRows, setUccRows] = useState<UccRequest[]>([]);
  const [rows, setRows] = useState<Claim[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const reviewNotice = useRef<HTMLParagraphElement>(null);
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
        requestAnimationFrame(() => reviewNotice.current?.focus());
      }
      setDecision(null); setRefresh((value) => value + 1);
    } catch { setError('Keputusan gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  function reviewControls(id: string, name: string, kind: 'pic' | 'ucc') {
    if (decision?.id === id && decision.kind === kind) return <div className="rounded-lg bg-subtle p-3 space-y-2 text-sm">
      <p>{decision.approve ? 'Setujui' : 'Tolak'} pengajuan untuk {name}?</p>
      <Button autoFocus variant={decision?.approve ? 'primary' : 'destructive'} type="button" loading={busy} disabled={busy} onClick={review}>Konfirmasi</Button>{' '}
      <Button variant="ghost" type="button" disabled={busy} onClick={event => {
        const item = event.currentTarget.closest('li');
        setDecision(null);
        requestAnimationFrame(() => item?.querySelector<HTMLButtonElement>('button[data-review-action]')?.focus());
      }}>Batal</Button>
    </div>;
    return <div className="flex gap-2">
      <Button data-review-action variant="primary" type="button" disabled={busy} onClick={() => setDecision({ id, name, kind, approve: true })}>ACC</Button>
      <Button variant="destructive" type="button" disabled={busy} onClick={() => setDecision({ id, name, kind, approve: false })}>Tolak</Button>
    </div>;
  }
  const canReview = canManage && view === 'pending';
  function decisionStatus(status?: RequestStatus, reviewedAt?: string | null) {
    return <p className="text-sm font-semibold">
      {status && <Badge size="md" dot tone={status === 'approved' ? 'success' : status === 'rejected' ? 'danger' : 'warning'}>
        {statusLabel[status]}
      </Badge>}{reviewedAt && ' · ' + approvalDate.format(new Date(reviewedAt))}
    </p>;
  }
  return <section className="space-y-4" aria-label="Approval">
    {message && <p ref={reviewNotice} tabIndex={-1} role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && <div role="alert" className="space-y-1"><p>{error}</p>
      {!rows && <Button variant="secondary" type="button" onClick={() => { setError(''); setRefresh((n) => n + 1); }}>Coba lagi</Button>}
    </div>}
    {!rows && !error && <LoadingRows label="Memuat pengajuan…" />}
    {rows && <div className="runtut-review-grid">
      <section className="rt-card space-y-3" aria-label="Klaim PIC Kunjungan">
      <h3 className="font-semibold">Klaim PIC Kunjungan <span className="runtut-review-count">{rows.length}</span></h3>
      {rows.length === 0 ? <p className="text-sm">Belum ada klaim untuk ditampilkan.</p> : <ul className="divide-y rounded-lg border border-line divide-line">
        {rows.map((row) => <li key={row.id} className="space-y-2 p-3">
          <h4 className="break-words font-semibold">{!canManage && row.status === 'approved' && row.visit_id
            ? <button type="button" className="text-left text-link underline" onClick={() => row.visit_id && onOpenVisit(row.visit_id)}>
                {row.patient_name ?? 'Buka kunjungan'}
              </button>
            : row.patient_name ?? 'Nama pasien tidak tersedia'}</h4>
          <ClaimDetails row={row} />
          {canReview ? reviewControls(row.id, row.requester_name, 'pic') : decisionStatus(row.status, row.reviewed_at)}
        </li>)}
      </ul>}
      </section>
      <section className="rt-card space-y-3" aria-label="Pengajuan Teman UCC">
      <h3 className="font-semibold">Pengajuan Teman UCC <span className="runtut-review-count">{uccRows.length}</span></h3>
      {uccRows.length === 0 ? <p className="text-sm">Belum ada pengajuan untuk ditampilkan.</p> : <ul className="divide-y rounded-lg border border-line divide-line">
        {uccRows.map((row) => <li key={row.id} className="space-y-2 p-3">
          <h4 className="break-words font-semibold">{row.affiliate_name}</h4>
          {row.visit_id ? <>
            <p className="break-words text-sm font-medium">{row.patient_name ?? 'Nama pasien tidak tersedia'}</p>
            <ClaimDetails row={row} />
          </> : <div className="text-sm">
            <p className="break-words">Pengaju {row.requester_name}</p>
            <p className="text-muted">{row.as_pic ? 'Setelah disetujui, pengaju menjadi PIC Teman UCC ini.' : 'Kunjungan tidak tercatat pada pengajuan ini.'}</p>
          </div>}
          {canReview ? reviewControls(row.id, row.affiliate_name, 'ucc') : decisionStatus(row.status, row.reviewed_at)}
        </li>)}
      </ul>}
      </section>
    </div>}
  </section>;
}
