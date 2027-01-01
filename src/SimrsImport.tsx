import RowName from './components/RowName';
import { Upload } from 'lucide-react';
import { Button } from './components/affectui/button-clean';
import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

const ummiWorkspaceId = '4731e646-f571-4b2b-a8be-744ebd93cb25';
const excludedPayers = new Set([
  'bpjs', 'bpjs kesehatan', 'bpjs kesehatan kota bogor', 'bpjs obat kronis 23 hari', 'bpjs thalasemia', 'pro bpjs 1', 'pro bpjs 2', 'pro bpjs 3', 'rencana bpjs',
]);

const fields = [
  ['registration', 'Registrasi', 'No.Reg', true],
  ['mrn', 'Nomor RM', 'No.RM', false],
  ['patient_name', 'Nama pasien', 'Nama Pasien', true],
  ['admitted_on', 'Tanggal masuk', 'Tanggal Masuk', true],
  ['discharged_on', 'Tanggal keluar', 'Tanggal Keluar', true],
  ['unit', 'Unit', 'UNIT', true],
  ['payer_name', 'Penjamin', 'Penjamin', true],
  ['payer_group', 'Group / mitra asal (opsional)', 'Group', false],
  ['doctor_name', 'Nama dokter', 'Nama Dokter', false],
  ['insurance', 'Total asuransi', 'Total Asuransi', false],
  ['billing', 'Total billing', 'Total Billing', false],
  ['mother_registration', 'Registrasi ibu (untuk bayi By Ny)', 'No.Reg Ibu', false],
] as const;
type Field = typeof fields[number][0];
type Mapping = Record<Field, number>;
type Source = { headers: string[]; rows: string[][] };
type Visit = {
  registration: string; mrn: string | null; patient_name: string;
  admitted_on: string; discharged_on: string; unit: string;
  payer_name: string; payer_group: string | null; doctor_name: string | null; revenue: string | null;
};
type Issue = { row: number; reason: string };
type GroupFill = { registration: string; payer_group: string };
type ImportRow = Visit & { sourceRow: number };
type Preview = { rows: ImportRow[]; errors: number; fileDuplicates: number; serverDuplicates: number; excluded: number; motherReview: number; grouped: number; fills: GroupFill[]; fillable: number; notes: Issue[] };
type SavedResult = { inserted: number; filled: number; duplicates: number; excluded: number; confirmed: number; attempted: number };
const numberFormat = new Intl.NumberFormat('id-ID');
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

async function readSimrs(file: File): Promise<Source> {
  if (file.size > 80 * 1024 * 1024) throw new Error('Ukuran file maksimal 80 MB.');
  const html = await file.text();
  const decoder = document.createElement('textarea');
  const text = (value: string) => value.replace(/<[^>]*>/g, '')
    .replace(/&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);/gi, (entity) => {
      decoder.innerHTML = entity;
      return decoder.value;
    }).trim();
  let headers: string[] = [];
  const rows: string[][] = [];
  for (const match of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
    const cells = Array.from(match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi), (m) => text(m[1]));
    if (!headers.length) {
      if (['noreg','namapasien','tanggalmasuk','tanggalkeluar'].every((name) => cells.some((c) => normalize(c) === name))) headers = cells;
      continue;
    }
    if (cells.length === headers.length && cells.some(Boolean)) rows.push(cells);
    else if (cells.length && cells.some(Boolean) && !/^(?:grand\s+)?(?:total|jumlah)\b/i.test(cells[0]) &&
      !/^&nbsp;$/i.test(cells[0]) && cells.length > 3) rows.push(cells);
    if (rows.length && rows.length % 1000 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (!headers.length || !rows.length) throw new Error('Tabel SIMRS tidak ditemukan. Pilih ekspor XLS rekap pasien perusahaan.');
  return { headers, rows };
}

const months = [
  ['jan'], ['feb'], ['mar'], ['apr'], ['mei','may'], ['jun'], ['jul'],
  ['agu','ags','aug'], ['sep'], ['okt','oct'], ['nov','nop'], ['des','dec'],
];

