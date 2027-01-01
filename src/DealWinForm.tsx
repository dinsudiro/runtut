import { useEffect, useState, type FormEvent, type RefObject } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './components/affectui/button-clean';

type Payer = { key: string | null; name: string; type: string | null };
export type Closing = {
  payer_key: string | null; payer_name: string | null; payer_type: string | null; contract_kind: string | null; contract_number: string | null;
  contract_starts_on: string | null; contract_ends_on: string | null;
};

// Nama penjamin dicari dulu supaya ejaannya sama dengan SIMRS. Nama yang tidak ada bisa diajukan sebagai penjamin baru.
export default function DealWinForm({ client, workspace, name, closing, types, registrar, busy, error, formRef, onSubmit, onCancel }: {
  client: SupabaseClient; workspace: string; name: string; closing?: Closing; types: string[]; registrar: boolean; busy: boolean; error: string;
  formRef?: RefObject<HTMLFormElement>; onSubmit: (fields: Record<string, unknown>) => void; onCancel: () => void;
}) {
  const [query, setQuery] = useState(closing?.payer_name ?? name);
  const [picked, setPicked] = useState<Payer | null>(closing?.payer_name
    ? { key: closing.payer_key, name: closing.payer_name, type: closing.payer_type } : null);
  const [result, setResult] = useState<{ term: string; rows: Payer[]; error: boolean }>();
  const term = query.trim().replace(/\s+/g, ' ');
  useEffect(() => {
    if (picked || term.length < 2) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const { data, error } = await client.rpc('runtut_partner_deals', { w: workspace, action: 'payers', payload: { query: term } })
            .returns<Payer[]>().abortSignal(abort.signal);
          if (!abort.signal.aborted) setResult({ term, rows: (data ?? []) as Payer[], error: Boolean(error) });
        } catch { if (!abort.signal.aborted) setResult({ term, rows: [], error: true }); }
      })();
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [client, workspace, term, picked]);
  const ready = !picked && term.length >= 2 && result?.term === term ? result : null;
  const exact = ready?.rows.some(row => row.name.replace(/\s+/g, ' ').toLowerCase() === term.toLowerCase());
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!picked) return;
    onSubmit({ ...Object.fromEntries(new FormData(event.currentTarget)), payer_name: picked.name });
  }
  return <form ref={formRef} className="work-form" aria-label="Data closing" onSubmit={submit}>
    <h3 className="font-semibold work-wide">Data closing untuk CRM Penjamin</h3>
    {error && <p role="alert" className="rt-notice work-wide" data-tone="danger">{error}</p>}
    {picked ? <div className="work-wide rt-notice space-y-2">
      <p>Penjamin: <strong>{picked.name}</strong>{picked.key ? ` · ${picked.type}` : ' · belum terdaftar'}</p>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => { setQuery(picked.name); setPicked(null); }}>Ganti penjamin</Button>
    </div> : <div className="work-wide space-y-2">
      <label className="rt-label">Cari penjamin<input type="search" className="rt-input" value={query} maxLength={250} disabled={busy}
        placeholder="Ketik nama seperti di SIMRS" onChange={event => setQuery(event.target.value)} /></label>
      {ready?.error && <p role="alert" className="rt-notice" data-tone="danger">Pencarian gagal. Ubah kata kunci untuk mencoba lagi.</p>}
      {!!ready?.rows.length && <ul aria-label="Hasil pencarian penjamin" className="max-h-56 divide-y overflow-y-auto rounded-lg border border-line divide-line">
        {ready.rows.map(row => <li key={row.key ?? row.name}><button type="button" className="min-h-10 w-full px-3 py-2 text-left text-sm hover:bg-subtle"
          disabled={busy} onClick={() => setPicked(row)}><span className="block font-semibold">{row.name}</span>
          <span className="text-muted">{row.type ?? 'Ada di SIMRS, belum terdaftar di Runtut'}</span></button></li>)}</ul>}
      {ready && !ready.error && !exact && <div className="space-y-2 text-sm">
        <p>Tidak ada yang cocok? Pastikan ejaannya sama dengan nama yang akan dipakai di SIMRS.</p>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => setPicked({ key: null, name: term, type: null })}>Pakai “{term}” sebagai penjamin baru</Button></div>}
    </div>}
    {picked && <>
      {!picked.key && <label className="rt-label work-wide">Tipe penjamin<select className="rt-input" name="payer_type" required defaultValue={closing?.payer_type ?? ''} disabled={busy}>
        <option value="" disabled>Pilih tipe</option>{types.map(type => <option key={type}>{type}</option>)}</select></label>}
      <label className="rt-label">Jenis dokumen<select className="rt-input" name="contract_kind" defaultValue={closing?.contract_kind ?? 'PKS'} disabled={busy}>
        {['PKS', 'MoU', 'Perpanjangan', 'Adendum'].map(kind => <option key={kind}>{kind}</option>)}</select></label>
      <label className="rt-label">Nomor dokumen<input className="rt-input" name="contract_number" required maxLength={160} defaultValue={closing?.contract_number ?? ''} disabled={busy} /></label>
      <label className="rt-label">Berlaku mulai<input className="rt-input" name="contract_starts_on" type="date" required defaultValue={closing?.contract_starts_on ?? ''} disabled={busy} /></label>
      <label className="rt-label">Berlaku sampai<input className="rt-input" name="contract_ends_on" type="date" required defaultValue={closing?.contract_ends_on ?? ''} disabled={busy} /></label>
      <p className="text-sm text-muted work-wide">{registrar ? 'Setelah disimpan, kontrak, kontak, dan riwayat pipeline langsung masuk ke CRM Penjamin.'
        : 'Jika penjamin ini baru atau punya PIC lain, closing menunggu konfirmasi manager sebelum masuk CRM Penjamin.'}</p>
    </>}
    <div className="rt-actions work-wide">
      <Button type="submit" loading={busy} disabled={busy || !picked}>{registrar ? 'Simpan dan masukkan ke CRM' : 'Tandai menang'}</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Batal</Button>
    </div>
  </form>;
}
