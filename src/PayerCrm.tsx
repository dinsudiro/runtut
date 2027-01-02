import { CalendarClock, FileText } from 'lucide-react';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { AccountStatus, ClassBadge, PriorityAccounts, useCrmAccounts, type CrmAccountsState } from './CrmAccounts';
import ListTools, { useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import { Button } from './components/affectui/button-clean';
import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

type Payer = { payer_key: string; payer_name: string; payer_type: string; pic_name: string | null; total_contribution?: number | null };
type PortfolioRow = Payer & { follow_up: string | null; due_on: string | null; ends_on: string | null };
type Activity = { id: string; kind: string; summary: string; occurred_on: string; actor_name: string | null };
type FollowUp = { id: string; follow_up: string; due_on: string; completed_at: string | null };
type Contract = { id: string; kind: string; number: string; starts_on: string; ends_on: string; notes: string | null; status: string };
export type CrmData = { activity: Activity[]; followups: FollowUp[]; contracts: Contract[] };
type Profile = Payer & CrmData & { contact: string | null; channel: string | null };
type Scope = { client: SupabaseClient; workspace: string };
const crmStatusTone: Record<string, BadgeTone> = {
  Aktif: 'success', Selesai: 'success', Terjadwal: 'info',
  'Lewat jatuh tempo': 'danger', Berakhir: 'danger',
};

const field = 'rt-input mt-1 block w-full';
const date = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' });
const displayDate = (value: string) => date.format(new Date(value));
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
const pageSize = 40;
export const payerProfileTabs = ['Profil Penjamin', 'Jejak Relasi', 'Agenda Follow-up', 'Kontrak'] as const;

export type PayerProfileTab = typeof payerProfileTabs[number];
export type RecordTab = Exclude<PayerProfileTab, 'Profil Penjamin'>;
export default function PayerCrm({ client, workspace, readOnly = false, selected, onSelect, tab, onTabChange, onOpenPartner }: Scope & {
  readOnly?: boolean;
  selected: string | null; onSelect: (payer: string | null) => void;
  tab: PayerProfileTab; onTabChange: (tab: PayerProfileTab) => void; onOpenPartner: (partner: string) => void;
}) {
  const accounts = useCrmAccounts(client, workspace, 'payer');
  const [view, setView] = useState<'priority' | 'all'>('priority');
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [pic, setPic] = useState('');
  const [grade, setGrade] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<PortfolioRow[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setRows(null); setError(false);
    void (async () => {
      try {
        const response = await client.rpc('hospitalops_payer_crm', {
          w: workspace, action: 'list', input: { all: true },
        }).returns<PortfolioRow[]>().abortSignal(abort.signal);
        if (response.error || !response.data) throw response.error;
        if (!abort.signal.aborted) setRows(response.data);
      } catch { if (!abort.signal.aborted) setError(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, attempt]);
  const classes = new Map(accounts.data?.items.map(item => [item.account, item.class]));
  const classOf = (row: PortfolioRow) => { const value = classes.get(row.payer_key); return value === 'none' ? null : value; };
  const sorting = useSort<PortfolioRow>([{ id: 'name', label: 'Nama', value: row => row.payer_name }, { id: 'class', label: 'Kelas', value: classOf },
    { id: 'total', label: 'Total kontribusi', value: row => row.total_contribution, desc: true }, { id: 'pic', label: 'PIC', value: row => row.pic_name },
    { id: 'due', label: 'Follow-up terdekat', value: row => row.due_on }, { id: 'contract', label: 'Kontrak berakhir', value: row => row.ends_on }], 'Nama A ke Z');
  const types = [...new Set(rows?.map(row => row.payer_type))].sort();
  const pics = [...new Set(rows?.map(row => row.pic_name ?? ''))].sort();
  const term = query.trim().toLowerCase();
  const matches = sorting.sort((rows ?? []).filter(row => (!type || row.payer_type === type) && (!pic || (row.pic_name ?? 'none') === pic) && (!grade || (classOf(row) ?? '-') === grade)
    && (!term || row.payer_name.toLowerCase().includes(term) || row.payer_type.toLowerCase().includes(term))));

  return <div className={selected ? 'crm-split' : undefined}>
    <section className={'min-w-0 space-y-3' + (selected ? ' crm-portfolio-inactive' : '')} aria-label="Portofolio Penjamin">
    <nav className="runtut-tabs" aria-label="Tampilan penjamin">
      {([['priority', 'Prioritas'], ['all', 'Semua penjamin']] as const).map(([id, label]) =>
        <button type="button" key={id} aria-current={view === id ? 'page' : undefined} onClick={() => setView(id)}>{label}</button>)}
    </nav>
    {view === 'priority' ? <PriorityAccounts state={accounts} selected={selected} onSelect={onSelect} /> : <>
    <ListTools active={Number(Boolean(type)) + Number(Boolean(pic)) + Number(Boolean(grade))} sorting={{ ...sorting, choose: id => { setPage(0); sorting.choose(id); } }}
      search={<label className="rt-label">Cari penjamin<input className="rt-input" type="search" value={query} maxLength={160} placeholder="Nama atau tipe"
        onChange={event => { setPage(0); setQuery(event.target.value); }} /></label>}>
      <label className="rt-label">Tipe<select className="rt-input" value={type} onChange={event => { setPage(0); setType(event.target.value); }}>
        <option value="">Semua tipe</option>{types.map(name => <option key={name}>{name}</option>)}</select></label>
      <label className="rt-label">PIC<select className="rt-input" value={pic} onChange={event => { setPage(0); setPic(event.target.value); }}>
        <option value="">Semua PIC</option>{pics.map(name => <option key={name} value={name || 'none'}>{name || 'Belum ada PIC'}</option>)}</select></label>
      <label className="rt-label">Kelas<select className="rt-input" value={grade} onChange={event => { setPage(0); setGrade(event.target.value); }}>
        <option value="">Semua kelas</option>{['A', 'B', 'C'].map(name => <option key={name}>{name}</option>)}<option value="-">Tanpa kelas</option></select></label>
    </ListTools>
    {error && <Button variant="secondary" type="button" onClick={() => setAttempt((value) => value + 1)}>Gagal memuat. Coba lagi</Button>}
    {!rows && !error && <LoadingRows label="Memuat portofolio…" />}
    {rows && matches.length === 0 && <p className="text-sm">Belum ada penjamin yang cocok di portofolio ini.</p>}
    {rows && <p className="text-sm text-muted" role="status">{matches.length} penjamin</p>}
    {matches.length > 0 && <ul className="crm-portfolio divide-y rounded-lg border border-line divide-line bg-surface">
      {matches.slice(page * pageSize, (page + 1) * pageSize).map((row) => <li key={row.payer_key}>
        <button className="crm-portfolio-row w-full break-words px-3 py-3 text-left hover:bg-subtle" aria-current={selected === row.payer_key ? 'true' : undefined} onClick={() => onSelect(row.payer_key)}>
          <span className="crm-account-head"><span className="crm-payer-name font-semibold text-link">{row.payer_name}</span><ClassBadge value={classOf(row)} /></span>
          <span className="crm-payer-meta block text-sm">{row.payer_type} · {row.pic_name ?? 'PIC belum ditetapkan'}</span>
          {row.total_contribution != null && <span className="crm-contribution block text-sm font-medium">
            Total kontribusi {currency.format(row.total_contribution)}
          </span>}
          {row.due_on && <span className="crm-payer-note"><CalendarClock size={16} aria-hidden="true" />Follow-up {displayDate(row.due_on)} · {row.follow_up}</span>}
          {row.ends_on && <span className="crm-payer-note"><FileText size={16} aria-hidden="true" />Kontrak hingga {displayDate(row.ends_on)}</span>}
        </button>
      </li>)}
    </ul>}
    {matches.length > pageSize && <nav className="flex gap-2" aria-label="Halaman portofolio">
      <Button variant="secondary" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
      <Button variant="secondary" type="button" disabled={(page + 1) * pageSize >= matches.length} onClick={() => setPage(page + 1)}>Berikutnya</Button>
    </nav>}
    </>}
    </section>
    {selected && <div className="runtut-detail-panel">
      <Button type="button" variant="ghost" className="crm-back mb-3" onClick={() => onSelect(null)}>Kembali ke portofolio</Button>
      <PayerProfile key={selected} accounts={accounts} readOnly={readOnly} client={client} workspace={workspace} payer={selected} tab={tab} onTabChange={onTabChange} onOpenPartner={onOpenPartner} />
    </div>}
  </div>;
}

function PayerProfile({ accounts, client, workspace, readOnly, payer, tab, onTabChange, onOpenPartner }: Scope & {
  accounts: CrmAccountsState; readOnly: boolean;
  payer: string; tab: PayerProfileTab; onTabChange: (tab: PayerProfileTab) => void; onOpenPartner: (partner: string) => void;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await client.rpc('hospitalops_payer_crm', { w: workspace, action: 'detail', payer })
          .returns<Profile>().abortSignal(abort.signal);
        if (response.error || !response.data) throw response.error;
        if (!abort.signal.aborted) setProfile(response.data);
      } catch { if (!abort.signal.aborted) setError('Profil gagal dimuat.'); }
    })();
    return () => abort.abort();
  }, [client, workspace, payer, refresh]);

  async function save(action: string, input: Record<string, FormDataEntryValue>) {
    if (busy) return false;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await client.rpc('hospitalops_payer_crm', { w: workspace, action, payer, input });
      if (response.error) throw response.error;
      setMessage(action === 'complete' ? 'Follow-up selesai.' : 'Perubahan disimpan.');
      setRefresh((value) => value + 1);
      if (action === 'activity') accounts.reload();
      return true;
    } catch { setError('Perubahan gagal disimpan. Periksa isian dan akses, lalu coba lagi.'); return false; }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = Object.fromEntries(new FormData(form));
    void save(action, input);
  }

  if (!profile) return error
    ? <Button variant="secondary" type="button" onClick={() => { setError(''); setRefresh((value) => value + 1); }}>Profil gagal dimuat. Coba lagi</Button>
    : <LoadingRows label="Memuat profil…" />;

  return <section className="space-y-4" aria-label={profile.payer_name}>
    <header>
      <h3 className="break-words text-lg font-semibold">{profile.payer_name}</h3>
      <p className="text-sm">{profile.payer_type} · {profile.pic_name ?? 'PIC Utama belum ditetapkan'}</p>
      {profile.total_contribution != null && <p className="mt-2 text-sm">
        Total kontribusi <strong>{currency.format(profile.total_contribution)}</strong>
        <span className="block text-muted">Seluruh periode</span>
      </p>}
    </header>
    <AccountStatus state={accounts} account={payer} kind="payer" readOnly={readOnly} />
    <nav className="runtut-tabs" aria-label="Profil penjamin">
      {payerProfileTabs.map(value => <button type="button" key={value} aria-current={tab === value ? 'page' : undefined}
        onClick={() => onTabChange(value)}>{value}</button>)}
    </nav>
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    {tab === 'Profil Penjamin' && <form className="space-y-3" onSubmit={(event) => submit(event, 'profile')}>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-muted">Nama SIMRS</dt><dd className="break-words">{profile.payer_name}</dd></div>
        <div><dt className="text-muted">Tipe Penjamin</dt><dd>{profile.payer_type}</dd></div>
        <div><dt className="text-muted">PIC Utama</dt><dd>{profile.pic_name ?? '—'}</dd></div>
      </dl>
      <label className="rt-label">Nama kontak<input className={field} name="contact" defaultValue={profile.contact ?? ''} maxLength={160} readOnly={readOnly} /></label>
      <label className="rt-label">Telepon atau email<input className={field} name="channel" defaultValue={profile.channel ?? ''} maxLength={160} readOnly={readOnly} /></label>
      {!readOnly && <Button variant="primary" type="submit" loading={busy} disabled={busy}>Simpan kontak</Button>}
    </form>}
    {tab === 'Profil Penjamin' && <RelatedPartners client={client} workspace={workspace} payer={payer} onOpen={onOpenPartner} />}
    {tab !== 'Profil Penjamin' && <CrmRecords tab={tab} records={profile} busy={busy} readOnly={readOnly} onTabChange={onTabChange} onError={text => { setMessage(''); setError(text); }} onSave={save} />}
  </section>;
}