function parseDate(value: string) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const local = /^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i.exec(value);
  const y = Number(iso?.[1] ?? local?.[3]);
  const m = iso ? Number(iso[2]) : months.findIndex((names) => names.includes(local?.[2].slice(0, 3).toLowerCase() ?? '')) + 1;
  const d = Number(iso?.[3] ?? local?.[1]);
  if (!y || !m || !d || y < 1900 || y > 9999) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}

function amount(value: string) {
  if (!value) return null;
  if (!/^-?\d{1,16}(?:\.\d{1,2})?$/.test(value)) throw new Error('Format pendapatan tidak valid');
  return Number(value) === 0 ? null : value;
}

// Group boleh kosong. Isi seperti "-" atau "none" juga dianggap kosong, dan tidak pernah menggagalkan baris.
const groupName = (value: string) => /[\p{L}\p{N}]/u.test(value) && !['none', 'null', 'na'].includes(normalize(value)) ? value.trim().replace(/\s+/g, ' ').slice(0, 200) : null;

const payerKey = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const registrationKey = (value: string) => value.trim().toLowerCase();
const newbornName = /^by\.?\s+ny(?:[.\s]|$)/i;

function validate(source: Source, mapping: Mapping, workspace: string): Preview {
  const preview: Preview = { rows: [], errors: 0, fileDuplicates: 0, serverDuplicates: 0, excluded: 0, motherReview: 0, grouped: 0, fills: [], fillable: 0, notes: [] };
  const seen = new Set<string>();
  const visitsByRegistration = new Map<string, string[][]>();
  if (workspace === ummiWorkspaceId && mapping.mother_registration >= 0) {
    for (const row of source.rows) {
      const key = registrationKey(row[mapping.registration] ?? '');
      if (!key) continue;
      const matches = visitsByRegistration.get(key);
      if (matches) matches.push(row);
      else visitsByRegistration.set(key, [row]);
    }
  }
  source.rows.forEach((row, i) => {
    const get = (key: Field) => row[mapping[key]] ?? '';
    const payer_name = get('payer_name');
    if (workspace === ummiWorkspaceId && excludedPayers.has(payerKey(payer_name))) {
      preview.excluded += 1;
      preview.notes.push({ row: i + 1, reason: 'Penjamin dikecualikan dari impor SIMRS' });
      return;
    }
    if (workspace === ummiWorkspaceId && newbornName.test(get('patient_name'))) {
      const matches = visitsByRegistration.get(registrationKey(get('mother_registration')));
      const mother = matches?.length === 1 ? matches[0] : undefined;
      const maternalPayer = payerKey(mother?.[mapping.payer_name] ?? '');
      const maternalName = mother?.[mapping.patient_name] ?? '';
      const maternalAdmit = parseDate(mother?.[mapping.admitted_on] ?? '');
      const maternalDischarge = parseDate(mother?.[mapping.discharged_on] ?? '');
      const babyAdmit = parseDate(get('admitted_on'));
      const isMatched = mother !== row && maternalName && !newbornName.test(maternalName) &&
        normalize(mother?.[mapping.unit] ?? '') === 'rawatinap' &&
        maternalPayer && maternalAdmit && maternalDischarge && babyAdmit &&
        maternalAdmit <= babyAdmit && babyAdmit <= maternalDischarge;
      if (!isMatched) {
        preview.motherReview += 1;
        preview.notes.push({ row: i + 1, reason: 'Perlu cek penjamin ibu: registrasi rawat inap persalinan belum cocok' });
        return;
      }
      if (excludedPayers.has(maternalPayer)) {
        preview.excluded += 1;
        preview.notes.push({ row: i + 1, reason: 'Bayi By Ny dikecualikan: penjamin persalinan ibu BPJS' });
        return;
      }
    }
    try {
      const registration = get('registration'), patient_name = get('patient_name');
      const admitted_on = parseDate(get('admitted_on')), discharged_on = parseDate(get('discharged_on'));
      if (!registration || !patient_name) throw new Error('Nama pasien dan nomor registrasi wajib diisi');
      const unit = get('unit'), doctor_name = get('doctor_name');
      if (!unit || !payer_name) {
        const missing = [[unit, 'Unit'], [payer_name, 'Penjamin']]
          .filter(([value]) => !value).map(([, label]) => label);
        throw new Error('Kolom wajib kosong: ' + missing.join(', '));
      }
      if (!admitted_on || !discharged_on || discharged_on < admitted_on) throw new Error('Tanggal kunjungan tidak valid');
      if (patient_name.length > 200 || doctor_name.length > 200 || (['registration','mrn','unit','payer_name'] as const).some((key) => get(key).length > 120)) {
        throw new Error('Isi kolom melebihi panjang yang diizinkan');
      }
      const insurance = amount(get('insurance')), billing = amount(get('billing'));
      if (!doctor_name && insurance === null && billing === null) throw new Error('Nama dokter kosong dan tidak ada nominal billing atau asuransi');
      const key = registration.toLowerCase();
      if (seen.has(key)) {
        preview.fileDuplicates += 1;
        preview.notes.push({ row: i + 1, reason: 'Duplikat registrasi di file' });
        return;
      }
      seen.add(key);
      preview.rows.push({ sourceRow: i + 1, registration, patient_name, admitted_on, discharged_on,
        mrn: get('mrn') || null, unit, payer_name, payer_group: groupName(get('payer_group')), doctor_name: doctor_name || null,
        revenue: insurance ?? billing });
    } catch (error) {
      preview.errors += 1;
      preview.notes.push({ row: i + 1, reason: (error as Error).message });
    }
  });
  return preview;
}

