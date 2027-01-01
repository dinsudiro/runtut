import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './components/affectui/button-clean';
import RowName from './components/RowName';

type Row = { id: number; patient_name: string; registration: string | null; admitted_on: string; discharged_on: string; doctor_name?: string | null; payer_name?: string; revenue?: number | null };
const pageSize = 25;
const numberFormat = new Intl.NumberFormat('id-ID');
const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'UTC' });

const kinds = {
  newborns: {
    rpc: 'runtut_stray_newborns', title: 'Rapikan bayi rawat inap', noun: 'bayi', visits: 'kunjungan bayi', column: 'Dokter',
    about: (rows: Row[]) => `${numberFormat.format(rows.length)} bayi rawat inap berpenjamin umum tersimpan tanpa pendapatan, dan ibunya tidak ada di Runtut. Kemungkinan besar penjamin ibunya BPJS.`,
    warning: () => 'Data tidak bisa dikembalikan, kecuali diimpor ulang dari SIMRS.',
  },
  excluded: {
    rpc: 'runtut_excluded_visits', title: 'Rapikan penjamin yang dikecualikan', noun: 'kunjungan', visits: 'kunjungan', column: 'Penjamin',
    about: (rows: Row[]) => `${numberFormat.format(rows.length)} kunjungan ${[...new Set(rows.map((row) => row.payer_name))].join(', ')} senilai ${money(total(rows))} tersimpan sebelum penjaminnya dikecualikan dari impor.`,
    warning: (rows: Row[]) => `Total pendapatan berkurang ${money(total(rows))}. Data tidak bisa dikembalikan.`,
  },
} as const;
const money = (value: number) => `Rp ${numberFormat.format(value)}`;
const total = (rows: Row[]) => rows.reduce((sum, row) => sum + Number(row.revenue ?? 0), 0);

// Kunjungan lama yang tidak akan lolos aturan impor sekarang. Hilang sendiri kalau sudah bersih.
export default function StoredCleanup({ client, workspace, kind }: { client: SupabaseClient; workspace: string; kind: keyof typeof kinds }) {
  const { rpc, title, noun, visits, column, about, warning } = kinds[kind];
  const [rows, setRows] = useState<Row[]>([]);
  const [page, setPage] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void client.rpc(rpc, { w: workspace, action: 'list' }).abortSignal(abort.signal).then((result) => {
      if (abort.signal.aborted) return;
      if (result.error) setError(`Daftar ${noun} untuk dirapikan gagal dimuat.`);
      else { setRows(result.data as Row[]); setPage(0); }
    });
    return () => abort.abort();
  }, [client, workspace, rpc, reload]);

  async function remove() {
    setBusy(true); setError('');
    const result = await client.rpc(rpc, { w: workspace, action: 'delete', ids: rows.map((row) => row.id) });
    setBusy(false); setConfirming(false);
    if (result.error) setError(result.error.code === 'PT409' ? result.error.message : 'Gagal menghapus. Belum ada data yang dihapus.');
    else setStatus(`${numberFormat.format(Number(result.data))} ${visits} dihapus.`);
    setReload((count) => count + 1);
  }

  if (!rows.length && !status && !error) return null;
  const pages = Math.ceil(rows.length / pageSize);
  return <section className="rt-card space-y-3" aria-label={title}>
    <h2 className="font-semibold">{title}</h2>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    {rows.length > 0 && <>
      <p>{about(rows)}</p>
      {confirming ? <div className="rt-notice space-y-2" data-tone="danger">
        <p>Hapus permanen {numberFormat.format(rows.length)} {visits} ini? {warning(rows)}</p>
        <div className="rt-actions"><Button type="button" variant="destructive" loading={busy} disabled={busy} onClick={() => void remove()}>Hapus permanen</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Batal</Button></div>
      </div> : <Button type="button" variant="secondary" onClick={() => { setStatus(''); setError(''); setConfirming(true); }}>Hapus {numberFormat.format(rows.length)} {noun}</Button>}
      <details className="rounded border border-line p-3">
        <summary className="cursor-pointer">Lihat daftarnya</summary>
        <div className="rt-table-wrap rt-cards mt-3" role="region" aria-label={`Daftar: ${title}`} tabIndex={0}>
          <table className="rt-table">
            <thead><tr>{['Pasien', 'Registrasi', 'Tanggal masuk', 'Tanggal keluar', column].map((label) => <th key={label} scope="col">{label}</th>)}{kind === 'excluded' && <th scope="col" className="rt-num">Pendapatan</th>}</tr></thead>
            <tbody>{rows.slice(page * pageSize, (page + 1) * pageSize).map((row) => <tr key={row.id}>
              <th scope="row"><RowName>{row.patient_name}</RowName></th>
              <td data-label="Registrasi">{row.registration ?? '—'}</td>
              <td data-label="Tanggal masuk">{dateFormat.format(new Date(row.admitted_on))}</td>
              <td data-label="Tanggal keluar">{dateFormat.format(new Date(row.discharged_on))}</td>
              <td data-label={column}>{row.payer_name ?? row.doctor_name ?? '—'}</td>
              {kind === 'excluded' && <td data-label="Pendapatan" className="rt-num">{row.revenue == null ? '—' : money(Number(row.revenue))}</td>}
            </tr>)}</tbody>
          </table>
        </div>
        {pages > 1 && <nav aria-label={`Halaman: ${title}`} className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="secondary" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
          <span>{page + 1} / {pages}</span>
          <Button variant="secondary" type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Berikutnya</Button>
        </nav>}
      </details>
    </>}
  </section>;
}