// Isian catat interaksi, dipakai juga di Monitoring CRM.
export function ActivityForm({ busy, onError, onSave, onCancel }: {
  busy: boolean; onError: (text: string) => void; onSave: (input: Record<string, FormDataEntryValue>) => void; onCancel: () => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    if (Boolean(String(input.follow_up ?? '').trim()) !== Boolean(input.due_on)) {
      onError('Isi tindak lanjut dan tanggal jatuh tempo bersamaan.'); return;
    }
    onSave(input);
  }
  return <form className="space-y-3 rounded-lg border p-3 border-line" onSubmit={submit}>
    <label className="rt-label">Jenis interaksi<select className={field} name="kind">
      {['Telepon', 'WhatsApp', 'Kunjungan', 'Rapat', 'Email'].map((kind) => <option key={kind}>{kind}</option>)}
    </select></label>
    <label className="rt-label">Tanggal interaksi<input className={field} type="date" name="occurred_on" defaultValue={today()} required /></label>
    <label className="rt-label">Hasil interaksi<textarea className={field} name="summary" required maxLength={2000} /></label>
    <label className="rt-label">Tindak lanjut<input className={field} name="follow_up" maxLength={500} /></label>
    <label className="rt-label">Jatuh tempo<input className={field} type="date" name="due_on" /></label>
    <Button variant="primary" type="submit" loading={busy} disabled={busy}>Catat interaksi</Button>
    <Button variant="ghost" type="button" disabled={busy} onClick={() => onCancel()}>Batal</Button>
  </form>;
}