export default function SimrsImport({ client, workspace }: {
  client: SupabaseClient; workspace: string;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [saved, setSaved] = useState<SavedResult | null>(null);
  const [issuePage, setIssuePage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function load(file: File) {
    setBusy(true); setSource(null); setMapping(null); setPreview(null); setSaved(null); setIssuePage(0); setStatus('Membaca file…'); setError('');
    try {
      const result = await readSimrs(file);
      setSource(result);
      setMapping(Object.fromEntries(fields.map(([key,, label]) => [
        key, result.headers.findIndex((h) => normalize(h) === normalize(label)),
      ])) as Mapping);
      setStatus(`${numberFormat.format(result.rows.length)} baris terbaca.`);
    } catch (e) {
      setStatus(''); setError((e as Error).message);
    } finally { setBusy(false); }
  }

  // Kunjungan yang sudah tersimpan hanya dilengkapi Group-nya bila masih kosong.
  async function fillGroups(items: GroupFill[], save: boolean, signal: AbortSignal) {
    let total = 0;
    for (let i = 0; i < items.length; i += 2000) {
      const response = await client.rpc('runtut_partners', { w: workspace, action: 'fill', payload: { save, items: items.slice(i, i + 2000) } }).abortSignal(signal);
      if (response.error) throw Error('fill groups');
      total += Number(response.data);
    }
    return total;
  }

  async function check() {
    if (!source || !mapping || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true); setPreview(null); setSaved(null); setIssuePage(0); setError(''); setStatus('Memvalidasi dan mengecek duplikat…');
    try {
      const result = validate(source, mapping, workspace);
      const duplicates = new Set<string>();
      const keys = result.rows.map(({ registration }) => registration);
      for (let i = 0; i < keys.length; i += 8000) {
        const chunks = [0, 2000, 4000, 6000].map((offset) => keys.slice(i + offset, i + offset + 2000)).filter((chunk) => chunk.length);
        await Promise.all(chunks.map(async (chunk) => {
          const response = await client.rpc('hospitalops_patient_import_v2', {
            target_workspace: workspace, records: chunk, save_rows: false,
          }).abortSignal(abort.signal).returns<{ duplicates: string[] }>();
          if (response.error || !response.data) throw Error('duplicate check');
          response.data.duplicates.forEach((key) => duplicates.add(key));
        }));
        setStatus(`Duplikat diperiksa ${numberFormat.format(Math.min(i + 8000, keys.length))} / ${numberFormat.format(keys.length)}.`);
      }
      const fills: GroupFill[] = [];
      result.rows = result.rows.filter(({ registration, sourceRow, payer_group }) => {
        if (!duplicates.has(registration.toLowerCase())) return true;
        if (payer_group) fills.push({ registration, payer_group });
        result.notes.push({ row: sourceRow, reason: 'Registrasi sudah ada di workspace' });
        return false;
      });
      result.notes.sort((a, b) => a.row - b.row);
      result.serverDuplicates = duplicates.size;
      result.grouped = result.rows.filter(row => row.payer_group).length;
      result.fills = fills;
      if (fills.length) result.fillable = await fillGroups(fills, false, abort.signal);
      setPreview(result); setStatus('Pratinjau siap.');
    } catch {
      abort.abort(); setStatus(''); setError('Cek duplikat gagal. Coba periksa lagi.');
    } finally { controller.current = null; setBusy(false); }
  }

  async function save() {
    if (!preview || !(preview.rows.length || preview.fillable) || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true); setError('');
    let inserted = 0, duplicates = 0, excluded = 0, checked = 0, filled = 0;
    try {
      for (let i = 0; i < preview.rows.length; i += 1000) {
        setStatus(`Menyimpan ${numberFormat.format(checked)} / ${numberFormat.format(preview.rows.length)}…`);
        const chunk = preview.rows.slice(i, i + 1000).map(({ sourceRow: _sourceRow, ...visit }) => visit);
        const response = await client.rpc('hospitalops_patient_import_v2', {
          target_workspace: workspace, records: chunk, save_rows: true,
        }).abortSignal(abort.signal).returns<{ inserted: number; duplicates: number; excluded?: number }>();
        if (response.error || !response.data) throw Error('save failed');
        inserted += response.data.inserted; duplicates += response.data.duplicates; excluded += response.data.excluded ?? 0; checked += chunk.length;
      }
      if (preview.fillable) {
        setStatus('Melengkapi Group pada kunjungan lama…');
        filled = await fillGroups(preview.fills, true, abort.signal);
      }
      setStatus(`${numberFormat.format(inserted)} kunjungan disimpan. ${numberFormat.format(duplicates)} duplikat baru dilewati.${filled ? ` ${numberFormat.format(filled)} kunjungan lama dilengkapi Group-nya.` : ''}`);
    } catch {
      setStatus('');
      setError('Impor terhenti. Periksa lagi sebelum melanjutkan. Baris yang sudah tersimpan akan dilewati.');
    } finally {
      setSaved({ inserted, filled, duplicates, excluded, confirmed: checked, attempted: preview.rows.length });
      controller.current = null; setBusy(false);
    }
  }

  const missing = mapping && fields.some(([key,,, required]) => required && mapping[key] < 0);
  return <section className="rounded-lg border border-line p-3" aria-label="Impor Excel SIMRS">
    <div className="space-y-4">
      <section className="rt-card space-y-2">
        <h2 className="font-semibold">1. Pilih file</h2>
        <label className="rt-label rounded-lg border border-dashed border-control p-4">
          <span className="rt-actions"><Upload size={16} aria-hidden="true" />File ekspor XLS rekap pasien perusahaan</span>
        <input className="mt-1 block w-full" type="file" accept=".xls" disabled={busy}
          onChange={(event) => { const file = event.target.files?.[0]; if (file) void load(file); }} />
        </label>
      </section>
      {source && mapping && <section className="rt-card space-y-3">
        <h2 className="font-semibold">2. Cocokkan kolom</h2>
        <div className="grid gap-2 sm:grid-cols-2">
        {fields.map(([key, label,, required]) => <label key={key} className="block">
          {label}{required && ' (wajib)'}
          <select className="rt-input mt-1 block w-full" value={mapping[key]} disabled={busy}
            onChange={(event) => { setMapping({ ...mapping, [key]: Number(event.target.value) }); setPreview(null); setSaved(null); setIssuePage(0); setStatus(''); }}>
            <option value={-1}>Pilih kolom</option>
            {source.headers.map((header, i) => <option key={i} value={i}>{header}</option>)}
          </select>
        </label>)}
        </div>
        <p className="text-muted">Group berisi perusahaan atau mitra asal pasien. Kolom ini opsional, dan baris yang kosong tetap diimpor.</p>
        {workspace === ummiWorkspaceId && <p className="text-muted">
          Untuk bayi By Ny, petakan kolom registrasi persalinan ibu bila tersedia. Baris rawat inap ibu harus ada di file yang sama.
        </p>}
        <Button variant={preview ? 'secondary' : 'primary'} type="button" disabled={busy || Boolean(missing)} onClick={check}>Validasi dan cek duplikat</Button>
      </section>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      {preview && <section className="rt-card space-y-3">
        <h2 className="font-semibold">3. Periksa dan simpan</h2>
        <dl className="simrs-summary">
          {([
            ['Siap disimpan', preview.rows.length, 'success'], ['Dikecualikan karena penjamin', preview.excluded, 'neutral'],
            ['Perlu cek penjamin ibu', preview.motherReview, 'neutral'],
            ['Tidak valid', preview.errors, preview.errors ? 'danger' : 'neutral'], ['Duplikat file', preview.fileDuplicates, 'neutral'],
            ['Sudah ada', preview.serverDuplicates, 'neutral'],
            ...(mapping && mapping.payer_group >= 0 ? [['Baris baru dengan Group', preview.grouped, 'neutral'], ['Data lama dilengkapi Group', preview.fillable, preview.fillable ? 'success' : 'neutral']] as const : []),
          ] as const).map(([label, count, tone]) => <div className="rt-notice" data-tone={tone} key={label}>
            <dt>{label}</dt><dd>{numberFormat.format(count)}</dd>
          </div>)}
        </dl>
        {saved && <p>
          {numberFormat.format(saved.inserted)} tersimpan · {numberFormat.format(saved.filled)} data lama dilengkapi Group · {numberFormat.format(saved.duplicates)} duplikat saat simpan · {numberFormat.format(saved.excluded)} dikecualikan saat simpan · {numberFormat.format(saved.attempted - saved.confirmed)} belum terkonfirmasi
        </p>}
        {preview.notes.length > 0 && <details className="rounded border p-3 border-line">
          <summary className="cursor-pointer">Rincian {numberFormat.format(preview.notes.length)} baris dilewati</summary>
          <ol className="mt-2 space-y-1">
            {preview.notes.slice(issuePage * 25, (issuePage + 1) * 25).map(({ row, reason }) =>
              <li key={row}>Baris data {numberFormat.format(row)} · {reason}</li>)}
          </ol>
          {preview.notes.length > 25 && <nav aria-label="Halaman rincian impor" className="mt-2 flex flex-wrap items-center gap-2">
            <Button variant="secondary" type="button" disabled={issuePage === 0} onClick={() => setIssuePage((page) => page - 1)}>Sebelumnya</Button>
            <span>{issuePage + 1} / {Math.ceil(preview.notes.length / 25)}</span>
            <Button variant="secondary" type="button" disabled={(issuePage + 1) * 25 >= preview.notes.length} onClick={() => setIssuePage((page) => page + 1)}>Berikutnya</Button>
          </nav>}
        </details>}
        {!saved && preview.rows.length > 0 && <div className="rt-table-wrap rt-cards" role="region" aria-label="Pratinjau impor" tabIndex={0}>
          <table className="rt-table">
            <thead><tr>{['Pasien', 'Registrasi', 'Tanggal keluar', 'Unit', 'Penjamin', 'Group', 'Dokter', 'Pendapatan'].map(label =>
              <th key={label} scope="col" className={label === 'Pendapatan' ? 'rt-num' : undefined}>{label}</th>)}</tr></thead>
            <tbody>{preview.rows.slice(0, 5).map(row => <tr key={row.registration}>
              <th scope="row"><RowName>{row.patient_name}</RowName></th><td data-label="Registrasi">{row.registration}</td><td data-label="Tanggal keluar">{row.discharged_on}</td>
              <td data-label="Unit">{row.unit}</td><td data-label="Penjamin">{row.payer_name}</td><td data-label="Group">{row.payer_group ?? '—'}</td><td data-label="Dokter">{row.doctor_name ?? '—'}</td>
              <td className="rt-num" data-label="Pendapatan">{row.revenue === null ? '—' : 'Rp ' + numberFormat.format(Number(row.revenue))}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {!saved && <Button variant="primary" type="button" disabled={busy || !(preview.rows.length || preview.fillable)} onClick={save}>
          {preview.rows.length || !preview.fillable ? `Simpan ${numberFormat.format(preview.rows.length)} kunjungan valid` : `Lengkapi Group ${numberFormat.format(preview.fillable)} kunjungan lama`}
        </Button>}
      </section>}
    </div>
  </section>;
}
