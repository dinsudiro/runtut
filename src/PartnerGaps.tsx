import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import LoadingRows from './components/LoadingRows';
import RowName from './components/RowName';
import { todayJakarta } from './components/WorkCalendar';
import { Button } from './components/affectui/button-clean';
import { showDate } from './useWork';

type Row = { id: string; patient_name: string; registration: string | null; payer_name: string | null; unit: string | null; discharged_on: string | null; payer_group: string | null };
type Found = { total: number; rows: Row[]; payers: { name: string; visits: number }[]; units: string[] };
type Filters = { from: string; to: string; payer: string; unit: string; query: string };
const count = new Intl.NumberFormat('id-ID');
const startOfPreviousMonth = () => {
  const [year, month] = todayJakarta().split('-').map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
};

// Pasien yang Group-nya kosong di SIMRS dipilih lalu diberi mitra sekaligus.
export default function PartnerGaps({ client, workspace, partners, onChanged }: {
  client: SupabaseClient; workspace: string; partners: { id: string; name: string }[]; onChanged: () => void;
}) {
  const [filters, setFilters] = useState<Filters>(() => ({ from: startOfPreviousMonth(), to: todayJakarta(), payer: '', unit: '', query: '' }));
  const [found, setFound] = useState<Found>();
  const [pending, setPending] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [partner, setPartner] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setPending(true); setPicked([]);
    void (async () => {
      try {
        const result = await client.rpc('runtut_partners', { w: workspace, action: 'patients', payload: filters }).returns<Found>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error || !result.data) setError('Daftar pasien gagal dimuat. Coba lagi.'); else { setFound(result.data as Found); setError(''); }
      } catch { if (!abort.signal.aborted) setError('Daftar pasien gagal dimuat. Coba lagi.'); }
      finally { if (!abort.signal.aborted) setPending(false); }
    })();
    return () => abort.abort();
  }, [client, workspace, filters, attempt]);
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage('');
    setFilters(Object.fromEntries(new FormData(event.currentTarget)) as Filters);
  }
  async function assign() {
    if (busy || !partner || !picked.length) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await client.rpc('runtut_partners', { w: workspace, action: 'assign', payload: { id: partner, visits: picked } });
      if (result.error) setError('Mitra gagal disimpan. Coba lagi.');
      else {
        setMessage(`${count.format(Number(result.data))} pasien masuk ke ${partners.find(item => item.id === partner)?.name ?? 'mitra'}.`);
        setAttempt(value => value + 1); onChanged();
      }
    } catch { setError('Mitra gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  const rows = found?.rows ?? [];
  return <div className="space-y-4">
    <p className="text-sm text-muted">Pilih pasien yang datang dari kerja sama, lalu tentukan mitranya. Pasien tanpa mitra boleh dibiarkan kosong.</p>
    <form className="rt-toolbar" onSubmit={search} aria-label="Saring pasien">
      <label className="rt-label rt-grow">Cari pasien<input type="search" className="rt-input" name="query" maxLength={120} placeholder="Nama, registrasi, atau Group" defaultValue={filters.query} /></label>
      <label className="rt-label">Keluar dari<input type="date" className="rt-input" name="from" required defaultValue={filters.from} /></label>
      <label className="rt-label">Sampai<input type="date" className="rt-input" name="to" required defaultValue={filters.to} /></label>
      <label className="rt-label">Penjamin<select className="rt-input" name="payer" defaultValue={filters.payer}><option value="">Semua penjamin</option>
        {found?.payers.map(item => <option key={item.name} value={item.name}>{item.name} ({count.format(item.visits)})</option>)}</select></label>
      <label className="rt-label">Unit<select className="rt-input" name="unit" defaultValue={filters.unit}><option value="">Semua unit</option>{found?.units.map(unit => <option key={unit}>{unit}</option>)}</select></label>
      <Button type="submit" variant="secondary" disabled={pending}>Tampilkan</Button>
    </form>
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error} <Button variant="secondary" onClick={() => setAttempt(value => value + 1)}>Muat ulang</Button></p>}
    {pending && !found && <LoadingRows label="Memuat pasien…" />}
    {found && (rows.length === 0 ? <p className="rt-empty">Tidak ada pasien tanpa mitra yang cocok.</p> : <>
      <div className="rt-toolbar">
        <label className="work-check"><input type="checkbox" disabled={busy || pending} checked={picked.length === rows.length} onChange={event => setPicked(event.target.checked ? rows.map(row => row.id) : [])} />Pilih semua yang tampil</label>
        <label className="rt-label rt-grow">Mitra<select className="rt-input" value={partner} disabled={busy || !partners.length} onChange={event => setPartner(event.target.value)}>
          <option value="">{partners.length ? 'Pilih mitra' : 'Tambah mitra dulu di Daftar mitra'}</option>{partners.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <Button type="button" loading={busy} disabled={busy || pending || !picked.length || !partner} onClick={() => void assign()}>Simpan{picked.length ? ` ${picked.length} pasien` : ''}</Button>
      </div>
      <p className="text-sm text-muted">{found.total > rows.length ? `Menampilkan ${rows.length} dari ${count.format(found.total)} pasien. Persempit saringan untuk melihat sisanya.` : `${count.format(found.total)} pasien.`}</p>
      <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Pasien tanpa mitra"><table className="rt-table">
        <thead><tr><th scope="col">Pasien</th><th scope="col">Penjamin</th><th scope="col">Unit</th><th scope="col">Tanggal keluar</th><th scope="col">Group SIMRS</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} data-selected={picked.includes(row.id) || undefined}>
          <th scope="row"><label className="work-check"><input type="checkbox" checked={picked.includes(row.id)} disabled={busy || pending}
            onChange={event => setPicked(event.target.checked ? [...picked, row.id] : picked.filter(id => id !== row.id))} /><span><RowName>{row.patient_name}</RowName>{row.registration && <small>{row.registration}</small>}</span></label></th>
          <td data-label="Penjamin">{row.payer_name ?? '—'}</td><td data-label="Unit">{row.unit ?? '—'}</td><td className="work-nowrap" data-label="Tanggal keluar">{showDate(row.discharged_on)}</td>
          <td data-label="Group SIMRS">{row.payer_group ?? '—'}</td></tr>)}</tbody></table></div>
    </>)}
  </div>;
}