// Jejak relasi, agenda, dan kontrak. Dipakai bersama oleh penjamin dan mitra.
export function CrmRecords({ tab, records, busy, readOnly = false, onTabChange, onError, onSave }: {
  readOnly?: boolean; tab: RecordTab; records: CrmData; busy: boolean; onTabChange: (tab: RecordTab) => void; onError: (text: string) => void;
  onSave: (action: string, input: Record<string, FormDataEntryValue>) => Promise<boolean>;
}) {
  const [editor, setEditor] = useState<'activity' | 'contract' | null>(null);
  function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    if (action === 'contract' && String(input.ends_on) < String(input.starts_on)) {
      onError('Tanggal berakhir harus sama dengan atau setelah tanggal mulai.'); return;
    }
    void onSave(action, input).then(done => { if (done) setEditor(null); });
  }
  return <>
    {tab === 'Jejak Relasi' && <div className="space-y-4">
      {!readOnly && editor !== 'activity' && <Button type="button" onClick={() => setEditor('activity')}>Catat interaksi</Button>}
      {editor === 'activity' && <ActivityForm busy={busy} onError={onError} onSave={input => void onSave('activity', input).then(done => { if (done) setEditor(null); })} onCancel={() => setEditor(null)} />}
      {records.activity.length === 0 && <p className="text-sm">Belum ada interaksi.</p>}
      <ol className="crm-timeline space-y-2">{records.activity.map((item) => <li key={item.id} className="rounded-lg border p-3 text-sm border-line">
        <p className="font-semibold">{item.kind} · {displayDate(item.occurred_on)}</p>
        {item.actor_name && <p className="text-muted">{item.actor_name}</p>}
        <p className="whitespace-pre-wrap break-words">{item.summary}</p>
      </li>)}</ol>
    </div>}
    {tab === 'Agenda Follow-up' && <div className="space-y-3">
      {!readOnly && <Button variant="secondary" type="button" onClick={() => { setEditor('activity'); onTabChange('Jejak Relasi'); }}>Catat interaksi dan follow-up</Button>}
      {records.followups.length === 0 && <p className="text-sm">Belum ada tindak lanjut.</p>}
      <ul className="space-y-2">{records.followups.map((item) => <li key={item.id} className="space-y-2 rounded-lg border p-3 text-sm border-line">
        <p className="break-words font-semibold">{item.follow_up}</p>
        <p>{displayDate(item.due_on)}</p>
        <Badge size="md" dot tone={item.completed_at ? 'success' : item.due_on < today() ? 'danger' : 'info'}>
          {item.completed_at ? 'Selesai' : item.due_on < today() ? 'Lewat jatuh tempo' : 'Terjadwal'}
        </Badge>
        {!readOnly && !item.completed_at && <Button variant="secondary" type="button" disabled={busy} onClick={() => void onSave('complete', { id: item.id })}>Tandai selesai</Button>}
      </li>)}</ul>
    </div>}
    {tab === 'Kontrak' && <div className="space-y-4">
      {!readOnly && editor !== 'contract' && <Button type="button" onClick={() => setEditor('contract')}>Catat dokumen</Button>}
      {editor === 'contract' && <form className="space-y-3 rounded-lg border p-3 border-line" onSubmit={(event) => submit(event, 'contract')}>
        <label className="rt-label">Jenis dokumen<select className={field} name="kind">
          {['PKS', 'MoU', 'Perpanjangan', 'Adendum'].map((kind) => <option key={kind}>{kind}</option>)}
        </select></label>
        <label className="rt-label">Nomor dokumen<input className={field} name="number" required maxLength={160} /></label>
        <label className="rt-label">Berlaku mulai<input className={field} type="date" name="starts_on" required /></label>
        <label className="rt-label">Berlaku sampai<input className={field} type="date" name="ends_on" required /></label>
        <label className="rt-label">Catatan<textarea className={field} name="notes" maxLength={2000} /></label>
        <Button variant="primary" type="submit" loading={busy} disabled={busy}>Catat dokumen</Button>
      <Button variant="ghost" type="button" disabled={busy} onClick={() => setEditor(null)}>Batal</Button>
      </form>}
      {records.contracts.length === 0 && <p className="text-sm">Belum ada riwayat kontrak.</p>}
      <ul className="space-y-2">{records.contracts.map((item) => <li key={item.id} className="space-y-1 rounded-lg border p-3 text-sm border-line">
        <p className="break-words font-semibold">{item.kind} · {item.number}</p>
        <p>{displayDate(item.starts_on)} – {displayDate(item.ends_on)}</p>
        <Badge size="md" dot tone={crmStatusTone[item.status] ?? 'neutral'}>{item.status}</Badge>
        {item.notes && <p className="whitespace-pre-wrap break-words">{item.notes}</p>}
      </li>)}</ul>
    </div>}
  </>;
}

