import RowName from './components/RowName';
import { Button } from './components/affectui/button-clean';
import { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadEngine } from './workspaceWorkbook';

type Entry = { name: string; payer_type: string; pic: string };
type Account = { id: string; name: string };
type Outcome = { added: number; updated: number; skipped: number; pic: number };
const key = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const cell = (value: unknown) => String(value ?? '').trim();

export function parsePayerSheet(sheets: unknown[][][]) {
  for (const rows of sheets) {
    const header = rows.findIndex(row => ['penjamin','tipe penjamin'].every(x => row.some(v => key(cell(v)) === x)));
    if (header < 0) continue;
    const columns = rows[header].map(v => key(cell(v)));
    const names = columns.indexOf('penjamin'), types = columns.indexOf('tipe penjamin'), pics = columns.indexOf('pic utama');
    const unique = new Map<string, Entry>();
    let duplicates = 0;
    rows.slice(header + 1).forEach((row, i) => {
      if (!row.some(v => cell(v))) return;
      const name = cell(row[names]), payer_type = cell(row[types]), pic = cell(row[pics]);
      if (!name || !payer_type || name.length > 250 || payer_type.length > 120)
        throw new Error('Nama atau tipe penjamin tidak valid pada baris ' + (header + i + 2) + '.');
      const prior = unique.get(key(name));
      if (prior && (key(prior.payer_type) !== key(payer_type) || key(prior.pic) !== key(pic)))
        throw new Error('Penjamin muncul dengan tipe atau PIC berbeda: ' + name + '.');
      if (prior) duplicates++;
      else unique.set(key(name), { name, payer_type, pic });
    });
    if (!unique.size || unique.size > 2000) throw new Error('File harus berisi 1–2.000 penjamin unik.');
    return { entries: [...unique.values()], duplicates };
  }
  throw new Error('Kolom Penjamin dan Tipe Penjamin tidak ditemukan.');
}

export default function PayerBulk({ client, workspace, onSaved }: {
  client: SupabaseClient; workspace: string; onSaved: () => void;
}) {
  const [preview, setPreview] = useState<ReturnType<typeof parsePayerSheet>>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [applyPic, setApplyPic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Outcome>();
  async function read(file: File) {
    setBusy(true); setError(''); setPreview(undefined); setResult(undefined); setApplyPic(false);
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 4 * 1024 * 1024) throw new Error('Pilih file .xlsx maksimal 4 MB.');
      const parser = await loadEngine();
      const workbook = parser.read(await file.arrayBuffer(), { type: 'array', cellFormula: false });
      const draft = parsePayerSheet(Object.values(workbook.Sheets).map(sheet =>
        parser.utils.sheet_to_json(sheet, { header: 1, range: 0, defval: null })));
      const [roster, profiles] = await Promise.all([
        client.rpc('hospitalops_pic_members', { target_workspace: workspace }).returns<Account[]>(),
        client.rpc('runtut_reference_pic_profiles', { w: workspace }).returns<(Account & { user_id: string | null })[]>(),
      ]);
      if (roster.error || profiles.error) throw new Error('Daftar PIC gagal dimuat.');
      setAccounts([...(roster.data ?? []), ...(profiles.data ?? []).filter(profile => !profile.user_id)]); setPreview(draft);
    } catch (e) { setError(e instanceof Error ? e.message : 'File gagal dibaca.'); }
    finally { setBusy(false); }
  }
  const picGroups = new Map<string, Map<string, Account | undefined>>();
  for (const entry of preview?.entries ?? []) {
    if (!entry.pic || entry.pic === '-') continue;
    const group = key(entry.payer_type);
    const entries = picGroups.get(group) ?? new Map();
    const choices = accounts.filter(account => key(account.name) === key(entry.pic));
    entries.set(key(entry.pic), choices.length === 1 ? choices[0] : undefined);
    picGroups.set(group, entries);
  }
  const matched = new Map([...picGroups].flatMap(([group, names]) => {
    const account = names.size === 1 ? [...names.values()][0] : undefined;
    return account ? [[group, account.id] as const] : [];
  }));

  async function save() {
    if (!preview || busy) return;
    setBusy(true); setError('');
    try {
      const applied = new Set<string>();
      const entries = preview.entries.map(entry => {
        const group = key(entry.payer_type);
        const pic_id = applyPic && !applied.has(group) ? matched.get(group) : undefined;
        if (pic_id) applied.add(group);
        return { name: entry.name, payer_type: entry.payer_type, pic_id: pic_id ?? null };
      });
      const response = await client.rpc('runtut_import_payer_references', { w: workspace, entries }).returns<Outcome>();
      if (response.error || !response.data) throw new Error();
      setResult(response.data); setPreview(undefined); onSaved();
    } catch { setError('Impor gagal. Periksa izin dan format file, lalu coba lagi.'); }
    finally { setBusy(false); }
  }
  return <section className="rt-card space-y-3" aria-label="Impor Excel Penjamin">
    <h3 className="font-semibold">Impor Excel Penjamin</h3>
    <label className="rt-label">File Setup Referensi (.xlsx)
      <input className="rt-input w-full min-w-0" type="file" accept=".xlsx" disabled={busy} onChange={e => {
        const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void read(file);
      }} />
    </label>
    {busy && !preview && <p role="status">Membaca file…</p>}
    {preview && <div className="space-y-2 text-sm">
      <p>{preview.entries.length} penjamin unik. {preview.duplicates} duplikat identik dilewati.</p>
      <p>Impor menambah penjamin baru dan memperbarui tipe penjamin yang sudah ada.</p>
      <div className="rt-table-wrap rt-cards rt-cards-compact max-h-56 overflow-auto" tabIndex={0} aria-label="Pratinjau penjamin">
        <table className="rt-table">
          <thead><tr><th scope="col">Penjamin</th><th scope="col">Tipe Penjamin</th><th scope="col">PIC Utama</th></tr></thead>
          <tbody>{preview.entries.map(row => <tr key={key(row.name)}>
            <th scope="row"><RowName>{row.name}</RowName></th><td data-label="Tipe Penjamin">{row.payer_type}</td><td data-label="PIC Utama">{row.pic || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {picGroups.size > 0 && <label className="flex items-start gap-2">
        <input type="checkbox" checked={applyPic} disabled={busy || !matched.size} onChange={e => setApplyPic(e.target.checked)} />
        Perbarui PIC Utama pada {matched.size} tipe dengan nama akun yang cocok. {picGroups.size - matched.size} tipe lainnya dilewati.
      </label>}
      <Button variant="primary" type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Menyimpan…' : 'Simpan impor'}</Button>
    </div>}
    {result && <p role="status" className="rt-notice" data-tone="success">{result.added} penjamin baru, {result.updated} tipe diperbarui, {result.skipped} tanpa perubahan tipe. {result.pic} PIC per tipe diperbarui.</p>}
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
  </section>;
}
