import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import WorkspaceSimrsRules from './WorkspaceSimrsRules';
import { PicAccountSelect, picControl as control } from './PicAccounts';
import { planUnits, readPlanWorkbook, type PlanKind, type PlanTarget } from './workspaceWorkbook';

type Props = { client: SupabaseClient; workspace: string; userId: string; canManage: boolean };
type Actual = { volume: number; evidence: string; revision: number; updated_at: string };
type SimrsActual = { mapped: boolean; rs_volume: number | null; rs_revenue: number | null; volume: number | null; revenue: number | null };
type Target = PlanTarget & { runtut_plan_actuals: Actual | Actual[] | null };
type Member = { id: string; name: string };
const kinds: [PlanKind, string][] = [['service','Target Layanan'],['program','Proker Rutin'],['kpi','KPI Pendukung']];
const nf = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const money = (x: number | null | undefined) => x == null ? '—' : 'Rp' + nf.format(x);
const count = (x: number | null | undefined, percent = false) => x == null ? '—' : nf.format(percent ? x * 100 : x) + (percent ? '%' : '');
const actualOf = (row: Target) => Array.isArray(row.runtut_plan_actuals) ? row.runtut_plan_actuals[0] : row.runtut_plan_actuals ?? undefined;
const isActive = (row: Target) => row.active && !!row.pic_id;
function currentStatus(row: Target, simrs?: SimrsActual) {
  if (!row.pic_id) return 'PIC belum ditetapkan';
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
function progress(actual: number | null | undefined, target: number | null, format = count) {
  return format(actual) + ' / ' + format(target)
    + (actual != null && target != null && target > 0 ? ' · ' + nf.format(actual / target * 100) + '%' : '');
}

function Detail({ client, workspace, row, userId, canManage, manage, onClose, onSaved, simrs, onRefreshSimrs }: Props & {
  row: Target; manage: boolean; onClose: () => void; onSaved: () => void; simrs?: SimrsActual; onRefreshSimrs: () => void;
}) {
  const [pic, setPic] = useState(row.pic_id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const actual = actualOf(row);
  const editing = manage && canManage;
  const canRecord = !simrs?.mapped && isActive(row) && (canManage || (row.kind !== 'service' && row.pic_id === userId));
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
        if (active && (!pic || volume == null)) throw new Error('Pilih akun PIC dan isi target sebelum mengaktifkan.');
        const result = await client.from('runtut_plan_targets').update({
          pic_id: pic || null, active, volume: volume == null ? null : volume / (percent ? 100 : 1),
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
  return <section className="space-y-3 rounded-xl border border-slate-300 bg-white p-4" aria-label="Detail target">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-lg font-semibold">{row.title}</h3>
      <button className={control} type="button" onClick={onClose}>Tutup detail</button>
    </div>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {[...details, ['Unit', row.unit], ['PIC usulan', row.suggested_pic], ['Status', currentStatus(row, simrs)], ['Aktual otomatis', row.kind === 'service' ? simrs?.mapped ? 'SIMRS berdasarkan tanggal keluar dan atribusi PIC' : 'Aturan SIMRS belum terpasang' : null],
        ['Sumber aktual', row.source], ['Sumber keuangan', row.finance_source], ['Bukti manual terakhir', simrs?.mapped ? null : actual?.evidence],
        ['Update manual terakhir', actual && !simrs?.mapped ? new Date(actual.updated_at).toLocaleString('id-ID') : null]]
        .filter(([, value]) => value).map(([name, value]) => <div key={name}><dt className="text-slate-600">{name}</dt><dd className="break-words font-medium">{value}</dd></div>)}
    </dl>
    {editing && serviceLine >= 21 && serviceLine <= 41 && serviceLine !== 36 &&
      <WorkspaceSimrsRules client={client} workspace={workspace} line={serviceLine} onChange={onRefreshSimrs} />}
    {(editing || canRecord) && <form className="grid gap-3 border-t border-slate-200 pt-3" onSubmit={save}>
      {editing && <PicAccountSelect client={client} workspace={workspace} value={pic} label="Akun PIC"
        disabled={busy} emptyLabel="Pilih akun PIC" onChange={setPic} />}
      <label className="grid gap-1 text-sm">{editing ? 'Target ' : 'Aktual '}{row.kind === 'service' ? 'volume' : row.measure ?? 'proses'}
        <input name="volume" type="number" className={control} step="any" min="0"
          max={editing && row.kind === 'service' ? row.rs_volume ?? undefined : percent ? 100 : undefined}
          required={!editing || row.kind === 'service'}
          defaultValue={(editing ? row.volume : actual?.volume) == null ? '' : (editing ? row.volume! : actual!.volume) * (percent ? 100 : 1)} />
      </label>
      {canManage && (row.kind === 'service' || (!editing && row.kind === 'program')) &&
        <label className="grid gap-1 text-sm">{row.kind === 'program' ? 'Realisasi biaya' : editing ? 'Target revenue' : 'Aktual revenue'} (Rp)
          <input name="finance" type="number" min="0" step="any" required={row.kind === 'service'} className={control}
            max={editing ? row.rs_revenue ?? undefined : undefined}
            defaultValue={(editing ? row.revenue : row.actual_finance) ?? ''} />
        </label>}
      {editing ? <label className="text-sm"><input type="checkbox" name="active" defaultChecked={row.active} /> Aktifkan target</label>
        : <label className="grid gap-1 text-sm">Bukti / referensi aktual
          <input name="evidence" className={control} maxLength={500} defaultValue={actual?.evidence ?? ''} required />
        </label>}
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      <button className={control + ' justify-self-start'} disabled={busy}>Simpan {editing ? 'target' : 'capaian'}</button>
    </form>}
  </section>;
}

export default function WorkspacePlan(props: Props) {
  const { client, workspace, canManage } = props;
  const [period, setPeriod] = useState('2027-01');
  const [unit, setUnit] = useState('');
  const [kind, setKind] = useState<PlanKind>('service');
  const [manage, setManage] = useState(false);
  const [attention, setAttention] = useState(false);
  const [rows, setRows] = useState<Target[] | null>(null);
  const [selected, setSelected] = useState<Target | null>(null);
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
    void Promise.resolve(client.rpc('runtut_plan_simrs_actual', { p_workspace: workspace, p_period: period + '-01' })
      .returns<Record<string, SimrsActual>>().abortSignal(controller.signal)).then(result => {
      if (controller.signal.aborted) return;
      if (result.error) setSimrsError(true);
      else setSimrs(result.data ?? {});
    }).catch(() => { if (!controller.signal.aborted) setSimrsError(true); });
    return () => controller.abort();
  }, [client, workspace, period, refresh, simrsRefresh]);

  useEffect(() => {
    const controller = new AbortController();
    if (canManage) void Promise.resolve(client.from('runtut_plan_coordinators').select('unit,user_id')
      .eq('workspace_id', workspace).abortSignal(controller.signal)).then(result => {
      if (!controller.signal.aborted && result.data) setCoordinators(Object.fromEntries(result.data.map(row => [row.unit, row.user_id])));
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
  const shown = rows?.filter(row => row.kind === kind && (!attention || pending.includes(row))) ?? [];
  return <section className="space-y-4" aria-label="Monitoring target">
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 text-sm">Periode
        <input type="month" className={control} value={period} onChange={e => { if (e.target.value) setPeriod(e.target.value); setSelected(null); }} />
      </label>
      <label className="flex items-center gap-2 text-sm">Unit
        <select className={control} value={unit} onChange={e => { setUnit(e.target.value); setSelected(null); }}>
          <option value="">Semua unit</option>{planUnits.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      {canManage && <button className={control} aria-pressed={manage} onClick={() => { setManage(!manage); setSelected(null); }}>{manage ? 'Kembali ke monitoring' : 'Kelola Target'}</button>}
    </div>
    {manage && canManage && <div className="space-y-3 rounded-xl border border-slate-200 p-4">
      <label className="grid gap-1 text-sm">Impor draft alokasi Excel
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
      {preview && <p className="text-sm">{preview.length} entri akan diimpor sebagai usulan. <button className={control} disabled={busy} onClick={() => void importTargets()}>Simpan usulan</button>{' '}<button className={control} disabled={busy} onClick={() => setPreview(null)}>Batal</button></p>}
      <details><summary className="cursor-pointer text-sm font-medium">Koordinator unit</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">{planUnits.map(group => <PicAccountSelect key={group}
          client={client} workspace={workspace} value={coordinators[group] ?? ''} label={group}
          disabled={busy} emptyLabel="Pilih koordinator" onChange={id => void setCoordinator(group, id)} />)}</div>
      </details>
    </div>}
    {kind === 'service' && <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>{simrsError ? 'Aktual SIMRS gagal dimuat.' : 'Aktual SIMRS mengikuti pemetaan unit, penjamin, dan tindakan.'}</span>
      <button className={control} onClick={() => reloadSimrs(n => n + 1)}>Muat ulang aktual SIMRS</button>
    </div>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    <nav className="flex flex-wrap gap-2" aria-label="Kelompok target">
      {kinds.map(([value,label]) => <button key={value} className={control + (kind === value ? ' border-brand-900 font-semibold' : '')}
        aria-pressed={kind === value} onClick={() => { setKind(value); setSelected(null); }}>{label}</button>)}
      <button className={control} aria-pressed={attention} onClick={() => { setAttention(!attention); setSelected(null); }}>Perlu ditindaklanjuti ({pending.length})</button>
    </nav>
    {error ? <p role="alert">{error} <button className={control} onClick={() => setRefresh(n => n + 1)}>Coba lagi</button></p>
      : !rows ? <p role="status">Memuat target…</p> : !shown.length ? <p className="text-sm">Belum ada target untuk pilihan ini.</p> : null}
    <ul className="space-y-2">
      {shown.map(row => {
        const automatic = simrs[row.key];
        const actual = actualOf(row);
        const formatter = (value: number | null | undefined) => count(value, row.measure === '%');
        return <li key={row.key} className="rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><h3 className="font-semibold">{row.title}</h3>
              <p className="text-sm text-slate-600">{[row.payer, row.unit, (row.pic_id && memberNames[row.pic_id]) || row.suggested_pic, currentStatus(row, automatic), row.kind === 'service' ? automatic?.mapped ? 'SIMRS' : 'Pemetaan SIMRS belum ada' : null].filter(Boolean).join(' · ')}</p>
              {row.kind === 'service' ? <p className="text-sm">Volume {progress(automatic?.mapped ? automatic.volume : actual?.volume,row.volume)}<br />Revenue {progress(automatic?.mapped ? automatic.revenue : row.actual_finance,row.revenue,money)}</p>
                : <p className="text-sm">Progres {progress(actual?.volume,row.volume,formatter)}
                  {row.kind === 'program' && <><br />Biaya {money(row.actual_finance)} / {money(row.budget)}</>}</p>}
            </div>
            <button className={control} onClick={() => setSelected(selected?.key === row.key ? null : row)}>
              {selected?.key === row.key ? 'Tutup' : 'Detail'}
            </button>
          </div>
          {selected?.key === row.key && <div className="mt-3"><Detail key={row.key} {...props} row={row} manage={manage} simrs={automatic} onRefreshSimrs={() => reloadSimrs(n => n + 1)}
            onClose={() => setSelected(null)} onSaved={() => { setSelected(null); setRefresh(n => n + 1); setNotice('Perubahan disimpan.'); }} /></div>}
        </li>;
      })}
    </ul>
  </section>;
}
