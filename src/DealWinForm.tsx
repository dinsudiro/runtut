import { useState, type FormEvent, type RefObject } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import PartySearch, { PayerPicker } from './components/PartySearch';
import { Button } from './components/affectui/button-clean';

export type Closing = {
  partner_name: string | null; payers: string[]; contract_kind: string | null; contract_number: string | null;
  contract_starts_on: string | null; contract_ends_on: string | null;
};

// PKS tercatat atas nama mitra. Penjamin adalah pihak yang membayar, dan boleh berbeda dari mitranya.
export default function DealWinForm({ client, workspace, name, closing, registrar, busy, error, formRef, onSubmit, onCancel }: {
  client: SupabaseClient; workspace: string; name: string; closing?: Closing; registrar: boolean; busy: boolean; error: string;
  formRef?: RefObject<HTMLFormElement>; onSubmit: (fields: Record<string, unknown>) => void; onCancel: () => void;
}) {
  const [partner, setPartner] = useState<string | null>(closing?.partner_name ?? null);
  const [search, setSearch] = useState(name);
  const [payers, setPayers] = useState<string[]>(closing?.payers ?? []);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!partner || !payers.length) return;
    onSubmit({ ...Object.fromEntries(new FormData(event.currentTarget)), partner_name: partner, payers });
  }
  return <form ref={formRef} className="work-form" aria-label="Data closing" onSubmit={submit}>
    <h3 className="font-semibold work-wide">Data closing untuk CRM</h3>
    {error && <p role="alert" className="rt-notice work-wide" data-tone="danger">{error}</p>}
    <fieldset className="work-wide space-y-2"><legend className="mb-1 font-semibold">1. Mitra yang tanda tangan</legend>
      {partner ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-1"><span className="min-w-0 break-words text-sm font-semibold">{partner}</span>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { setSearch(partner); setPartner(null); }}>Ganti mitra</Button></div>
        : <PartySearch client={client} workspace={workspace} action="partners" label="Cari mitra" initial={search} busy={busy} placeholder="Misalnya Club Bola Bogor"
          hint={row => row.pic_name ? `Sudah ada di CRM · PIC ${row.pic_name}` : 'Sudah ada di CRM'} newLabel={value => `Pakai “${value}” sebagai mitra baru`} onPick={value => setPartner(value)} />}
    </fieldset>
    <fieldset className="work-wide space-y-2"><legend className="mb-1 font-semibold">2. Penjamin pembayaran</legend>
      <p className="text-sm text-muted">Siapa yang membayar tagihan pasiennya. Boleh lebih dari satu, dan boleh sama dengan mitranya.</p>
      <PayerPicker client={client} workspace={workspace} value={payers} busy={busy} onChange={setPayers} /></fieldset>
    <h4 className="font-semibold work-wide">3. Dokumen kerja sama</h4>
    <label className="rt-label">Jenis dokumen<select className="rt-input" name="contract_kind" defaultValue={closing?.contract_kind ?? 'PKS'} disabled={busy}>
      {['PKS', 'MoU', 'Perpanjangan', 'Adendum'].map(kind => <option key={kind}>{kind}</option>)}</select></label>
    <label className="rt-label">Nomor dokumen<input className="rt-input" name="contract_number" required maxLength={160} defaultValue={closing?.contract_number ?? ''} disabled={busy} /></label>
    <label className="rt-label">Berlaku mulai<input className="rt-input" name="contract_starts_on" type="date" required defaultValue={closing?.contract_starts_on ?? ''} disabled={busy} /></label>
    <label className="rt-label">Berlaku sampai<input className="rt-input" name="contract_ends_on" type="date" required defaultValue={closing?.contract_ends_on ?? ''} disabled={busy} /></label>
    <p className="text-sm text-muted work-wide">{registrar ? 'Setelah disimpan, kontrak, kontak, dan riwayat pipeline langsung masuk ke CRM atas nama mitra.'
      : 'Jika mitranya baru atau punya PIC lain, closing menunggu konfirmasi manager sebelum masuk CRM.'}</p>
    <div className="rt-actions work-wide">
      <Button type="submit" loading={busy} disabled={busy || !partner || !payers.length}>{registrar ? 'Simpan dan masukkan ke CRM' : 'Tandai menang'}</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Batal</Button>
      {(!partner || !payers.length) && <p className="text-sm text-muted">{!partner ? 'Pilih mitranya dulu.' : 'Pilih minimal satu penjamin.'}</p>}
    </div>
  </form>;
}