type Related = { id: string; name: string; visits: number; ends_on: string | null; can_open: boolean };
function RelatedPartners({ client, workspace, payer, onOpen }: Scope & { payer: string; onOpen: (partner: string) => void }) {
  const [rows, setRows] = useState<Related[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void (async () => {
      try {
        const result = await client.rpc('runtut_partner_crm', { w: workspace, action: 'by_payer', payload: { payer } }).returns<Related[]>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error) setFailed(true); else setRows((result.data ?? []) as Related[]);
      } catch { if (!abort.signal.aborted) setFailed(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, payer]);
  return <div className="space-y-2"><h4 className="font-semibold">Mitra yang dibayar penjamin ini</h4>
    {failed ? <p role="alert" className="text-sm text-danger">Daftar mitra gagal dimuat.</p> : !rows ? <p className="text-sm text-muted">Memuat…</p>
      : rows.length === 0 ? <p className="text-sm">Belum ada mitra yang terkait.</p>
      : <ul className="divide-y divide-line rounded-lg border border-line">{rows.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
        <span className="min-w-0"><span className="block break-words font-semibold">{row.name}</span>
          <span className="text-muted">{row.visits} kunjungan{row.ends_on ? ` · Kontrak hingga ${displayDate(row.ends_on)}` : ''}</span></span>
        {row.can_open && <Button type="button" variant="secondary" aria-label={`Buka mitra ${row.name}`} onClick={() => onOpen(row.id)}>Buka</Button>}</li>)}</ul>}
  </div>;
}
