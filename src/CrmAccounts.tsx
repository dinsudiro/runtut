import { CalendarClock, TrendingDown, UserX } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import ListTools, { useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import { showDate } from './useWork';
import './work.css';

export type AccountKind = 'payer' | 'partner';
type AccountClass = 'A' | 'B' | 'C' | 'none';
export type Account = {
  account: string; name: string; type: string | null; pic_name: string | null; mine: boolean;
  class: AccountClass | null; auto_class: AccountClass | null; manual: boolean; revenue: number; share: number | null;
  month_on: string | null; month_revenue: number; base_revenue: number | null; base_months: number;
  last_contact: string | null; due_on: string | null; overdue: boolean; dropped: boolean; handled: boolean;
};
type Rules = { class_a: number; class_b: number; drop_pct: number; days_a: number; days_b: number };
type Data = { can_edit: boolean; rules: Rules; items: Account[] };

export const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
export const percent = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const showMonth = (value: string) => monthName.format(new Date(value + 'T00:00:00Z'));
const classTone: Record<AccountClass, BadgeTone> = { A: 'purple', B: 'info', C: 'neutral', none: 'neutral' };
const className = (value: AccountClass) => value === 'none' ? 'Bukan akun' : `Kelas ${value}`;
const kindName = { payer: 'penjamin', partner: 'mitra' };
export const alerting = (item: Account) => item.dropped && !item.handled;
const noPic = (item: Account) => item.class === 'A' && !item.pic_name;
const needsAction = (item: Account) => item.overdue || alerting(item) || noPic(item);

export function useCrmAccounts(client: SupabaseClient, workspace: string, kind: AccountKind) {
  const [data, setData] = useState<Data>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void (async () => {
      try {
        const result = await client.rpc('runtut_crm_accounts', { w: workspace, action: 'list', payload: { kind } }).returns<Data>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error || !result.data) setFailed(true); else setData(result.data as Data);
      } catch { if (!abort.signal.aborted) setFailed(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, kind, attempt]);
  const reload = useCallback(() => setAttempt(value => value + 1), []);
  async function save(action: 'class' | 'rules', payload: Record<string, unknown>) {
    if (busy) return false;
    setBusy(true); setError('');
    try {
      const result = await client.rpc('runtut_crm_accounts', { w: workspace, action, payload: { ...payload, kind } });
      if (result.error) { setError('Perubahan gagal disimpan. Periksa isian dan akses, lalu coba lagi.'); return false; }
      reload();
      return true;
    } catch { setError('Perubahan gagal disimpan. Coba lagi.'); return false; }
    finally { setBusy(false); }
  }
  return { data, failed, reload, busy, error, save };
}
export type CrmAccountsState = ReturnType<typeof useCrmAccounts>;

export function ClassBadge({ value }: { value: AccountClass | null | undefined }) {
  return value ? <Badge size="md" tone={classTone[value]}>{className(value)}</Badge> : null;
}

function dropText(item: Account) {
  if (!item.dropped || !item.month_on || !item.base_revenue) return '';
  const fall = percent.format(Math.round((1 - item.month_revenue / item.base_revenue) * 100));
  const base = item.base_months === 1 ? 'bulan sebelumnya' : `rata-rata ${item.base_months} bulan sebelumnya`;
  return `Pendapatan ${showMonth(item.month_on)} turun ${fall}%, dari ${currency.format(item.base_revenue)} (${base}) ke ${currency.format(item.month_revenue)}`;
}
function contactText(item: Account) {
  if (item.class !== 'A' && item.class !== 'B') return '';
  if (!item.last_contact) return 'Belum pernah dihubungi';
  return item.overdue ? `Jadwal kontak lewat sejak ${showDate(item.due_on)}` : `Kontak berikutnya ${showDate(item.due_on)}`;
}

// Alasan sebuah akun perlu diperhatikan, dipakai di daftar dan profil.
export function AccountNotes({ item }: { item: Account }) {
  return <>
    {item.dropped && <span className="crm-payer-note" data-tone={item.handled ? undefined : 'danger'}><TrendingDown size={16} aria-hidden="true" /><span>{dropText(item)}{item.handled ? '. Sudah dihubungi' : ''}</span></span>}
    {noPic(item) && <span className="crm-payer-note" data-tone="danger"><UserX size={16} aria-hidden="true" /><span>Kelas A wajib punya PIC</span></span>}
    {contactText(item) && <span className="crm-payer-note" data-tone={item.overdue ? 'warning' : undefined}><CalendarClock size={16} aria-hidden="true" /><span>{contactText(item)}</span></span>}
  </>;
}

const filters = [['action', 'Perlu tindakan'], ['A', 'Kelas A'], ['B', 'Kelas B'], ['C', 'Kelas C']] as const;

export function PriorityAccounts({ state, selected, onSelect }: { state: CrmAccountsState; selected: string | null; onSelect: (account: string) => void }) {
  const { data, failed, reload } = state;
  const [filter, setFilter] = useState<typeof filters[number][0]>('action');
  const [query, setQuery] = useState('');
  const [pic, setPic] = useState('');
  const sorting = useSort<Account>([{ id: 'name', label: 'Nama', value: row => row.name }, { id: 'revenue', label: 'Pendapatan 12 bulan', value: row => row.revenue, desc: true },
    { id: 'pic', label: 'PIC', value: row => row.pic_name }, { id: 'last', label: 'Kontak terakhir', value: row => row.last_contact }, { id: 'next', label: 'Kontak berikutnya', value: row => row.due_on }], filter === 'action' ? 'Paling mendesak' : 'Pendapatan terbesar');
  if (!data) return failed ? <p role="alert" className="rt-notice" data-tone="danger">Kelas penjamin gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat kelas penjamin…" />;
  const term = query.trim().toLowerCase();
  const pics = [...new Set(data.items.filter(item => item.class && item.class !== 'none').map(item => item.pic_name ?? ''))].sort();
  const scope = data.items.filter(item => (!pic || (item.pic_name ?? 'none') === pic) && (!term || [item.name, item.type].some(text => text?.toLowerCase().includes(term))));
  const pick = (key: typeof filter, from = scope) => from.filter(item => key === 'action' ? needsAction(item) : item.class === key);
  // Pendapatan yang turun didahulukan, sisanya tetap urut pendapatan.
  const rows = sorting.sort(pick(filter).sort((a, b) => filter === 'action' ? Number(alerting(b)) - Number(alerting(a)) : 0));
  const top = pick('A', data.items);
  const month = data.items.find(item => item.month_on)?.month_on;
  const share = top.reduce((sum, item) => sum + (item.share ?? 0), 0);
  return <div className="space-y-3">
    {failed && <p role="alert" className="rt-notice" data-tone="danger">Data terbaru gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>}
    {top.length > 0 && <p className="text-sm text-muted">{top.length} penjamin kelas A menyumbang {percent.format(share)}% pendapatan penjamin dalam 12 bulan terakhir, di luar pasien bayar sendiri.{month && ` Data lengkap sampai ${showMonth(month)}, menurut tanggal keluar.`}</p>}
    <div className="work-stages" role="group" aria-label="Saring penjamin">{filters.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
      <span>{label}</span><strong>{pick(key).length}</strong></button>)}</div>
    <ListTools active={Number(Boolean(pic))} sorting={sorting} search={<label className="rt-label">Cari penjamin<input type="search" className="rt-input" value={query} maxLength={160} placeholder="Nama atau tipe" onChange={event => setQuery(event.target.value)} /></label>}>
      {pics.length > 1 && <label className="rt-label">PIC<select className="rt-input" value={pic} onChange={event => setPic(event.target.value)}>
        <option value="">Semua PIC</option>{pics.map(name => <option key={name} value={name || 'none'}>{name || 'Belum ada PIC'}</option>)}</select></label>}
    </ListTools>
    {rows.length === 0 ? <p className="rt-empty">{term || pic ? 'Tidak ada penjamin yang cocok.' : filter === 'action' ? 'Semua penjamin kelas A dan B sudah dihubungi sesuai jadwal.' : 'Belum ada penjamin di kelas ini.'}</p>
      : <ul className="crm-portfolio divide-y rounded-lg border border-line divide-line bg-surface">{rows.map(item => <li key={item.account}>
        <button type="button" className="crm-portfolio-row w-full break-words px-3 py-3 text-left hover:bg-subtle" aria-current={selected === item.account ? 'true' : undefined} onClick={() => onSelect(item.account)}>
          <span className="crm-account-head"><span className="crm-payer-name font-semibold text-link">{item.name}</span><ClassBadge value={item.class} /></span>
          <span className="block text-sm">{item.type} · {item.pic_name ?? 'PIC belum ditetapkan'}</span>
          <span className="block text-sm font-medium tabular-nums">{currency.format(item.revenue)}{item.share !== null && ` · ${percent.format(item.share)}%`}</span>
          <AccountNotes item={item} />
        </button></li>)}</ul>}
    {data.can_edit && <RulesForm key={JSON.stringify(data.rules)} state={state} rules={data.rules} />}
  </div>;
}

function RulesForm({ state, rules }: { state: CrmAccountsState; rules: Rules }) {
  const [problem, setProblem] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries([...new FormData(event.currentTarget)].map(([name, value]) => [name, Number(value)])) as Rules;
    if (fields.class_b <= fields.class_a) { setProblem('Batas kelas B harus lebih besar dari batas kelas A.'); return; }
    setProblem('');
    void state.save('rules', fields);
  }
  const input = (name: keyof Rules, label: string, min: number, max: number) => <label className="rt-label">{label}
    <input className="rt-input" type="number" inputMode="numeric" name={name} min={min} max={max} required defaultValue={rules[name]} disabled={state.busy} /></label>;
  return <details className="rt-card"><summary className="cursor-pointer font-semibold">Aturan kelas dan kontak</summary>
    <form className="work-form mt-3" onSubmit={submit}>
      <p className="work-wide text-sm text-muted">Berlaku untuk penjamin dan mitra. Pendapatan diurutkan dari yang terbesar, lalu dijumlahkan sampai batas tiap kelas.</p>
      {(problem || state.error) && <p role="alert" className="rt-notice work-wide" data-tone="danger">{problem || state.error}</p>}
      {input('class_a', 'Kelas A sampai (% pendapatan)', 1, 99)}
      {input('class_b', 'Kelas B sampai (% pendapatan)', 2, 100)}
      {input('days_a', 'Kontak kelas A tiap (hari)', 1, 365)}
      {input('days_b', 'Kontak kelas B tiap (hari)', 1, 365)}
      {input('drop_pct', 'Peringatan kelas A kalau turun (%)', 5, 100)}
      <div className="rt-actions work-wide"><Button type="submit" loading={state.busy} disabled={state.busy}>Simpan aturan</Button></div>
    </form></details>;
}

