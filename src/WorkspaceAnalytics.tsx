import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './components/affectui/button-clean';
import './workspace-analytics.css';

export const analyticsWorkspaceId = '4731e646-f571-4b2b-a8be-744ebd93cb25';

type Option = { key: string; label: string };
type Measure = Option & { money: boolean };
type Dataset = Option & { dated: boolean; dimensions: Option[]; measures: Measure[] };
type Chart = 'table' | 'pivot' | 'bar' | 'line';
type Config = {
  dataset: string; dimension: string; breakdown: string; measure: string;
  operation: string; from: string; to: string; filter: string; chart: Chart;
};
type Saved = { id: string; name: string; configuration: Config | null };
type Point = { label: string; series: string | null; value: number | null };
type Report = { config: Config; points: Point[]; capped: boolean };
const initial: Config = {
  dataset: '', dimension: '', breakdown: '', measure: 'count', operation: 'count',
  from: '', to: '', filter: '', chart: 'table',
};
const operations: Option[] = [
  { key: 'sum', label: 'Total' }, { key: 'avg', label: 'Rata-rata' },
  { key: 'min', label: 'Minimum' }, { key: 'max', label: 'Maksimum' },
  { key: 'count', label: 'Jumlah data terisi' },
];
const charts: Option[] = [
  { key: 'table', label: 'Tabel' }, { key: 'pivot', label: 'Tabel pivot' }, { key: 'bar', label: 'Grafik batang' }, { key: 'line', label: 'Grafik garis' },
];
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });

function Select({ label, value, options, onChange }: {
  label: string; value: string; options: Option[]; onChange: (value: string) => void;
}) {
  return <label>{label}<select value={value} onChange={e => onChange(e.target.value)}>
    {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
  </select></label>;
}

function Trend({ points, format }: { points: Point[]; format: (value: number | null) => string }) {
  const values = points.flatMap(p => p.value == null ? [] : [p.value]);
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  const width = Math.max(360, points.length * 62);
  const x = (i: number) => 60 + i * (width - 110) / Math.max(1, points.length - 1);
  const y = (value: number) => 20 + (high - value) * 135 / (high - low || 1);
  return <div className="analytics-scroll"><svg width={width} height="200" role="img" aria-label="Grafik garis per bulan">
    <line x1="52" x2={width - 12} y1={y(0)} y2={y(0)} stroke="#94a3b8" />
    {points.map((point, i) => {
      const previous = points[i - 1];
      const consecutive = previous && /^\d{4}-\d{2}$/.test(previous.label) && /^\d{4}-\d{2}$/.test(point.label)
        && (Number(point.label.slice(0, 4)) - Number(previous.label.slice(0, 4))) * 12
        + Number(point.label.slice(5)) - Number(previous.label.slice(5)) === 1;
      return <g key={point.label}>
        {consecutive && previous.value != null && point.value != null &&
          <line x1={x(i - 1)} x2={x(i)} y1={y(previous.value)} y2={y(point.value)} stroke="#0369a1" strokeWidth="2" />}
        {point.value != null && <circle cx={x(i)} cy={y(point.value)} r="4" fill="#0369a1"><title>{point.label} · {format(point.value)}</title></circle>}
        <text x={x(i)} y="182" textAnchor="middle" fontSize="11" fill="#334155">{point.label}</text>
      </g>;
    })}
  </svg></div>;
}

function Pivot({ points, rowLabel, columnLabel, format }: {
  points: Point[]; rowLabel: string; columnLabel: string; format: (value: number | null) => string;
}) {
  const columns = new Set<string>();
  const rows = new Map<string, Map<string, number | null>>();
  for (const point of points) {
    if (point.series === null) continue;
    columns.add(point.series);
    const cells = rows.get(point.label) ?? new Map<string, number | null>();
    cells.set(point.series, point.value);
    rows.set(point.label, cells);
  }
  const headings = [...columns].sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  return <div className="analytics-scroll" tabIndex={0} role="region" aria-label="Tabel pivot">
    <table className="analytics-pivot">
      <caption>Baris: {rowLabel} · Kolom: {columnLabel}</caption>
      <thead><tr><th scope="col">{rowLabel}</th>{headings.map(heading => <th scope="col" key={heading}>{heading}</th>)}</tr></thead>
      <tbody>{[...rows].map(([label, cells]) => <tr key={label}>
        <th scope="row">{label}</th>
        {headings.map(heading => <td key={heading}>{format(cells.get(heading) ?? null)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Results({ report, catalog }: { report: Report; catalog: Dataset[] }) {
  const { config, points } = report;
  const dataset = catalog.find(item => item.key === config.dataset);
  const measure = dataset?.measures.find(item => item.key === config.measure);
  const format = (value: number | null) => value == null ? '—' :
    (measure?.money && config.operation !== 'count' ? money : number).format(value);
  const rowLabel = dataset?.dimensions.find(d => d.key === config.dimension)?.label ?? 'Kelompok';
  const columnLabel = dataset?.dimensions.find(d => d.key === config.breakdown)?.label ?? 'Rincian';
  const max = Math.max(1, ...points.map(p => Math.abs(p.value ?? 0)));
  return <section className="analytics-panel" aria-label="Hasil analisis">
    <h2>{dataset?.label} · {measure?.label}</h2>
    {report.capped && config.chart !== 'pivot' && <p role="status">Menampilkan 500 kelompok pertama. Persempit filter untuk melihat kelompok lain.</p>}
    {points.length === 0 ? <p>Belum ada data untuk pilihan ini.</p> : config.chart === 'pivot' ?
      (report.capped ? <p role="status">Pivot melebihi 500 kombinasi baris dan kolom. Persempit periode atau filter kelompok.</p>
        : <Pivot points={points} rowLabel={rowLabel} columnLabel={columnLabel} format={format} />) : <>
      {config.chart === 'line' && <Trend points={points} format={format} />}
      <div className="analytics-scroll">
        <table>
          <thead><tr>
            <th>{dataset?.dimensions.find(d => d.key === config.dimension)?.label ?? 'Kelompok'}</th>
            {config.breakdown && <th>{dataset?.dimensions.find(d => d.key === config.breakdown)?.label}</th>}
            <th>Nilai</th>
            {config.chart === 'bar' && <th>Grafik</th>}
          </tr></thead>
          <tbody>{points.map(point => <tr key={JSON.stringify([point.label, point.series])}>
            <td>{point.label}</td>{config.breakdown && <td>{point.series}</td>}<td>{format(point.value)}</td>
            {config.chart === 'bar' && <td className="analytics-track"><div aria-hidden="true">
              <span className="analytics-zero" />
              {point.value != null && <span className="analytics-bar" style={{
                width: Math.abs(point.value) / max * 50 + '%',
                left: (point.value < 0 ? 50 - Math.abs(point.value) / max * 50 : 50) + '%',
              }} />}
            </div></td>}
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>;
}

export default function WorkspaceAnalytics({ client, workspace }: { client: SupabaseClient; workspace: string }) {
  const [catalog, setCatalog] = useState<Dataset[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [draft, setDraft] = useState<Config>(initial);
  const [request, setRequest] = useState<Config>();
  const [report, setReport] = useState<Report>();
  const [saved, setSaved] = useState<Saved[]>([]);
  const [savedId, setSavedId] = useState<string>();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [savedError, setSavedError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const dataset = catalog.find(item => item.key === draft.dataset);

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const result = await client.rpc('runtut_analytics_catalog', { w: workspace })
          .returns<Dataset[]>().abortSignal(abort.signal);
        if (result.error) throw result.error;
        if (!abort.signal.aborted) setCatalog(result.data ?? []);
      } catch {
        if (!abort.signal.aborted) setError('Daftar sumber data gagal dimuat.');
      } finally {
        if (!abort.signal.aborted) setCatalogLoading(false);
      }
    })();
    return () => abort.abort();
  }, [client, workspace]);

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const result = await client.from('runtut_saved_analytics').select('id,name,configuration')
          .eq('workspace_id', workspace).order('name').returns<Saved[]>().abortSignal(abort.signal);
        if (result.error) throw result.error;
        if (!abort.signal.aborted) setSaved(result.data ?? []);
      } catch {
        if (!abort.signal.aborted) setSavedError('Daftar analisis tersimpan gagal dimuat.');
      }
    })();
    return () => abort.abort();
  }, [client, workspace]);

  useEffect(() => {
    if (!request) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const result = await client.rpc('runtut_analytics_query', {
          w: workspace, dataset: request.dataset, dimension: request.dimension,
          breakdown: request.breakdown, measure: request.measure, operation: request.operation,
          from_date: request.from || null, to_date: request.to || null, contains_text: request.filter.trim(),
        }).returns<Point[]>().abortSignal(abort.signal);
        if (result.error) throw result.error;
        const points = result.data ?? [];
        if (!abort.signal.aborted) setReport({ config: request, points: points.slice(0, 500), capped: points.length > 500 });
      } catch {
        if (!abort.signal.aborted) setError('Analisis gagal dijalankan. Coba lagi dengan periode atau kelompok yang lebih sempit.');
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => abort.abort();
  }, [client, workspace, request]);

  function run(config: Config) {
    setError('');
    setReport(undefined);
    setLoading(true);
    setRequest({ ...config });
  }

  function open(item: Saved) {
    const config = item.configuration;
    setSavedId(item.id);
    setName(item.name);
    setNotice('');
    if (!config || !catalog.some(source => source.key === config.dataset)) {
      setRequest(undefined);
      setReport(undefined);
      setLoading(false);
      setDraft(initial);
      setError(config ? 'Sumber data laporan ini tidak tersedia untuk akun ini.'
        : 'Laporan ini memakai format Analitik lama. Pilih sumber dan jalankan analisis untuk memperbaruinya.');
      return;
    }
    setDraft(config);
    run(config);
  }

  async function save() {
    if (!report || !name.trim() || busy) return;
    setBusy(true);
    setSavedError('');
    setNotice('');
    try {
      const table = client.from('runtut_saved_analytics');
      const payload = { name: name.trim(), configuration: report.config };
      const mutation = savedId ? table.update(payload).eq('id', savedId).eq('workspace_id', workspace)
        : table.insert({ ...payload, workspace_id: workspace });
      const result = await mutation.select('id,name,configuration').single<Saved>();
      if (result.error || !result.data) throw result.error ?? new Error('No saved row');
      const item = result.data;
      setSaved(items => [...items.filter(existing => existing.id !== item.id), item].sort((a, b) => a.name.localeCompare(b.name)));
      setSavedId(item.id);
      setNotice('Analisis tersimpan.');
    } catch {
      setSavedError('Analisis gagal disimpan.');
    } finally {
      setBusy(false);
    }
  }

  const change = (patch: Partial<Config>) => setDraft(current => ({ ...current, ...patch }));
  const currentReport = report && JSON.stringify(report.config) === JSON.stringify(draft);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setError('Tanggal akhir harus sama dengan atau setelah tanggal awal.');
      return;
    }
    if (draft.chart === 'pivot' && (!draft.dimension || !draft.breakdown)) {
      setError('Pilih dimensi baris dan kolom untuk membuat pivot.');
      return;
    }
    if (dataset) run(draft);
  };

  return <div className="analytics-workspace">
    <section className="analytics-panel" aria-label="Analisis tersimpan">
      <Select label="Analisis tersimpan" value={savedId ?? ''} options={[{ key: '', label: 'Analisis baru' }, ...saved.map(item => ({ key: item.id, label: item.name }))]}
        onChange={id => {
          const item = saved.find(savedItem => savedItem.id === id);
          if (item) open(item);
          else {
            setSavedId(undefined); setName(''); setDraft(initial); setRequest(undefined);
            setReport(undefined); setLoading(false); setError(''); setNotice('');
          }
        }} />
      {savedError && <p role="alert">{savedError}</p>}
    </section>

    <form className="analytics-panel" onSubmit={submit}>
      <div className="analytics-fields">
        <Select label="Sumber data" value={draft.dataset} options={[{ key: '', label: catalogLoading ? 'Memuat sumber…' : 'Pilih sumber data' }, ...catalog]}
          onChange={key => setDraft({ ...initial, dataset: key })} />
        {dataset && <>
          <Select label="Tampilan" value={draft.chart} options={charts.filter(option =>
            (option.key !== 'line' || (draft.dimension === 'month' && !draft.breakdown))
            && (option.key !== 'pivot' || dataset.dimensions.length >= 2))}
            onChange={chart => change({ chart: chart as Chart })} />
          <Select label={draft.chart === 'pivot' ? 'Baris' : 'Kelompokkan menurut'} value={draft.dimension}
            options={[{ key: '', label: draft.chart === 'pivot' ? 'Pilih dimensi baris' : 'Semua data' }, ...dataset.dimensions]}
            onChange={key => change({ dimension: key, filter: '', breakdown: draft.breakdown === key || !key ? '' : draft.breakdown, chart: draft.chart === 'line' && key !== 'month' ? 'table' : draft.chart })} />
          {(draft.dimension || draft.chart === 'pivot') && <Select label={draft.chart === 'pivot' ? 'Kolom' : 'Rincian tambahan'} value={draft.breakdown}
            options={[{ key: '', label: draft.chart === 'pivot' ? 'Pilih dimensi kolom' : 'Tanpa rincian' }, ...dataset.dimensions.filter(option => option.key !== draft.dimension)]}
            onChange={key => change({ breakdown: key, chart: key && draft.chart === 'line' ? 'table' : draft.chart })} />}
          <Select label="Ukuran" value={draft.measure} options={dataset.measures}
            onChange={key => change({ measure: key, operation: key === 'count' ? 'count' : 'sum' })} />
          {draft.measure !== 'count' && <Select label="Perhitungan" value={draft.operation} options={operations}
            onChange={operation => change({ operation })} />}
          {dataset.dated && <>
            <label>Dari tanggal<input type="date" value={draft.from} onChange={e => change({ from: e.target.value })} /></label>
            <label>Sampai tanggal<input type="date" value={draft.to} onChange={e => change({ to: e.target.value })} /></label>
          </>}
          {draft.dimension && <label>Filter kelompok<input value={draft.filter} maxLength={120} onChange={e => change({ filter: e.target.value })} /></label>}
        </>}
      </div>
      {dataset && <Button type="submit" disabled={loading}>{loading ? 'Memuat…' : 'Jalankan analisis'}</Button>}
      {error && <p role="alert">{error}</p>}
    </form>

    {report && <Results report={report} catalog={catalog} />}
    {currentReport && <section className="analytics-panel analytics-save" aria-label="Simpan analisis">
      <label>Nama analisis<input value={name} maxLength={100} onChange={e => { setName(e.target.value); setNotice(''); }} /></label>
      <Button type="button" disabled={!name.trim() || busy} onClick={() => void save()}>{savedId ? 'Perbarui analisis' : 'Simpan analisis'}</Button>
      {notice && <p role="status">{notice}</p>}
    </section>}
  </div>;
}
