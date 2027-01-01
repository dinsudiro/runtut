import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './components/affectui/button-clean';
import RowName from './components/RowName';

type Newborn = { id: number; patient_name: string; registration: string | null; admitted_on: string; discharged_on: string; doctor_name: string | null };
const pageSize = 25;
const numberFormat = new Intl.NumberFormat('id-ID');
const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' });

// Bayi rawat inap umum yang tersimpan sebelum aturan ibu BPJS mengenali format nama SIMRS. Hilang sendiri kalau sudah bersih.
export default function StrayNewborns({ client, workspace }: { client: SupabaseClient; workspace: string }) {
  const [rows, setRows] = useState<Newborn[]>([]);
  const [page, setPage] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void client.rpc('runtut_stray_newborns', { w: workspace, action: 'list' }).abortSignal(abort.signal).then((result) => {
      if (abort.signal.aborted) return;
      if (result.error) setError('Daftar bayi rawat inap gagal dimuat.');
      else { setRows(result.data as Newborn[]); setPage(0); }
    });
    return () => abort.abort();
  }, [client, workspace, reload]);

  async function remove() {
    setBusy(true); setError('');
    const result = await client.rpc('runtut_stray_newborns', { w: workspace, action: 'delete', ids: rows.map((row) => row.id) });
    setBusy(false); setConfirming(false);
    if (result.error) setError(result.error.code === 'PT409' ? result.error.message : 'Gagal menghapus. Belum ada data yang dihapus.');
    else setStatus(`${numberFormat.format(Number(result.data))} kunjungan bayi dihapus.`);
    setReload((count) => count + 1);
  }

  if (!rows.length && !status && !error) return null;
  const pages = Math.ceil(rows.length / pageSize);
  return <section className="rt-card space-y-3" aria-label="Rapikan bayi rawat inap">
    <h2 className="font-semibold">Rapikan bayi rawat inap</h2>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    {rows.length > 0 && <>
      <p>{numberFormat.format(rows.length)} bayi rawat inap berpenjamin umum tersimpan tanpa pendapatan, dan ibunya tidak ada di Runtut. Kemungkinan besar penjamin ibunya BPJS.</p>
      {confirming ? <div className="rt-notice space-y-2" data-tone="danger">
        <p>Hapus permanen {numberFormat.format(rows.length)} kunjungan bayi ini? Data tidak bisa dikembalikan, kecuali diimpor ulang dari SIMRS.</p>
        <div className="rt-actions"><Button type="button" variant="destructive" loading={busy} disabled={busy} onClick={() => void remove()}>Hapus permanen</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Batal</Button></div>
      </div> : <Button type="button" variant="secondary" onClick={() => { setStatus(''); setError(''); setConfirming(true); }}>Hapus {numberFormat.format(rows.length)} bayi</Button>}
      <details className="rounded border border-line p-3">
        <summary className="cursor-pointer">Lihat daftarnya</summary>
        <div className="rt-table-wrap rt-cards mt-3" role="region" aria-label="Daftar bayi rawat inap" tabIndex={0}>
          <table className="rt-table">
            <thead><tr>{['Pasien', 'Registrasi', 'Tanggal masuk', 'Tanggal keluar', 'Dokter'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{rows.slice(page * pageSize, (page + 1) * pageSize).map((row) => <tr key={row.id}>
              <th scope="row"><RowName>{row.patient_name}</RowName></th>
              <td data-label="Registrasi">{row.registration ?? '—'}</td>
              <td data-label="Tanggal masuk">{dateFormat.format(new Date(row.admitted_on))}</td>
              <td data-label="Tanggal keluar">{dateFormat.format(new Date(row.discharged_on))}</td>
              <td data-label="Dokter">{row.doctor_name ?? '—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {pages > 1 && <nav aria-label="Halaman bayi rawat inap" className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="secondary" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
          <span>{page + 1} / {pages}</span>
          <Button variant="secondary" type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Berikutnya</Button>
        </nav>}
      </details>
    </>}
  </section>;
}
