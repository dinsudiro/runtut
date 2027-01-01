import RowName from './components/RowName';
import StoredCleanup from './StoredCleanup';
import { Upload } from 'lucide-react';
import { Button } from './components/affectui/button-clean';
import { forwardRef, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

const ummiWorkspaceId = '4731e646-f571-4b2b-a8be-744ebd93cb25';
const excludedPayers = new Set([
  'bpjs', 'bpjs kesehatan', 'bpjs kesehatan kota bogor', 'bpjs obat kronis 23 hari', 'bpjs thalasemia', 'pro bpjs 1', 'pro bpjs 2', 'pro bpjs 3', 'rencana bpjs', 'ambulance bpjs',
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
type Listed = { row: number; reason?: string };
// Kotak ringkasan. Tiap kotak menyimpan nomor barisnya supaya bisa dibuka.
const groups = [
  ['ready', 'Siap disimpan', 'success'], ['excluded', 'Dikecualikan karena penjamin', 'neutral'],
  ['mother', 'Perlu cek penjamin ibu', 'neutral'], ['invalid', 'Tidak valid', 'danger'],
  ['repeated', 'Duplikat file', 'neutral'], ['existing', 'Sudah ada', 'neutral'],
  ['grouped', 'Baris baru dengan Group', 'neutral'], ['filled', 'Data lama dilengkapi Group', 'success'],
] as const;
type Group = typeof groups[number][0];
type GroupFill = { registration: string; payer_group: string };
type ImportRow = Visit & { sourceRow: number };
type Preview = { rows: ImportRow[]; fills: GroupFill[]; lists: Record<Group, Listed[]> };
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
// SIMRS menulis bayi sebagai "By. Ny. IBU", "IBU By. Ny.", atau "BAYI By. - IBU , Ny.".
const newbornName = /\bby\b/i;
const isInpatient = (unit: string) => normalize(unit) === 'rawatinap';
const nameKey = (value: string) => value.toLowerCase().replace(/[^a-z]+/g, ' ').split(' ').filter((word) => word && !['by', 'ny', 'nn', 'an'].includes(word)).join(' ');
const motherName = (value: string) => nameKey(value.slice(value.lastIndexOf('-') + 1));

function validate(source: Source, mapping: Mapping, workspace: string): Preview {
  const preview: Preview = { rows: [], fills: [], lists: { ready: [], excluded: [], mother: [], invalid: [], repeated: [], existing: [], grouped: [], filled: [] } };
  const seen = new Set<string>();
  const ummi = workspace === ummiWorkspaceId;
  const cell = (row: string[], key: Field) => row[mapping[key]] ?? '';
  const mothers = new Map<string, string[][]>();
  if (ummi) for (const row of source.rows) {
    if (!isInpatient(cell(row, 'unit')) || newbornName.test(cell(row, 'patient_name'))) continue;
    for (const key of [`reg:${registrationKey(cell(row, 'registration'))}`, `nama:${nameKey(cell(row, 'patient_name'))}`]) {
      const matches = mothers.get(key);
      if (matches) matches.push(row);
      else mothers.set(key, [row]);
    }
  }
  // Ibu dicari lewat registrasinya, atau lewat nama di belakang nama bayi, selama bayinya masuk dalam masa rawat ibu.
  const findMothers = (row: string[]) => {
    const born = parseDate(cell(row, 'admitted_on')), registration = registrationKey(cell(row, 'mother_registration'));
    const name = motherName(cell(row, 'patient_name'));
    const found = (registration && mothers.get(`reg:${registration}`)) || (name && mothers.get(`nama:${name}`)) || [];
    return found.filter((mother) => {
      const admitted = parseDate(cell(mother, 'admitted_on')), discharged = parseDate(cell(mother, 'discharged_on'));
      return born && admitted && cell(mother, 'payer_name') && admitted <= born && (!discharged || born <= discharged);
    });
  };
  source.rows.forEach((row, i) => {
    const get = (key: Field) => row[mapping[key]] ?? '';
    const payer_name = get('payer_name');
    if (ummi && excludedPayers.has(payerKey(payer_name))) {
      preview.lists.excluded.push({ row: i + 1, reason: 'Penjamin dikecualikan dari impor SIMRS' });
      return;
    }
    if (ummi && isInpatient(get('unit')) && newbornName.test(get('patient_name'))) {
      const excluded = findMothers(row).map((mother) => excludedPayers.has(payerKey(cell(mother, 'payer_name'))));
      if (!excluded.length || new Set(excluded).size > 1) {
        preview.lists.mother.push({ row: i + 1, reason: 'Perlu cek penjamin ibu: rawat inap ibu belum ketemu di file ini' });
        return;
      }
      if (excluded[0]) {
        preview.lists.excluded.push({ row: i + 1, reason: 'Bayi rawat inap dikecualikan: penjamin persalinan ibu BPJS' });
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
        preview.lists.repeated.push({ row: i + 1, reason: 'Duplikat registrasi di file' });
        return;
      }
      seen.add(key);
      preview.rows.push({ sourceRow: i + 1, registration, patient_name, admitted_on, discharged_on,
        mrn: get('mrn') || null, unit, payer_name, payer_group: groupName(get('payer_group')), doctor_name: doctor_name || null,
        revenue: insurance ?? billing });
    } catch (error) {
      preview.lists.invalid.push({ row: i + 1, reason: (error as Error).message });
    }
  });
  return preview;
}

const pageSize = 25;
const shown = (value: string) => value || '—';
function revenueOf(get: (key: Field) => string) {
  try { return amount(get('insurance')) ?? amount(get('billing')); } catch { return get('insurance') || get('billing'); }
}

// Isi satu kotak ringkasan, dibaca langsung dari file yang dipilih.
const ImportRows = forwardRef<HTMLElement, {
  source: Source; mapping: Mapping; group: Group; items: Listed[]; page: number; onPage: (page: number) => void;
}>(function ImportRows({ source, mapping, group, items, page, onPage }, ref) {
  const label = groups.find(([key]) => key === group)![1];
  const reasons = new Map<string, number>();
  for (const { reason } of items) if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  const pages = Math.ceil(items.length / pageSize);
  return <section ref={ref} className="simrs-rows scroll-my-20 space-y-3" aria-label={label}>
    <h3 className="font-semibold">{label} · {numberFormat.format(items.length)} baris</h3>
    {reasons.size > 0 && <ul className="text-muted">
      {[...reasons].sort((a, b) => b[1] - a[1]).map(([reason, count]) => <li key={reason}>{reason}: {numberFormat.format(count)}</li>)}
    </ul>}
    <div className="rt-table-wrap rt-cards" role="region" aria-label={`Daftar ${label}`} tabIndex={0}>
      <table className="rt-table">
        <thead><tr>{['Pasien', ...(reasons.size > 1 ? ['Alasan'] : []), 'Registrasi', 'Tanggal masuk', 'Tanggal keluar', 'Unit', 'Penjamin', 'Group', 'Dokter', 'Pendapatan', 'Baris'].map((name) =>
          <th key={name} scope="col" className={name === 'Pendapatan' || name === 'Baris' ? 'rt-num' : undefined}>{name}</th>)}</tr></thead>
        <tbody>{items.slice(page * pageSize, (page + 1) * pageSize).map(({ row, reason }) => {
          const get = (key: Field) => source.rows[row - 1][mapping[key]] ?? '';
          const revenue = revenueOf(get);
          return <tr key={row}>
            <th scope="row"><RowName>{get('patient_name') || 'Tanpa nama'}</RowName></th>
            {reasons.size > 1 && <td className="col-span-2" data-label="Alasan">{reason}</td>}
            <td data-label="Registrasi">{shown(get('registration'))}</td>
            <td data-label="Tanggal masuk">{shown(get('admitted_on'))}</td><td data-label="Tanggal keluar">{shown(get('discharged_on'))}</td>
            <td data-label="Unit">{shown(get('unit'))}</td><td data-label="Penjamin">{shown(get('payer_name'))}</td>
            <td data-label="Group">{groupName(get('payer_group')) ?? '—'}</td><td data-label="Dokter">{shown(get('doctor_name'))}</td>
            <td className="rt-num" data-label="Pendapatan">{!revenue ? '—' : Number.isFinite(Number(revenue)) ? 'Rp ' + numberFormat.format(Number(revenue)) : revenue}</td>
            <td className="rt-num" data-label="Baris">{numberFormat.format(row)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {pages > 1 && <nav aria-label={`Halaman ${label}`} className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" type="button" disabled={page === 0} onClick={() => onPage(page - 1)}>Sebelumnya</Button>
      <span>{page + 1} / {numberFormat.format(pages)}</span>
      <Button variant="secondary" type="button" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>Berikutnya</Button>
    </nav>}
  </section>;
});

export default function SimrsImport({ client, workspace }: {
  client: SupabaseClient; workspace: string;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [saved, setSaved] = useState<SavedResult | null>(null);
  const [open, setOpen] = useState<{ group: Group; page: number } | null>(null);
  const panel = useRef<HTMLElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const show = (group: Group | null) => setOpen(group && { group, page: 0 });

  // Di laptop kotak angka tetap terlihat di atas tabel. Di HP langsung ke daftarnya.
  const reveal = () => (window.matchMedia('(min-width:960px)').matches ? summary : panel).current?.scrollIntoView({ block: 'start' });

  async function load(file: File) {
    setBusy(true); setSource(null); setMapping(null); setPreview(null); setSaved(null); setStatus('Membaca file…'); setError('');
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
  async function fillGroups<T>(items: GroupFill[], mode: 'list' | 'save', signal: AbortSignal) {
    const results: T[] = [];
    for (let i = 0; i < items.length; i += 2000) {
      const response = await client.rpc('runtut_partners', { w: workspace, action: 'fill', payload: { [mode]: true, items: items.slice(i, i + 2000) } }).abortSignal(signal);
      if (response.error) throw Error('fill groups');
      results.push(response.data as T);
    }
    return results;
  }

  async function check() {
    if (!source || !mapping || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true); setPreview(null); setSaved(null); setError(''); setStatus('Memvalidasi dan mengecek duplikat…');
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
      const { lists } = result;
      const candidates: ImportRow[] = [];
      result.rows = result.rows.filter((row) => {
        if (!duplicates.has(row.registration.toLowerCase())) return true;
        if (row.payer_group) candidates.push(row);
        lists.existing.push({ row: row.sourceRow });
        return false;
      });
      lists.ready = result.rows.map((row) => ({ row: row.sourceRow }));
      lists.grouped = result.rows.filter((row) => row.payer_group).map((row) => ({ row: row.sourceRow }));
      const items = candidates.map(({ registration, payer_group }) => ({ registration, payer_group: payer_group! }));
      const gaps = new Set((await fillGroups<string[]>(items, 'list', abort.signal)).flat());
      result.fills = items.filter(({ registration }) => gaps.has(registration.trim().toLowerCase()));
      lists.filled = candidates.filter(({ registration }) => gaps.has(registration.trim().toLowerCase())).map((row) => ({ row: row.sourceRow }));
      show(groups.find(([key]) => lists[key].length)?.[0] ?? null);
      setPreview(result); setStatus('Pratinjau siap.');
    } catch {
      abort.abort(); setStatus(''); setError('Cek duplikat gagal. Coba periksa lagi.');
    } finally { controller.current = null; setBusy(false); }
  }

  async function save() {
    if (!preview || !(preview.rows.length || preview.fills.length) || controller.current) return;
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
      if (preview.fills.length) {
        setStatus('Melengkapi Group pada kunjungan lama…');
        filled = (await fillGroups<number>(preview.fills, 'save', abort.signal)).reduce((sum, count) => sum + Number(count), 0);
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
      {workspace === ummiWorkspaceId && <><StoredCleanup client={client} workspace={workspace} kind="newborns" /><StoredCleanup client={client} workspace={workspace} kind="excluded" /></>}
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
            onChange={(event) => { setMapping({ ...mapping, [key]: Number(event.target.value) }); setPreview(null); setSaved(null); setStatus(''); }}>
            <option value={-1}>Pilih kolom</option>
            {source.headers.map((header, i) => <option key={i} value={i}>{header}</option>)}
          </select>
        </label>)}
        </div>
        <p className="text-muted">Group berisi perusahaan atau mitra asal pasien. Kolom ini opsional, dan baris yang kosong tetap diimpor.</p>
        {workspace === ummiWorkspaceId && <p className="text-muted">
          Bayi rawat inap (By Ny) mengikuti penjamin ibunya. Ibu dicari di file yang sama lewat registrasi ibu, atau lewat nama dan tanggal masuk.
        </p>}
        <Button variant={preview ? 'secondary' : 'primary'} type="button" disabled={busy || Boolean(missing)} onClick={check}>Validasi dan cek duplikat</Button>
      </section>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      {preview && <section className="rt-card space-y-3">
        <h2 className="font-semibold">3. Periksa dan simpan</h2>
        <p className="text-muted">Klik angka untuk melihat barisnya.</p>
        <div ref={summary} className="simrs-summary scroll-my-20" role="group" aria-label="Ringkasan impor">
          {groups.filter(([key]) => (key !== 'grouped' && key !== 'filled') || (mapping && mapping.payer_group >= 0)).map(([key, label, tone]) => {
            const count = preview.lists[key].length;
            return <button className="rt-notice" data-tone={count || key === 'ready' ? tone : 'neutral'} type="button" key={key}
              disabled={!count} aria-pressed={open?.group === key}
              onClick={() => { show(key); requestAnimationFrame(reveal); }}>
              <span>{label}</span><strong>{numberFormat.format(count)}</strong>
            </button>;
          })}
        </div>
        {saved && <p>
          {numberFormat.format(saved.inserted)} tersimpan · {numberFormat.format(saved.filled)} data lama dilengkapi Group · {numberFormat.format(saved.duplicates)} duplikat saat simpan · {numberFormat.format(saved.excluded)} dikecualikan saat simpan · {numberFormat.format(saved.attempted - saved.confirmed)} belum terkonfirmasi
        </p>}
        {!saved && <Button variant="primary" type="button" disabled={busy || !(preview.rows.length || preview.fills.length)} onClick={save}>
          {preview.rows.length || !preview.fills.length ? `Simpan ${numberFormat.format(preview.rows.length)} kunjungan valid` : `Lengkapi Group ${numberFormat.format(preview.fills.length)} kunjungan lama`}
        </Button>}
        {open && source && mapping && <ImportRows ref={panel} source={source} mapping={mapping} group={open.group}
          items={preview.lists[open.group]} page={open.page} onPage={(page) => setOpen({ ...open, page })} />}
      </section>}
    </div>
  </section>;
}
