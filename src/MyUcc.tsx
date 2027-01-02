import { useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import LoadingRows from './components/LoadingRows';
import RowName from './components/RowName';
import { Badge } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import { useReferenceEditor } from './components/useReferenceEditor';
import { showDate, useWork } from './useWork';
import './work.css';

type Data = {
  direct: boolean; items: { id: string; name: string; visits: number; last_on: string | null }[];
  requests: { id: string; name: string; status: 'pending' | 'rejected' }[];
};

export default function MyUcc({ client, workspace, readOnly = false }: { client: SupabaseClient; workspace: string; readOnly?: boolean }) {
  const { data, loadError, reload, busy, error, message, run, clear } = useWork<Data>(client, 'runtut_my_ucc', workspace);
  const editor = useReferenceEditor();
  const [query, setQuery] = useState('');
  if (!data) return loadError
    ? <p role="alert" className="rt-notice" data-tone="danger">Teman UCC gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat Teman UCC…" />;
  const rows = data.items.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await run('add', Object.fromEntries(new FormData(event.currentTarget)), data?.direct ? 'Teman UCC ditambahkan.' : 'Teman UCC diajukan ke manager.')) editor.close(true);
  }
  return <div className="space-y-4">
    {!readOnly && <div className="rt-actions"><Button ref={editor.addButtonRef} type="button" onClick={() => { clear(); editor.show(); }}>{data.direct ? 'Tambah Teman UCC' : 'Ajukan Teman UCC'}</Button></div>}
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && !editor.open && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    {editor.open && <form ref={editor.formRef} className="rt-card space-y-3" aria-label="Teman UCC baru" onSubmit={event => void submit(event)}>
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      <label className="rt-label">Nama Teman Ummi Care Club<input className="rt-input" name="name" required maxLength={200} disabled={busy} /></label>
      <p className="text-sm text-muted">{data.direct ? 'Nama ini langsung masuk daftar yang dikelola sendiri.' : 'Setelah disetujui manager, pengaju menjadi PIC-nya.'}</p>
      <div className="rt-actions"><Button type="submit" loading={busy} disabled={busy}>{data.direct ? 'Simpan' : 'Ajukan'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); editor.close(); }}>Batal</Button></div>
    </form>}
    {data.requests.length > 0 && <section className="rt-card space-y-3" aria-label="Pengajuan saya"><h2 className="font-semibold">Pengajuan saya</h2>
      <ul className="divide-y divide-line">{data.requests.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="min-w-0 font-semibold">{item.name}</span>
        <span className="rt-actions"><Badge size="md" dot tone={item.status === 'pending' ? 'warning' : 'danger'}>{item.status === 'pending' ? 'Menunggu persetujuan' : 'Ditolak'}</Badge>
          {!readOnly && item.status === 'pending' && <Button type="button" variant="ghost" disabled={busy} aria-label={`Batalkan pengajuan ${item.name}`}
            onClick={() => void run('cancel', { id: item.id }, 'Pengajuan dibatalkan.')}>Batalkan</Button>}</span>
      </li>)}</ul></section>}
    {data.items.length > 0 && <label className="rt-label">Cari Teman UCC<input type="search" className="rt-input" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} /></label>}
    {loadError && <p role="alert" className="rt-notice" data-tone="danger">Daftar terbaru gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>}
    {rows.length === 0 ? <p className="rt-empty">{data.items.length ? 'Tidak ada nama yang cocok.' : 'Belum ada Teman UCC yang dikelola.'}</p>
      : <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Teman UCC yang dikelola"><table className="rt-table">
        <thead><tr><th scope="col">Teman UCC</th><th scope="col" className="rt-num">Kunjungan dirujuk</th><th scope="col">Kunjungan terakhir</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}><th scope="row"><RowName>{row.name}</RowName></th>
          <td className="rt-num" data-label="Kunjungan dirujuk">{row.visits}</td><td data-label="Kunjungan terakhir">{showDate(row.last_on)}</td></tr>)}</tbody></table></div>}
  </div>;
}
