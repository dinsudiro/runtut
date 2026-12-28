export const planUnits = ['Marketing', 'Media', 'MCU & Vaksin'] as const;
export type PlanUnit = typeof planUnits[number];
export type PlanKind = 'service' | 'program' | 'kpi';
export type PlanTarget = {
  key: string; period: string; kind: PlanKind; unit: PlanUnit; title: string;
  suggested_pic: string | null; pic_id: string | null; active: boolean;
  rs_volume: number | null; rs_revenue: number | null; volume: number | null;
  revenue: number | null; budget: number | null; measure: string | null;
  payer: string | null; indicator: string | null; source: string | null;
  finance_source: string | null; related: string | null; support: string | null;
  actual_finance: number | null;
};
type Book = { Sheets: Record<string, unknown> };
type SheetJS = {
  read(data: ArrayBuffer, options: { type: 'array'; cellFormula: boolean }): Book;
  utils: { sheet_to_json(sheet: unknown, options: { header: 1; range: number; defval: null }): unknown[][] };
};
let engine: Promise<SheetJS> | undefined;
export function loadEngine() {
  return engine ??= new Promise<SheetJS>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = import.meta.env.BASE_URL + 'sheetjs-0.20.3.js';
    script.onload = () => {
      const parser = (window as Window & { XLSX?: SheetJS }).XLSX;
      if (parser) resolve(parser);
      else { engine = undefined; reject(new Error('Pembaca Excel tidak tersedia.')); }
    };
    script.onerror = () => { engine = undefined; reject(new Error('Gagal memuat pembaca Excel.')); };
    document.head.append(script);
  });
}

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const label = (value: unknown) => String(value ?? '').trim();
function period(value: unknown) {
  const [month, year] = label(value).split(/\s+/);
  const index = months.indexOf(month);
  if (index < 0 || !/^20\d{2}$/.test(year)) throw new Error('Periode pada draft tidak dikenali.');
  return year + '-' + String(index + 1).padStart(2, '0') + '-01';
}
function amount(value: unknown, optional = false) {
  if (optional && label(value) === '') return null;
  if ((typeof value !== 'number' && typeof value !== 'string') || !label(value) ||
      !Number.isFinite(Number(value)) || Number(value) < 0) throw new Error('Nilai target atau pagu tidak valid.');
  return Number(value);
}
function rows(parser: SheetJS, book: Book, tab: string, fields: string[]) {
  if (!book.Sheets[tab]) throw new Error('Tab ' + tab + ' tidak ditemukan.');
  const grid = parser.utils.sheet_to_json(book.Sheets[tab], { header: 1, range: 4, defval: null });
  const positions = fields.map(field => grid[0]?.indexOf(field) ?? -1);
  if (positions.includes(-1)) throw new Error('Kolom tab ' + tab + ' tidak sesuai template.');
  return grid.slice(1).filter(row => row[positions[0]] != null)
    .map(row => positions.map(position => row[position]));
}
function base(month: unknown, group: unknown, name: unknown, owner: unknown, kind: PlanKind,
  identity: unknown[], source: unknown): PlanTarget {
  const date = period(month);
  const unit = planUnits.find(value => value === group);
  const title = label(name);
  if (!unit || !title || title.length > 350) throw new Error('Unit atau judul target tidak valid.');
  const key = JSON.stringify([date, kind, ...identity.map(label)]);
  if (key.length > 800) throw new Error('Identitas target Excel terlalu panjang.');
  return { key, period: date, kind, unit, title, suggested_pic: label(owner) || null, pic_id: null, active: false,
    rs_volume: null, rs_revenue: null, volume: null, revenue: null, budget: null, measure: null,
    payer: null, indicator: null, source: label(source), finance_source: null, related: null,
    support: null, actual_finance: null };
}

export function parsePlanWorkbook(parser: SheetJS, book: Book) {
  const service = rows(parser, book, 'Alokasi Bulanan', ['Bulan','Baris RS','Jaminan','Layanan','Volume RS',
    'Revenue RS (Rp)','Volume Direktorat','Revenue Direktorat (Rp)','Unit pemilik','PIC pemilik',
    'Sumber aktual volume','Sumber aktual revenue'])
    .map(([month, code, payer, name, rsVolume, rsRevenue, volume, revenue, unit, owner, source, finance]) => {
      const vals = [rsVolume, rsRevenue, volume, revenue].map(value => amount(value)!);
      if (vals[2] > vals[0] || vals[3] > vals[1]) throw new Error('Alokasi direktorat melebihi target RS untuk ' + label(name));
      return { ...base(month, unit, name, owner, 'service', [code], source), payer: label(payer),
        rs_volume: vals[0], rs_revenue: vals[1], volume: vals[2], revenue: vals[3], finance_source: label(finance) };
    });
  const programs = rows(parser, book, 'Proker Rutin Bulanan', ['Bulan','Unit pelaksana','Program','PIC utama','Staf pendukung',
    'Indikator proses','Satuan','Target proses','Pagu biaya (Rp)','Sumber aktual proses','Target terkait','Referensi RAB'])
    .map(([month, unit, name, owner, support, indicator, measure, target, budget, source, link, ref]) => ({
      ...base(month, unit, name, owner, 'program', [unit, name, ref], source), support: label(support),
      indicator: label(indicator), measure: label(measure), volume: amount(target),
      budget: amount(budget, true), related: label(link), finance_source: 'Buku besar Keuangan / PR, PO, dan invoice'
    }));
  const kpis = book.Sheets['KPI Pendukung'] ? rows(parser, book, 'KPI Pendukung',
    ['Bulan','Unit','PIC / Peran','Baris target RS','KPI pendukung','Satuan','Target','Sumber aktual'])
    .map(([month, unit, owner, link, name, measure, target, source]) => ({
      ...base(month, unit, name, owner, 'kpi', [unit, owner, name, link], source), measure: label(measure),
      volume: amount(target, true), related: label(link)
    })) : [];
  const result = [...service, ...programs, ...kpis];
  if (!service.length || !programs.length || result.length > 6000 ||
      new Set(result.map(row => row.key)).size !== result.length) throw new Error('Jumlah atau identitas target pada draft tidak valid.');
  return result;
}
export async function readPlanWorkbook(file: File) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 4 * 1024 * 1024) {
    throw new Error('Pilih file Excel .xlsx maksimal 4 MB.');
  }
  const parser = await loadEngine();
  return parsePlanWorkbook(parser, parser.read(await file.arrayBuffer(), { type: 'array', cellFormula: false }));
}
