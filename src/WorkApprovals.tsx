import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import type { Closing } from './DealWinForm';
import { showDate } from './useWork';

type Plan = {
  id: string; kind: 'event' | 'campaign'; name: string; status: string; starts_on: string | null; ends_on: string | null; budget: number | null;
  place: string | null; note: string | null; review_note: string | null; revision: number; creator_name: string;
};
type Deal = Closing & { known: boolean; id: string; name: string; value: number | null; synced_at: string | null; revision: number; pic_name: string };
type Data = { manager: boolean; registrar: boolean; plans: Plan[]; deals: Deal[] };
type Decision = { id: string; kind: 'plan' | 'deal'; approve: boolean };
const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
const planStatus: Record<string, [string, BadgeTone]> = {
  diajukan: ['Menunggu persetujuan', 'warning'], disetujui: ['Disetujui', 'success'], selesai: ['Selesai', 'success'], ditolak: ['Ditolak', 'danger'],
};

// Event, campaign, dan closing pipeline. Klaim PIC dan pengajuan Teman UCC tetap di PicClaims.
export default function WorkApprovals({ client, workspace, view }: { client: SupabaseClient; workspace: string; view: 'pending' | 'approved' | 'rejected' }) {
  const [data, setData] = useState<Data>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void (async () => {
      try {
        const result = await client.rpc('runtut_work_approvals', { w: workspace, state: view }).returns<Data>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error || !result.data) setFailed(true); else setData(result.data as Data);
      } catch { if (!abort.signal.aborted) setFailed(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, view, attempt]);
  async function decide(event: FormEvent<HTMLFormElement>, item: Plan | Deal) {
    event.preventDefault();
    if (!decision || busy) return;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '');
    const base = { id: item.id, revision: item.revision };
    setBusy(true); setError(''); setMessage('');
    try {
      const result = decision.kind === 'plan'
        ? await client.rpc('runtut_work_plans', { w: workspace, action: 'review', payload: { ...base, decision: decision.approve ? 'disetujui' : 'ditolak', review_note: reason } })
        : await client.rpc('runtut_partner_deals', { w: workspace, action: decision.approve ? 'win' : 'progress',
          payload: decision.approve ? { ...item, ...base } : { ...base, stage: 'Negosiasi', log_note: reason } });
      if (result.error) {
        setError(result.error.code === 'PT409' || result.error.code === 'PT404' ? 'Pengajuan ini sudah berubah. Daftar dimuat ulang.' : 'Keputusan gagal disimpan. Coba lagi.');
        if (!result.error.code?.startsWith('PT')) return;
      } else {
        setMessage(decision.kind === 'plan' ? decision.approve ? 'Rencana disetujui.' : 'Rencana ditolak.'
          : decision.approve ? 'Closing masuk CRM atas nama mitra.' : 'Closing dikembalikan ke tahap Negosiasi.');
        requestAnimationFrame(() => notice.current?.focus());
      }
      setDecision(null); setAttempt(value => value + 1);
    } catch { setError('Keputusan gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  function controls(item: Plan | Deal, kind: Decision['kind']) {
    const reject = kind === 'plan' ? 'Tolak' : 'Kembalikan';
    if (decision?.id === item.id) return <form className="rounded-lg bg-subtle p-3 space-y-2 text-sm" onSubmit={event => void decide(event, item)}>
      {decision.approve ? <p>{kind === 'plan' ? `Setujui ${item.name}?` : `Masukkan ${item.name} ke CRM?`}</p>
        : <label className="rt-label">{kind === 'plan' ? 'Alasan penolakan' : 'Alasan dikembalikan'}<input className="rt-input" name="reason" required maxLength={500} disabled={busy} autoFocus /></label>}
      <div className="rt-actions"><Button autoFocus={decision.approve} variant={decision.approve ? 'primary' : 'destructive'} type="submit" loading={busy} disabled={busy}>{decision.approve ? 'Konfirmasi' : reject}</Button>
        <Button variant="ghost" type="button" disabled={busy} onClick={() => setDecision(null)}>Batal</Button></div>
    </form>;
    return <div className="flex gap-2">
      <Button variant="primary" type="button" disabled={busy} aria-label={`ACC ${item.name}`} onClick={() => { setError(''); setDecision({ id: item.id, kind, approve: true }); }}>ACC</Button>
      <Button variant="destructive" type="button" disabled={busy} aria-label={`${reject} ${item.name}`} onClick={() => { setError(''); setDecision({ id: item.id, kind, approve: false }); }}>{reject}</Button></div>;
  }
  const facts = (rows: [string, string][]) => <dl className="rt-dl text-sm">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
  if (failed && !data) return <p role="alert" className="rt-notice" data-tone="danger">Pengajuan Ruang Kerja gagal dimuat. <Button variant="secondary" onClick={() => setAttempt(value => value + 1)}>Coba lagi</Button></p>;
  if (!data) return null;
  const empty = <p className="text-sm">Belum ada pengajuan untuk ditampilkan.</p>;
  return <div className="space-y-4">
    {message && <p ref={notice} tabIndex={-1} role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    <div className="runtut-review-grid">
      <section className="rt-card space-y-3" aria-label="Event dan Campaign">
        <h3 className="font-semibold">Event dan Campaign <span className="runtut-review-count">{data.plans.length}</span></h3>
        {data.plans.length === 0 ? empty : <ul className="divide-y rounded-lg border border-line divide-line">{data.plans.map(item => <li key={item.id} className="space-y-2 p-3">
          <h4 className="break-words font-semibold">{item.name}</h4>
          {facts([['Jenis', item.kind === 'event' ? 'Event' : 'Campaign'], ['Pengaju', item.creator_name],
            ['Tanggal', showDate(item.starts_on) + (item.ends_on && item.ends_on !== item.starts_on ? ` – ${showDate(item.ends_on)}` : '')],
            ['Anggaran', item.budget == null ? '—' : currency.format(item.budget)], [item.kind === 'event' ? 'Lokasi' : 'Kanal', item.place ?? '—']])}
          {item.note && <p className="whitespace-pre-wrap break-words text-sm">{item.note}</p>}
          {item.review_note && <p className="break-words text-sm">Catatan manager: {item.review_note}</p>}
          {data.manager && item.status === 'diajukan' ? controls(item, 'plan') : <Badge size="md" dot tone={planStatus[item.status]?.[1] ?? 'neutral'}>{planStatus[item.status]?.[0] ?? item.status}</Badge>}
        </li>)}</ul>}
      </section>
      {(view !== 'rejected' || data.deals.length > 0) && <section className="rt-card space-y-3" aria-label="Closing Pipeline">
        <h3 className="font-semibold">Closing Pipeline <span className="runtut-review-count">{data.deals.length}</span></h3>
        {data.deals.length === 0 ? empty : <ul className="divide-y rounded-lg border border-line divide-line">{data.deals.map(item => <li key={item.id} className="space-y-2 p-3">
          <h4 className="break-words font-semibold">{item.name}</h4>
          {facts([['PIC', item.pic_name], ['Mitra', item.partner_name ?? '—'], ['Penjamin pembayaran', item.payers.join(', ')], ['Dokumen', `${item.contract_kind} · ${item.contract_number}`],
            ['Masa berlaku', `${showDate(item.contract_starts_on)} – ${showDate(item.contract_ends_on)}`], ['Perkiraan nilai', item.value == null ? '—' : currency.format(item.value)]])}
          {!item.known && <p className="rt-notice text-sm">Mitra baru. Kalau sudah ada di CRM dengan nama lain, ganti dulu lewat Pipeline Mitra.</p>}
          {!item.synced_at && data.registrar ? controls(item, 'deal') : <Badge size="md" dot tone={item.synced_at ? 'success' : 'warning'}>{item.synced_at ? 'Masuk CRM' : 'Menunggu konfirmasi'}</Badge>}
        </li>)}</ul>}
      </section>}
    </div>
  </div>;
}
