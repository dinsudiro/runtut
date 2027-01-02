import RowName from './components/RowName';
import ListTools, { SortHead, useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { dateBases, type DateBasis } from './dateBasis';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Card, CardHeader, CardContent } from './components/affectui/card-clean';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import './workspace-plan.css';
import WorkspaceSimrsRules from './WorkspaceSimrsRules';
import { PicAccountSelect, type PlanPicProfile } from './PicAccounts';
import { planUnits, readPlanWorkbook, type PlanKind, type PlanTarget } from './workspaceWorkbook';

type Scope = { client: SupabaseClient; workspace: string; userId: string; canManage: boolean; readOnly?: boolean };
type Actual = { volume: number; evidence: string; revision: number; updated_at: string };
type SimrsActual = { mapped: boolean; rs_volume: number | null; rs_revenue: number | null; volume: number | null; revenue: number | null };
type Target = PlanTarget & { runtut_plan_actuals: Actual | Actual[] | null; pic_profile_id?: string | null };
type Member = { id: string; name: string };
export const workspaceTargetKinds: [PlanKind, string][] = [['service','Target Layanan'],['program','Proker Rutin'],['kpi','KPI Pendukung']];
const nf = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const money = (x: number | null | undefined) => x == null ? '—' : 'Rp' + nf.format(x);
const count = (x: number | null | undefined, percent = false) => x == null ? '—' : nf.format(percent ? x * 100 : x) + (percent ? '%' : '');
const actualOf = (row: Target) => Array.isArray(row.runtut_plan_actuals) ? row.runtut_plan_actuals[0] : row.runtut_plan_actuals ?? undefined;
const hasPic = (row: Target) => Boolean(row.pic_id || row.pic_profile_id);
const isActive = (row: Target) => row.active && hasPic(row);
function currentStatus(row: Target, simrs?: SimrsActual) {
  if (!hasPic(row)) return 'PIC belum ditetapkan';
  if (!isActive(row)) return 'Usulan';
  if (simrs?.mapped) {
    if (simrs.volume == null || simrs.revenue == null) return 'Aktual PIC belum teratribusi';
    return simrs.volume < (row.volume ?? 0) || simrs.revenue < (row.revenue ?? 0)
      ? 'Ada sisa target' : 'Tercapai';
  }
  const actual = actualOf(row);
  if (!actual || (row.kind === 'service' && row.actual_finance == null)) return 'Belum di-update';
  return (row.volume != null && actual.volume < row.volume) ||
    (row.kind === 'service' && row.revenue != null && row.actual_finance! < row.revenue)
    ? 'Ada sisa target' : 'Tercapai';
}
function statusTone(status: string): BadgeTone {
  if (status === 'Tercapai') return 'success';
  if (status === 'Ada sisa target') return 'info';
  return status === 'Usulan' ? 'neutral' : 'warning';
}
function Metric({ label, actual, target, format = count, showProgress = true, targetLabel = 'Target' }: {
  label: string; actual: number | null | undefined; target: number | null;
  format?: (value: number | null | undefined) => string; showProgress?: boolean; targetLabel?: string;
}) {
  const percentage = actual != null && target != null && target > 0 ? Math.round(actual / target * 100) : null;
  return <div className="plan-metric">
    <div className="plan-metric-label"><span>{label}</span>
      {showProgress && percentage != null && <span>{nf.format(percentage)}%</span>}</div>
    <strong>{format(actual)}</strong>
    <span className="plan-metric-target">{targetLabel} {format(target)}</span>
    {showProgress && percentage != null && <progress aria-label={'Capaian ' + label} max={100}
      value={Math.max(0, Math.min(100, percentage))} />}
  </div>;
}

