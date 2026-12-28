import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './components/affectui/button-clean';
import { planUnits } from './workspaceWorkbook';
import './workspace-analytics.css';

export const analyticsWorkspaceId = '4731e646-f571-4b2b-a8be-744ebd93cb25';
type Metric = 'volume' | 'revenue';
type Grouping = 'month' | 'unit' | 'service';
type Chart = 'table' | 'bar' | 'line';
type Config = { name: string; metric: Metric; grouping: Grouping; chart: Chart; unit: string; start_month: string; end_month: string };
type Saved = Config & { id: string };
type VisitActual = { mapped: boolean; volume: number | null; revenue: number | null };
type Target = { key: string; period: string; title: string; unit: string; payer: string | null; volume: number | null;
  revenue: number | null; actual_finance: number | null; runtut_plan_actuals: { volume: number } | { volume: number }[] | null };
export type AnalyticsPoint = { label: string; target: number; actual: number | null; loaded: number; total: number };
type Loaded = { targets: Target[]; automatic: Record<string, VisitActual> };
const control = 'rounded-lg border border-slate-400 bg-white px-3 py-2 text-sm';
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const monthLabel = new Intl.DateTimeFormat('id-ID', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const format = (metric: Metric, value: number | null) => value == null ? '—' : (metric === 'revenue' ? 'Rp' : '') + number.format(value);
const presets = (metric: Metric): Config => ({ name: metric === 'volume' ? 'Volume vs Target' : 'Pendapatan vs Target',
  metric, grouping: 'month', chart: 'bar', unit: '', start_month: '2027-01-01', end_month: '2027-12-01' });

export function analyticsMonths(start: string, end: string) {
  const months: string[] = [];
  if (!/^20\d\d-(0[1-9]|1[0-2])-01$/.test(start) || !/^20\d\d-(0[1-9]|1[0-2])-01$/.test(end)) return months;
  const next = new Date(start);
  while (next.toISOString().slice(0, 10) <= end && months.length <= 12) {
    months.push(next.toISOString().slice(0, 10)); next.setUTCMonth(next.getUTCMonth() + 1);
  }
  return months.length <= 12 ? months : [];
}

export function buildAnalyticsPoints(data: Loaded, config: Config): AnalyticsPoint[] {
  const totals = new Map<string, AnalyticsPoint>();
  for (const row of data.targets) {
    if (config.unit && row.unit !== config.unit) continue;
    const service = [row.title, row.payer].filter(Boolean).join(' · ');
    const key = config.grouping === 'month' ? row.period : config.grouping === 'unit' ? row.unit : service;
    const label = config.grouping === 'month' ? monthLabel.format(new Date(row.period)) : key;
    const automatic = data.automatic[row.key];
    const manual = Array.isArray(row.runtut_plan_actuals) ? row.runtut_plan_actuals[0] : row.runtut_plan_actuals;
    const target = row[config.metric];
    if (target == null) continue;
    const value = automatic?.mapped ? automatic[config.metric] : config.metric === 'volume' ? manual?.volume : row.actual_finance;
    const point = totals.get(key) ?? { label, target: 0, actual: null, loaded: 0, total: 0 };
    point.target += target; point.total++;
    if (value != null) { point.actual = (point.actual ?? 0) + value; point.loaded++; }
    totals.set(key, point);
  }
  return [...totals.entries()].sort(([a],[b]) => a.localeCompare(b,'id')).map(([,point]) => point);
}

function LineChart({ points }: { points: AnalyticsPoint[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext('2d');
    if (!node || !context) return;
    const w = node.width, h = node.height, pad = 26;
    const max = Math.max(1,...points.flatMap(p => [p.target,p.actual ?? 0]));
    const min = Math.min(0,...points.map(p => p.actual ?? 0));
    context.clearRect(0,0,w,h);
    for (const [field,color] of [['target','#507a9a'],['actual','#147363']] as const) {
      context.strokeStyle=color; context.fillStyle=color; context.lineWidth=3;
      let previous: [number,number] | null = null;
      points.forEach((point,i) => {
        const value = point[field];
        if (value == null) { previous = null; return; }
        const x = pad+(w-2*pad)*i/Math.max(1,points.length-1);
        const y = h-pad-(h-2*pad)*(value-min)/(max-min);
        if (previous) { context.beginPath(); context.moveTo(...previous); context.lineTo(x,y); context.stroke(); }
        context.beginPath(); context.arc(x,y,4,0,2*Math.PI); context.fill(); previous=[x,y];
        context.fillStyle='#334155'; context.font='13px sans-serif'; context.textAlign=i===points.length-1?'right':'left';
        context.fillText(point.label.split(' ')[0],x,h-5); context.fillStyle=color;
      });
    }
  },[points]);
  return <canvas ref={canvas} width={760} height={245} className="analytics-line" role="img" aria-label="Grafik tren aktual dan target. Nilai lengkap tersedia di tabel." />;
}

export default function WorkspaceAnalytics({ client, workspace }: { client: SupabaseClient; workspace: string }) {
  const [draft, setDraft] = useState<Config>(presets('volume'));
  const [view, setView] = useState<Config>(presets('volume'));
  const [saved, setSaved] = useState<Saved[]>([]);
  const [savedId, setSavedId] = useState<string>();
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void Promise.resolve(client.from('runtut_saved_analytics').select('*').eq('workspace_id',workspace)
      .order('name').returns<Saved[]>().abortSignal(abort.signal)).then(result => {
      if (abort.signal.aborted) return;
      if (result.error) setSettingsError('Daftar analisis tersimpan gagal dimuat.'); else setSaved(result.data ?? []);
    }).catch(() => { if (!abort.signal.aborted) setSettingsError('Daftar analisis tersimpan gagal dimuat.'); });
    return () => abort.abort();
  },[client,workspace,refresh]);

  useEffect(() => {
    const abort = new AbortController();
    setLoaded(undefined); setError('');
    void (async () => {
      try {
        const periods = analyticsMonths(view.start_month,view.end_month);
        const targets: Target[] = [];
        for (let offset=0; !abort.signal.aborted; offset+=500) {
          const result = await client.from('runtut_plan_targets').select('key,period,title,unit,payer,volume,revenue,actual_finance,runtut_plan_actuals(volume)')
            .eq('workspace_id',workspace).eq('kind','service').eq('active',true).not('pic_id','is',null)
            .gte('period',view.start_month).lte('period',view.end_month).order('period').order('key')
            .range(offset,offset+499).returns<Target[]>().abortSignal(abort.signal);
          if (result.error) throw result.error;
          targets.push(...(result.data ?? []));
          if ((result.data?.length ?? 0)<500) break;
        }
        const automatic: Record<string, VisitActual> = {};
        const availablePeriods = periods.filter(period => targets.some(row => row.period===period));
        for (let i=0;i<availablePeriods.length && !abort.signal.aborted;i+=3) {
          const queries = await Promise.all(availablePeriods.slice(i,i+3).map(period =>
            client.rpc('runtut_plan_simrs_actual',{p_workspace:workspace,p_period:period})
              .returns<Record<string,VisitActual>>().abortSignal(abort.signal)));
          for (const result of queries) {
            if (result.error) throw result.error;
            Object.assign(automatic,result.data);
          }
        }
        if (!abort.signal.aborted) setLoaded({targets,automatic});
      } catch { if (!abort.signal.aborted) setError('Data analitik gagal dimuat. Coba lagi.'); }
    })();
    return () => abort.abort();
  },[client,workspace,view.start_month,view.end_month,refresh]);

  function choose(config: Config, id?: string) { setDraft(config); setView(config); setSavedId(id); setNotice(''); setSettingsError(''); }
  function validate() {
    if (!analyticsMonths(draft.start_month,draft.end_month).length) {
      setSettingsError('Pilih maksimal 12 bulan dengan urutan periode yang benar.'); return false;
    }
    return true;
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validate() || !draft.name.trim() || busy) return;
    setBusy(true); setSettingsError(''); setNotice('');
    try {
      const payload: Config = { name:draft.name.trim(),metric:draft.metric,grouping:draft.grouping,chart:draft.chart,
        unit:draft.unit,start_month:draft.start_month,end_month:draft.end_month };
      const table=client.from('runtut_saved_analytics');
      const result = await (savedId ? table.update(payload).eq('workspace_id',workspace).eq('id',savedId)
        : table.insert({...payload,workspace_id:workspace})).select('id').single();
      if (result.error || !result.data) throw result.error;
      setSavedId(result.data.id); setView(payload); setNotice('Analisis disimpan.'); reload(n=>n+1);
    } catch { setSettingsError('Analisis gagal disimpan. Periksa izin dan coba lagi.'); }
    finally { setBusy(false); }
  }
  const points = loaded ? buildAnalyticsPoints(loaded,view) : [];
  const minimum = Math.min(0,...points.map(point=>point.actual ?? 0));
  const maximum = Math.max(1,...points.flatMap(point=>[point.target,point.actual ?? 0]));
  const position = (value: number) => (value-minimum)/(maximum-minimum)*100;
  const barStyle = (value: number) => ({
    marginInlineStart: Math.min(position(value), position(0))+'%',
    width: Math.abs(position(value)-position(0))+'%',
  });
  return <section className="space-y-4" aria-label="Analitik Manager">
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => choose(presets('volume'))}>Volume vs Target</Button>
      <Button variant="secondary" onClick={() => choose(presets('revenue'))}>Pendapatan vs Target</Button>
    </div>
    <label className="grid max-w-md gap-1 text-sm">Analisis tersimpan
      <select className={control} value={savedId ?? ''} onChange={e => {
        const value=saved.find(item=>item.id===e.target.value);
        if(value) choose(value,value.id); else choose(presets(view.metric));
      }}><option value="">Analisis baru</option>{saved.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>
    </label>
    <details className="space-y-3 rounded-xl border border-emerald-100 bg-emerald-50/40 p-3">
      <summary className="cursor-pointer font-semibold">Buat atau ubah analisis</summary>
      <form className="analytics-form" onSubmit={save}>
        <label>Nama analisis<input className={control} maxLength={100} required value={draft.name}
          onChange={e=>setDraft({...draft,name:e.target.value})} /></label>
        <label>Metrik<select className={control} value={draft.metric}
          onChange={e=>setDraft({...draft,metric:e.target.value as Metric})}><option value="volume">Volume</option><option value="revenue">Pendapatan</option></select></label>
        <label>Kelompokkan<select className={control} value={draft.grouping} onChange={e=>{
          const grouping=e.target.value as Grouping; setDraft({...draft,grouping,chart:grouping!=='month'&&draft.chart==='line'?'bar':draft.chart});
        }}><option value="month">Bulan</option><option value="unit">Unit</option><option value="service">Layanan</option></select></label>
        <label>Tampilan<select className={control} value={draft.chart} onChange={e=>setDraft({...draft,chart:e.target.value as Chart})}>
          <option value="table">Tabel</option><option value="bar">Grafik batang</option>{draft.grouping==='month'&&<option value="line">Grafik garis</option>}</select></label>
        <label>Bulan awal<input className={control} type="month" required value={draft.start_month.slice(0,7)}
          onChange={e=>setDraft({...draft,start_month:e.target.value+'-01'})} /></label>
        <label>Bulan akhir<input className={control} type="month" required value={draft.end_month.slice(0,7)}
          onChange={e=>setDraft({...draft,end_month:e.target.value+'-01'})} /></label>
        <label>Unit<select className={control} value={draft.unit} onChange={e=>setDraft({...draft,unit:e.target.value})}>
          <option value="">Semua unit</option>{planUnits.map(unit=><option key={unit}>{unit}</option>)}</select></label>
        <div className="flex flex-wrap items-end gap-2">
          <Button type="button" variant="secondary" onClick={() => { if(validate()){setView(draft);setSettingsError('');} }}>Pratinjau</Button>
          <Button type="submit" disabled={busy}>{savedId ? 'Simpan perubahan' : 'Simpan analisis'}</Button>
        </div>
      </form>
    </details>
    {settingsError && <p role="alert" className="text-sm text-red-800">{settingsError}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    <div className="space-y-3 rounded-xl border border-slate-200 p-3">
      <h2 className="font-semibold">{view.name}</h2>
      <p className="text-sm text-slate-600">Target alokasi aktif dibandingkan dengan aktual yang tersedia. Cakupan mengikuti akses akun.</p>
      {error ? <p role="alert">{error} <button className={control} onClick={()=>reload(n=>n+1)}>Coba lagi</button></p>
        : !loaded ? <p role="status">Memuat data analitik…</p>
        : points.length === 0 ? <p>Belum ada target layanan aktif yang bisa ditampilkan.</p>
        : <>
          {view.chart !== 'table' && <p className="analytics-legend"><span>Aktual</span><span>Target</span></p>}
          {view.chart === 'line' && <LineChart points={points} />}
          {view.chart === 'bar' && <ul className="analytics-bars">{points.map(point => <li key={point.label}>
            <strong>{point.label}</strong>
            <div className="analytics-tracks" aria-hidden="true">
              <div><i style={barStyle(point.actual??0)} /></div>
              <div><i style={barStyle(point.target)} /></div>
            </div>
            <small>Aktual {format(view.metric,point.actual)} · Target {format(view.metric,point.target)}</small>
          </li>)}</ul>}
          <div className="analytics-table"><table>
            <caption className="sr-only">Data {view.name}</caption>
            <thead><tr><th>Kelompok</th><th>Aktual</th><th>Target</th><th>Cakupan aktual</th></tr></thead>
            <tbody>{points.map(point=><tr key={point.label}><th scope="row">{point.label}</th>
              <td>{format(view.metric,point.actual)}</td><td>{format(view.metric,point.target)}</td>
              <td>{point.loaded} dari {point.total} target</td></tr>)}</tbody>
          </table></div>
        </>}
    </div>
  </section>;
}