// Kelas dan jadwal satu akun, di profil penjamin dan rincian mitra.
export function AccountStatus({ state, account, kind, readOnly }: { state: CrmAccountsState; account: string; kind: AccountKind; readOnly: boolean }) {
  const { data, failed, busy, error, save } = state;
  if (!data) return failed ? <p role="alert" className="text-sm text-danger">Kelas {kindName[kind]} gagal dimuat.</p> : null;
  const item = data.items.find(row => row.account === account);
  return <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
    <div className="crm-account-head">{item?.class ? <ClassBadge value={item.class} /> : <span className="text-muted">Belum ada kelas karena belum ada pendapatan tercatat.</span>}
      {item?.share != null && <span className="text-muted">{percent.format(item.share)}% pendapatan {kindName[kind]} 12 bulan terakhir</span>}</div>
    {item && <AccountNotes item={item} />}
    {item?.last_contact && <p className="text-muted">Terakhir dihubungi {showDate(item.last_contact)}</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
    {data.can_edit && !readOnly && <label className="rt-label">Kelas<select className="rt-input mt-1 block w-full" disabled={busy} value={item?.manual ? item.class ?? '' : ''}
      onChange={event => void save('class', { account, class: event.target.value })}>
      <option value="">Otomatis{item?.auto_class ? ` (${className(item.auto_class)})` : ''}</option>
      <option value="A">Kelas A</option><option value="B">Kelas B</option><option value="C">Kelas C</option>
      <option value="none">Bukan akun, tidak perlu dihubungi</option></select></label>}
  </div>;
}