function Detail({ client, workspace, row, userId, canManage, readOnly = false, manage, basis, onClose, onSaved, simrs, onRefreshSimrs, profiles }: Scope & {
  basis: DateBasis; row: Target; manage: boolean; onClose: () => void; onSaved: () => void; simrs?: SimrsActual; onRefreshSimrs: () => void; profiles: PlanPicProfile[];
}) {
  const [pic, setPic] = useState(row.pic_profile_id ? 'profile:' + row.pic_profile_id : row.pic_id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const actual = actualOf(row);
  const editing = manage && canManage;
  const canRecord = !readOnly && !simrs?.mapped && isActive(row) && (canManage || (row.kind !== 'service' && row.pic_id === userId));
  const percent = row.measure === '%';
  const serviceLine = row.kind === 'service' ? Number((JSON.parse(row.key) as string[])[2]) : 0;
  const shownVolume = simrs?.mapped ? simrs.volume : actual?.volume;
  const shownRevenue = simrs?.mapped ? simrs.revenue : row.actual_finance;
  const details = row.kind === 'service'
    ? [['Target RS', count(row.rs_volume) + ' · ' + money(row.rs_revenue)],
      ['Direktorat Marketing', count(row.volume) + ' · ' + money(row.revenue)],
      ['Aktual RS SIMRS', simrs?.mapped && canManage ? count(simrs.rs_volume) + ' · ' + money(simrs.rs_revenue) : null],
      ['Sisa volume', shownVolume != null && row.volume != null ? count(Math.max(0, row.volume - shownVolume)) : '—'],
      ['Sisa revenue', shownRevenue != null && row.revenue != null ? money(Math.max(0, row.revenue - shownRevenue)) : '—']]
    : [['Indikator', row.indicator], ['Pagu', row.kind === 'program' ? money(row.budget) : null],
      ['Pendukung', row.support], ['Target terkait', row.related]];
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const numeric = (name: string) => {
      const value = fields.get(name);
      return value == null || value === '' ? null : Number(value);
    };
    setBusy(true); setError('');
    try {
      if (editing) {
        const volume = numeric('volume');
        const revenue = numeric('finance');
        const active = fields.has('active');
        if (active && (!pic || volume == null)) throw new Error('Pilih PIC dan isi target sebelum mengaktifkan.');
        const result = await client.from('runtut_plan_targets').update({
          pic_id: pic.startsWith('profile:') ? null : pic || null,
          pic_profile_id: pic.startsWith('profile:') ? pic.slice('profile:'.length) : null,
          active, volume: volume == null ? null : volume / (percent ? 100 : 1),
          ...(row.kind === 'service' ? { revenue } : {}),
        }).eq('workspace_id', workspace).eq('key', row.key).select('key').single();
        if (result.error) throw result.error;
      } else if (canRecord) {
        const evidence = String(fields.get('evidence') ?? '').trim();
        const value = numeric('volume');
        if (!evidence || value == null) throw new Error('Isi aktual dan referensi bukti.');
        const result = await client.rpc('runtut_plan_record', {
          p_workspace: workspace, p_key: row.key, p_volume: value / (percent ? 100 : 1),
          p_evidence: evidence, p_finance: canManage ? numeric('finance') : null,
          p_revision: actual?.revision ?? 0,
        });
        if (result.error) throw result.error;
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan. Muat ulang data jika ada perubahan dari pengguna lain.');
    } finally { setBusy(false); }
  }
  return <section id="plan-selected-detail" tabIndex={-1} className="plan-detail space-y-3" aria-label="Detail target">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-lg font-semibold">{row.title}</h3>
      <Button variant="ghost" type="button" onClick={onClose}>Tutup detail</Button>
    </div>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {[...details, ['Unit', row.unit], ['PIC usulan', row.suggested_pic], ['Status', currentStatus(row, simrs)], ['Aktual otomatis', row.kind === 'service' ? simrs?.mapped ? `SIMRS berdasarkan tanggal ${basis} dan atribusi PIC` : 'Aturan SIMRS belum terpasang' : null],
        ['Sumber aktual', row.source], ['Sumber keuangan', row.finance_source], ['Bukti manual terakhir', simrs?.mapped ? null : actual?.evidence],
        ['Update manual terakhir', actual && !simrs?.mapped ? new Date(actual.updated_at).toLocaleString('id-ID') : null]]
        .filter(([, value]) => value).map(([name, value]) => <div key={name}><dt className="text-muted">{name}</dt><dd className="break-words font-medium">{value}</dd></div>)}
    </dl>
    {editing && serviceLine >= 21 && serviceLine <= 41 && serviceLine !== 36 &&
      <WorkspaceSimrsRules client={client} workspace={workspace} line={serviceLine} onChange={onRefreshSimrs} />}
    {(editing || canRecord) && <form className="grid gap-3 border-t border-line pt-3" onSubmit={save}>
      {editing && <PicAccountSelect client={client} workspace={workspace} value={pic} label="PIC target" profiles={profiles}
        disabled={busy} emptyLabel="Pilih akun PIC" onChange={setPic} />}
      <label className="rt-label">{editing ? 'Target ' : 'Aktual '}{row.kind === 'service' ? 'volume' : row.measure ?? 'proses'}
        <input name="volume" type="number" className="rt-input" step="any" min="0"
          max={editing && row.kind === 'service' ? row.rs_volume ?? undefined : percent ? 100 : undefined}
          required={!editing || row.kind === 'service'}
          defaultValue={(editing ? row.volume : actual?.volume) == null ? '' : (editing ? row.volume! : actual!.volume) * (percent ? 100 : 1)} />
      </label>
      {canManage && (row.kind === 'service' || (!editing && row.kind === 'program')) &&
        <label className="rt-label">{row.kind === 'program' ? 'Realisasi biaya' : editing ? 'Target revenue' : 'Aktual revenue'} (Rp)
          <input name="finance" type="number" min="0" step="any" required={row.kind === 'service'} className="rt-input"
            max={editing ? row.rs_revenue ?? undefined : undefined}
            defaultValue={(editing ? row.revenue : row.actual_finance) ?? ''} />
        </label>}
      {editing ? <label className="text-sm"><input type="checkbox" name="active" defaultChecked={row.active} /> Aktifkan target</label>
        : <label className="rt-label">Bukti / referensi aktual
          <input name="evidence" className="rt-input" maxLength={500} defaultValue={actual?.evidence ?? ''} required />
        </label>}
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      <Button type="submit" className="justify-self-start" loading={busy} disabled={busy}>Simpan {editing ? 'target' : 'capaian'}</Button>
    </form>}
  </section>;
}

// Capaian dibandingkan sebagai persentase dari targetnya supaya satuan yang berbeda tetap bisa diurutkan.
const reached = (actual: number | null | undefined, target: number | null | undefined) => actual == null || !target ? null : actual / target;

export default function WorkspacePlan(props: Scope & { kind: PlanKind; defaultUnit?: string | null }) {
  const { client, workspace, canManage, kind } = props;
  const [manage, setManage] = useState(false);
  const [profiles, setProfiles] = useState<PlanPicProfile[]>([]);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const resultNotice = useRef<HTMLParagraphElement | null>(null);
  const [period, setPeriod] = useState('2027-01');
  const [unit, setUnit] = useState(props.defaultUnit ?? '');
  const [basis, setBasis] = useState<DateBasis>('keluar');
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 960px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 960px)');
    const update = () => setWide(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [layout, setLayout] = useState<'list' | 'board'>('list');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [attention, setAttention] = useState(false);
  const [rows, setRows] = useState<Target[] | null>(null);
  const [selected, setSelected] = useState<Target | null>(null);
  useEffect(() => { setSelected(null); }, [kind, manage]);
  const [preview, setPreview] = useState<PlanTarget[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [simrs, setSimrs] = useState<Record<string, SimrsActual>>({});
  const [simrsError, setSimrsError] = useState(false);
  const [simrsRefresh, reloadSimrs] = useState(0);
  const [coordinators, setCoordinators] = useState<Record<string, string>>({});
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    setRows(null); setError('');
    let request = client.from('runtut_plan_targets').select('*,runtut_plan_actuals(volume,evidence,revision,updated_at)')
      .eq('workspace_id', workspace).eq('period', period + '-01').order('title').order('key').limit(1000);
    if (unit) request = request.eq('unit', unit);
    void Promise.resolve(request.returns<Target[]>().abortSignal(controller.signal)).then(result => {
      if (controller.signal.aborted) return;
      if (result.error) setError('Target workspace gagal dimuat.');
      else setRows(result.data ?? []);
    }).catch(() => { if (!controller.signal.aborted) setError('Target workspace gagal dimuat.'); });
    return () => controller.abort();
  }, [client, workspace, period, unit, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    setSimrs({}); setSimrsError(false);
    void Promise.resolve(client.rpc('runtut_plan_simrs_actual', { p_workspace: workspace, p_period: period + '-01', p_basis: basis })
      .returns<Record<string, SimrsActual>>().abortSignal(controller.signal)).then(result => {
      if (controller.signal.aborted) return;
      if (result.error) setSimrsError(true);
      else setSimrs(result.data ?? {});
    }).catch(() => { if (!controller.signal.aborted) setSimrsError(true); });
    return () => controller.abort();
  }, [client, workspace, period, basis, refresh, simrsRefresh]);

  useEffect(() => {
    const controller = new AbortController();
    if (canManage) void Promise.resolve(client.from('runtut_plan_coordinators').select('unit,user_id')
      .eq('workspace_id', workspace).abortSignal(controller.signal)).then(result => {
      if (!controller.signal.aborted && result.data) setCoordinators(Object.fromEntries(result.data.map(row => [row.unit, row.user_id])));
    }).catch(() => {});
    if (canManage) void Promise.resolve(client.rpc('runtut_plan_pic_profiles', { w: workspace })
      .returns<PlanPicProfile[]>().abortSignal(controller.signal)).then(result => {
        if (!controller.signal.aborted && result.data) setProfiles(result.data);
      }).catch(() => {});
    void Promise.resolve(client.rpc('hospitalops_pic_members', { target_workspace: workspace })
      .returns<Member[]>().abortSignal(controller.signal)).then(result => {
      if (!controller.signal.aborted && result.data) setMemberNames(Object.fromEntries(result.data.map(person => [person.id, person.name])));
    }).catch(() => {});
    return () => controller.abort();
  }, [client, workspace, canManage, refresh]);

  async function importTargets() {
    if (!canManage || !preview) return;
    setBusy(true); setNotice('');
    try {
      const input = preview.map(row => ({ ...row, workspace_id: workspace }));
      const result = await client.from('runtut_plan_targets').upsert(input, {
        onConflict: 'workspace_id,key', ignoreDuplicates: true, count: 'exact',
      });
      if (result.error) throw result.error;
      setNotice((result.count ?? input.length) + ' usulan baru tersimpan. Impor ulang mempertahankan target yang sudah ada.');
      setPreview(null); setRefresh(n => n + 1);
    } catch { setNotice('Impor gagal. Periksa akses workspace dan coba lagi.'); }
    finally { setBusy(false); }
  }
  async function setCoordinator(group: string, id: string) {
    if (!canManage || !id) return;
    setBusy(true);
    try {
      const result = await client.from('runtut_plan_coordinators').upsert({ workspace_id: workspace, unit: group, user_id: id },
        { onConflict: 'workspace_id,unit' });
      if (result.error) throw result.error;
      setCoordinators(current => ({ ...current, [group]: id }));
      setNotice('Koordinator unit disimpan.');
    } catch { setNotice('Koordinator gagal disimpan.'); }
    finally { setBusy(false); }
  }
  const pending = rows?.filter(row => isActive(row) && currentStatus(row, simrs[row.key]) !== 'Tercapai') ?? [];
  const group = rows?.filter(row => row.kind === kind) ?? [];
  const groupPending = pending.filter(row => row.kind === kind);
  const term = query.trim().toLowerCase();
  const statuses = [...new Set(group.map(row => currentStatus(row, simrs[row.key])))].sort();
  const sorting = useSort<Target>([{ id: 'title', label: 'Nama target', value: row => row.title }, { id: 'status', label: 'Status', value: row => currentStatus(row, simrs[row.key]) }, { id: 'pic', label: 'PIC', value: row => rowOwner(row).replace('—', '') },
    { id: 'volume', label: kind === 'service' ? 'Capaian volume' : 'Capaian', value: row => reached(rowMetrics(row)[0], row.volume), desc: true },
    ...(kind === 'kpi' ? [] : [{ id: 'finance', label: kind === 'service' ? 'Revenue' : 'Biaya', value: (row: Target) => rowMetrics(row)[1], desc: true }])], 'Nama A ke Z');
  const shown = sorting.sort((attention ? groupPending : group).filter(row => (!status || currentStatus(row, simrs[row.key]) === status)
    && (!term || [row.title, row.unit, row.payer, rowOwner(row)].some(text => text?.toLowerCase().includes(term)))));
  const activeCount = group.filter(isActive).length;
  const view = workspaceTargetKinds.find(([value]) => value === kind)?.[1];
  function focusDetail() {
    requestAnimationFrame(() => document.getElementById('plan-selected-detail')?.focus());
  }
  function toggleDetail(row: Target, trigger: HTMLButtonElement) {
    detailTrigger.current = trigger;
    const opening = selected?.key !== row.key;
    setSelected(opening ? row : null);
    if (opening) focusDetail();
  }
  const details = (row: Target) => <Detail key={row.key} {...props} basis={basis} row={row} manage={manage} simrs={simrs[row.key]} profiles={profiles}
    onRefreshSimrs={() => reloadSimrs(n => n + 1)} onClose={() => {
      setSelected(null);
      requestAnimationFrame(() => detailTrigger.current?.focus());
    }}
    onSaved={() => {
      setSelected(null); setRefresh(n => n + 1); setNotice('Perubahan disimpan.');
      requestAnimationFrame(() => resultNotice.current?.focus());
    }} />;
  function rowMetrics(row: Target) {
    const automatic = simrs[row.key];
    const actual = actualOf(row);
    return row.kind === 'service'
      ? [automatic?.mapped ? automatic.volume : actual?.volume, automatic?.mapped ? automatic.revenue : row.actual_finance]
      : [actual?.volume, row.actual_finance];
  }
  function rowOwner(row: Target) {
    return profiles.find(profile => profile.id === row.pic_profile_id)?.name || (row.pic_id && memberNames[row.pic_id]) || row.suggested_pic || '—';
  }
  function card(row: Target) {
    const automatic = simrs[row.key];
    const status = currentStatus(row, automatic);
    const open = selected?.key === row.key;
    const [volume, finance] = rowMetrics(row);
    return <Card as="li" key={row.key} selected={open} className="plan-target">
      <CardHeader title={row.title} description={[row.unit, row.payer].filter(Boolean).join(' · ')}
        action={<Badge size="md" dot tone={statusTone(status)}>{status}</Badge>} />
      <CardContent>
        <div className="plan-metrics">
          {row.kind === 'service' ? <>
            <Metric label="Volume" actual={volume} target={row.volume} />
            <Metric label="Revenue" actual={finance} target={row.revenue} format={money} />
          </> : <>
            <Metric label={row.measure ? 'Capaian · ' + row.measure : 'Capaian'} actual={volume} target={row.volume}
              format={value => count(value, row.measure === '%')} />
            {row.kind === 'program' && <Metric label="Realisasi biaya" actual={finance} target={row.budget}
              targetLabel="Pagu" format={money} showProgress={false} />}
          </>}
        </div>
        <div className="plan-card-footer">
          <div><span>{hasPic(row) ? 'PIC' : row.suggested_pic ? 'PIC usulan' : 'PIC'}</span> <strong>{rowOwner(row)}</strong>
            {row.kind === 'service' && <span className="plan-source">{automatic?.mapped ? 'SIMRS terhubung' : 'Pemetaan SIMRS belum ada'}</span>}</div>
          <Button variant="secondary" size="sm" aria-expanded={open} aria-label={(open ? 'Tutup detail ' : 'Detail ') + row.title}
            onClick={event => toggleDetail(row, event.currentTarget)}>{open ? 'Tutup' : 'Detail'}</Button>
        </div>
        {open && details(row)}
      </CardContent>
    </Card>;
  }
  const lanes = [
    { title: 'Usulan', items: shown.filter(row => !isActive(row)) },
    { title: 'Menunggu aktual', items: shown.filter(row => isActive(row) &&
      ['Belum di-update', 'Aktual PIC belum teratribusi'].includes(currentStatus(row, simrs[row.key]))) },
    { title: 'Dalam pencapaian', items: shown.filter(row => currentStatus(row, simrs[row.key]) === 'Ada sisa target') },
    { title: 'Tercapai', items: shown.filter(row => currentStatus(row, simrs[row.key]) === 'Tercapai') },
  ];
  return <section className="workspace-plan plan-shell" aria-label="Monitoring target">
    <div className="plan-main space-y-5">
    <Card as="section" className="plan-toolbar" aria-label="Filter dan pengaturan">
      {manage && <div className="plan-toolbar-top"><div><h3>Kelola Target</h3>
        <p>Susun alokasi dan tetapkan PIC per layanan.</p></div></div>}
      <div className="plan-filters">
        <label>Periode<input type="month" value={period} onChange={e => { if (e.target.value) setPeriod(e.target.value); setSelected(null); }} /></label>
        <label>Unit<select value={unit} onChange={e => { setUnit(e.target.value); setSelected(null); }}>
          <option value="">Semua unit</option>{planUnits.map(name => <option key={name}>{name}</option>)}
        </select></label>
        {kind === 'service' && <label>Aktual berdasarkan<select value={basis} onChange={e => setBasis(e.target.value as DateBasis)}>
          {dateBases.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select></label>}
        {canManage && <Button variant={manage ? 'secondary' : 'primary'} aria-pressed={manage}
          onClick={() => setManage(!manage)}>{manage ? 'Kembali ke monitoring' : 'Kelola Target'}</Button>}
      </div>
    </Card>
    {manage && canManage && <Card as="section" aria-label="Pengaturan target">
      <CardHeader title="Pengaturan target" />
      <CardContent className="space-y-3">
        <label className="grid gap-2 text-sm">Impor draft alokasi Excel
          <input type="file" accept=".xlsx" disabled={busy} onChange={async e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setBusy(true); setPreview(null); setNotice('');
            try { setPreview(await readPlanWorkbook(file)); }
            catch (e) { setNotice(e instanceof Error ? e.message : 'Draft Excel gagal dibaca.'); }
            finally { setBusy(false); }
          }} />
        </label>
        {preview && <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{preview.length} entri akan diimpor sebagai usulan.</span>
          <Button loading={busy} disabled={busy} onClick={() => void importTargets()}>Simpan usulan</Button>
          <Button variant="ghost" disabled={busy} onClick={() => setPreview(null)}>Batal</Button>
        </div>}
        <details><summary className="cursor-pointer text-sm font-medium">Koordinator unit</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">{planUnits.map(group => <PicAccountSelect key={group}
            client={client} workspace={workspace} value={coordinators[group] ?? ''} label={group}
            disabled={busy} emptyLabel="Pilih koordinator" onChange={id => void setCoordinator(group, id)} />)}</div>
        </details>
      </CardContent>
    </Card>}
    {notice && <p ref={resultNotice} tabIndex={-1} role="status" className="plan-notice">{notice}</p>}
    {!manage && rows && group.length > 0 && <section className="space-y-3" aria-label="Ringkasan periode">
      <div className="plan-summary">
        <Card><CardContent><span>Target aktif</span><strong>{nf.format(activeCount)}</strong></CardContent></Card>
        <Card><CardContent><span>Tercapai</span><strong>{nf.format(activeCount - groupPending.length)}</strong>
          {activeCount > 0 && <progress aria-label="Proporsi target tercapai" value={activeCount - groupPending.length} max={activeCount} />}</CardContent></Card>
        <Card><CardContent><span>Perlu tindak lanjut</span><strong>{nf.format(groupPending.length)}</strong></CardContent></Card>
      </div>
      {groupPending.length > 0 && <Card as="section" aria-label="Prioritas periode">
        <CardHeader title="Perlu ditindaklanjuti" />
        <CardContent>
          <ul className="plan-priorities">
            {groupPending.slice(0, 3).map(row => <li key={row.key}>
              <button type="button" onClick={event => {
                detailTrigger.current = event.currentTarget;
                setLayout('list');
                setSelected(row);
                requestAnimationFrame(() => {
                  const detail = document.getElementById('plan-selected-detail');
                  detail?.focus({ preventScroll: true });
                  detail?.scrollIntoView({ block: 'nearest' });
                });
              }}><span>{row.title}<small>{row.unit} · {rowOwner(row)}</small></span>
                <Badge size="md" dot tone={statusTone(currentStatus(row, simrs[row.key]))}>{currentStatus(row, simrs[row.key])}</Badge></button>
            </li>)}
          </ul>
        </CardContent>
      </Card>}
    </section>}

    <div className="plan-viewbar">
      <nav className="plan-segments" aria-label="Tampilan target">
        {(['list','board'] as const).map(value => <button key={value} type="button"
          aria-pressed={layout === value} onClick={() => { setLayout(value); setSelected(null); }}>
          {value === 'list' ? 'Daftar' : 'Board'}
        </button>)}
      </nav>
      <Button variant="secondary" size="sm" aria-pressed={attention}
        onClick={() => { setAttention(!attention); setSelected(null); }}>Perlu tindak lanjut ({groupPending.length})</Button>
    </div>
    {!!group.length && <ListTools active={Number(Boolean(status))} sorting={sorting} search={<label className="rt-label">Cari target<input type="search" className="rt-input" value={query} maxLength={160} placeholder="Nama, unit, penjamin, atau PIC" onChange={event => { setQuery(event.target.value); setSelected(null); }} /></label>}>
      <label className="rt-label">Status<select className="rt-input" value={status} onChange={event => { setStatus(event.target.value); setSelected(null); }}>
        <option value="">Semua status</option>{status && !statuses.some(name => name === status) && <option>{status}</option>}{statuses.map(name => <option key={name}>{name}</option>)}</select></label>
    </ListTools>}
    <div className="plan-results-head">
      <div>{rows && <p>{shown.length} ditampilkan · {activeCount} aktif{canManage ? ' · ' + (group.length - activeCount) + ' usulan' : ''}</p>}</div>
      {kind === 'service' && <Button variant="ghost" size="sm" onClick={() => reloadSimrs(n => n + 1)}>Muat ulang aktual SIMRS</Button>}
    </div>
    {kind === 'service' && simrsError && <p role="alert" className="rt-notice" data-tone="danger">Aktual SIMRS gagal dimuat.</p>}
    {error ? <Card><CardContent className="plan-empty"><p role="alert" className="rt-notice" data-tone="danger">{error}</p><Button variant="secondary" onClick={() => setRefresh(n => n + 1)}>Coba lagi</Button></CardContent></Card>
      : !rows ? <Card><CardContent className="plan-empty"><LoadingRows label="Memuat target…" /></CardContent></Card>
      : !shown.length ? <Card><CardContent className="plan-empty"><p>{term || status ? 'Tidak ada target yang cocok.' : attention ? 'Belum ada target yang perlu ditindaklanjuti pada pilihan ini.' : 'Belum ada target untuk periode dan unit ini.'}</p></CardContent></Card> : null}
    {!!shown.length && (layout === 'board' ? <div className="plan-board">
      {lanes.map(lane => <section key={lane.title} className="plan-lane" aria-label={lane.title}>
        <h4><Badge size="md" dot tone={lane.title === 'Tercapai' ? 'success' : lane.title === 'Dalam pencapaian' ? 'info' : lane.title === 'Usulan' ? 'neutral' : 'warning'}>{lane.title}</Badge> <span>{nf.format(lane.items.length)}</span></h4>
        {lane.items.length ? <ul>{lane.items.map(card)}</ul> : <p>Belum ada target.</p>}
      </section>)}
    </div> : wide ? <div className="plan-table-wrap" role="region" tabIndex={0} aria-label="Daftar target">
        <table className="plan-table">
          <caption className="sr-only">{view}</caption>
          <thead><tr><SortHead sorting={sorting} id="title">Target</SortHead><SortHead sorting={sorting} id="status">Status</SortHead><SortHead sorting={sorting} id="pic">PIC</SortHead>
            <SortHead sorting={sorting} id="volume">{kind === 'service' ? 'Volume' : 'Capaian'}</SortHead>
            {kind !== 'kpi' && <SortHead sorting={sorting} id="finance">{kind === 'service' ? 'Revenue' : 'Biaya'}</SortHead>}
            <th scope="col"><span className="sr-only">Tindakan</span></th></tr></thead>
          {shown.map(row => {
            const open = selected?.key === row.key;
            const status = currentStatus(row, simrs[row.key]);
            const [volume, finance] = rowMetrics(row);
            const percent = row.measure === '%';
            return <tbody key={row.key}>
              <tr>
                <th scope="row"><RowName>{row.title}</RowName><small>{[row.unit,row.payer].filter(Boolean).join(' · ')}</small></th>
                <td><Badge size="md" dot tone={statusTone(status)}>{status}</Badge></td>
                <td>{rowOwner(row)}</td>
                <td className="plan-table-number">{count(volume,percent)}<small>Target {count(row.volume,percent)}</small>
                  {volume != null && row.volume != null && row.volume > 0 && <progress
                    aria-label="Capaian volume" max={row.volume} value={Math.min(row.volume, Math.max(0, volume))} />}</td>
                {kind !== 'kpi' && <td className="plan-table-number">{money(finance)}<small>{kind === 'service' ? 'Target ' + money(row.revenue) : 'Pagu ' + money(row.budget)}</small>
                  {kind === 'service' && finance != null && row.revenue != null && row.revenue > 0 && <progress
                    aria-label="Capaian pendapatan" max={row.revenue} value={Math.min(row.revenue, Math.max(0, finance))} />}</td>}
                <td><Button variant="secondary" size="sm" aria-expanded={open} aria-label={(open ? 'Tutup detail ' : 'Detail ') + row.title}
                  onClick={event => toggleDetail(row, event.currentTarget)}>{open ? 'Tutup' : 'Detail'}</Button></td>
              </tr>
              {open && <tr><td colSpan={kind === 'kpi' ? 5 : 6}>{details(row)}</td></tr>}
            </tbody>;
          })}
        </table>
      </div> : <ul className="plan-mobile-list">{shown.map(card)}</ul>)}
    </div>
  </section>;
}
