import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { picControl as control } from './PicAccounts';

type Payer = { payer_key: string; payer_name: string; payer_type: string; pic_name: string | null; total_contribution?: number | null };
type PortfolioRow = Payer & { follow_up: string | null; due_on: string | null; ends_on: string | null };
type Activity = { id: string; kind: string; summary: string; occurred_on: string; actor_name: string | null };
type FollowUp = { id: string; follow_up: string; due_on: string; completed_at: string | null };
type Contract = { id: string; kind: string; number: string; starts_on: string; ends_on: string; notes: string | null; status: string };
type Profile = Payer & { contact: string | null; channel: string | null; activity: Activity[]; followups: FollowUp[]; contracts: Contract[] };
type Scope = { client: SupabaseClient; workspace: string };
const field = control + ' mt-1 block w-full';
const date = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' });
const displayDate = (value: string) => date.format(new Date(value));
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 2 });
const pageSize = 40;
export const payerProfileTabs = ['Profil Mitra', 'Jejak Relasi', 'Agenda Follow-up', 'Kontrak'] as const;

export type PayerProfileTab = typeof payerProfileTabs[number];
export default function PayerCrm({ client, workspace, selected, onSelect, tab, onTabChange }: Scope & {
  selected: string | null; onSelect: (payer: string | null) => void;
  tab: PayerProfileTab; onTabChange: (tab: PayerProfileTab) => void;
}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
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
          w: workspace, action: 'list', input: { query: search, offset: page * pageSize },
        }).returns<PortfolioRow[]>().abortSignal(abort.signal);
        if (response.error || !response.data) throw response.error;
        if (!abort.signal.aborted) setRows(response.data);
      } catch { if (!abort.signal.aborted) setError(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, search, page, attempt]);

  return <div className={selected ? 'runtut-split' : undefined}>
    <section className={'min-w-0 space-y-3' + (selected ? ' runtut-split-list' : '')} aria-label="Portofolio Penjamin">
    <form className="flex flex-wrap gap-2" onSubmit={(event) => {
      event.preventDefault(); setPage(0); setSearch(query.trim()); setAttempt((value) => value + 1);
    }}>
      <input className={control + ' min-w-0 flex-1'} type="search" value={query} maxLength={160}
        aria-label="Cari nama atau tipe penjamin" placeholder="Cari nama atau tipe penjamin"
        onChange={(event) => setQuery(event.target.value)} />
      <button className={control}>Cari</button>
    </form>
    {error && <button className={control} onClick={() => setAttempt((value) => value + 1)}>Gagal memuat. Coba lagi</button>}
    {!rows && !error && <p role="status">Memuat portofolio…</p>}
    {rows?.length === 0 && <p className="text-sm">Belum ada penjamin yang cocok di portofolio ini.</p>}
    {rows && rows.length > 0 && <ul className="divide-y rounded-lg border border-line divide-line">
      {rows.slice(0, pageSize).map((row) => <li key={row.payer_key}>
        <button className="w-full space-y-1 break-words px-3 py-3 text-left hover:bg-subtle" aria-current={selected === row.payer_key ? 'true' : undefined} onClick={() => onSelect(row.payer_key)}>
          <span className="block font-semibold text-link">{row.payer_name}</span>
          <span className="block text-sm">{row.payer_type} · {row.pic_name ?? 'PIC belum ditetapkan'}</span>
          {row.total_contribution != null && <span className="block text-sm font-medium">
            Total kontribusi {currency.format(row.total_contribution)}
          </span>}
          {row.due_on && <span className="block text-sm">Follow-up {displayDate(row.due_on)} · {row.follow_up}</span>}
          {row.ends_on && <span className="block text-sm">Kontrak hingga {displayDate(row.ends_on)}</span>}
        </button>
      </li>)}
    </ul>}
    {(page > 0 || (rows?.length ?? 0) > pageSize) && <nav className="flex gap-2" aria-label="Halaman portofolio">
      <button className={control} disabled={page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</button>
      <button className={control} disabled={(rows?.length ?? 0) <= pageSize} onClick={() => setPage(page + 1)}>Berikutnya</button>
    </nav>}
    </section>
    {selected && <div className="runtut-detail-panel">
      <button type="button" className={control + ' mb-3'} onClick={() => onSelect(null)}>Kembali ke portofolio</button>
      <PayerProfile key={selected} client={client} workspace={workspace} payer={selected} tab={tab} onTabChange={onTabChange} />
    </div>}
  </div>;
}

function PayerProfile({ client, workspace, payer, tab, onTabChange }: Scope & {
  payer: string; tab: PayerProfileTab; onTabChange: (tab: PayerProfileTab) => void;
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

  async function save(action: string, input: Record<string, FormDataEntryValue>, form?: HTMLFormElement) {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await client.rpc('hospitalops_payer_crm', { w: workspace, action, payer, input });
      if (response.error) throw response.error;
      if (action !== 'profile') form?.reset();
      setMessage(action === 'complete' ? 'Follow-up selesai.' : 'Perubahan disimpan.');
      setRefresh((value) => value + 1);
    } catch { setError('Perubahan gagal disimpan. Periksa isian dan akses, lalu coba lagi.'); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = Object.fromEntries(new FormData(form));
    if (action === 'activity' && Boolean(String(input.follow_up ?? '').trim()) !== Boolean(input.due_on)) {
      setMessage(''); setError('Isi tindak lanjut dan tanggal jatuh tempo bersamaan.'); return;
    }
    if (action === 'contract' && String(input.ends_on) < String(input.starts_on)) {
      setMessage(''); setError('Tanggal berakhir harus sama dengan atau setelah tanggal mulai.'); return;
    }
    void save(action, input, form);
  }

  if (!profile) return error
    ? <button className={control} onClick={() => { setError(''); setRefresh((value) => value + 1); }}>Profil gagal dimuat. Coba lagi</button>
    : <p role="status">Memuat profil…</p>;

  return <section className="space-y-4" aria-label={profile.payer_name}>
    <header>
      <h3 className="break-words text-lg font-semibold">{profile.payer_name}</h3>
      <p className="text-sm">{profile.payer_type} · {profile.pic_name ?? 'PIC Utama belum ditetapkan'}</p>
      {profile.total_contribution != null && <p className="mt-2 text-sm">
        Total kontribusi <strong>{currency.format(profile.total_contribution)}</strong>
        <span className="block text-muted">Seluruh periode</span>
      </p>}
    </header>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {tab === 'Profil Mitra' && <form className="space-y-3" onSubmit={(event) => submit(event, 'profile')}>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-muted">Nama SIMRS</dt><dd className="break-words">{profile.payer_name}</dd></div>
        <div><dt className="text-muted">Tipe Penjamin</dt><dd>{profile.payer_type}</dd></div>
        <div><dt className="text-muted">PIC Utama</dt><dd>{profile.pic_name ?? '—'}</dd></div>
      </dl>
      <label className="block text-sm">Nama kontak<input className={field} name="contact" defaultValue={profile.contact ?? ''} maxLength={160} /></label>
      <label className="block text-sm">Telepon atau email<input className={field} name="channel" defaultValue={profile.channel ?? ''} maxLength={160} /></label>
      <button className={control} disabled={busy}>Simpan kontak</button>
    </form>}
    {tab === 'Jejak Relasi' && <div className="space-y-4">
      <form className="space-y-3 rounded-lg border p-3 border-line" onSubmit={(event) => submit(event, 'activity')}>
        <label className="block text-sm">Jenis interaksi<select className={field} name="kind">
          {['Telepon', 'WhatsApp', 'Kunjungan', 'Rapat', 'Email'].map((kind) => <option key={kind}>{kind}</option>)}
        </select></label>
        <label className="block text-sm">Tanggal interaksi<input className={field} type="date" name="occurred_on" defaultValue={today()} required /></label>
        <label className="block text-sm">Hasil interaksi<textarea className={field} name="summary" required maxLength={2000} /></label>
        <label className="block text-sm">Tindak lanjut<input className={field} name="follow_up" maxLength={500} /></label>
        <label className="block text-sm">Jatuh tempo<input className={field} type="date" name="due_on" /></label>
        <button className={control} disabled={busy}>Catat interaksi</button>
      </form>
      {profile.activity.length === 0 && <p className="text-sm">Belum ada interaksi.</p>}
      <ul className="space-y-2">{profile.activity.map((item) => <li key={item.id} className="rounded-lg border p-3 text-sm border-line">
        <p className="font-semibold">{item.kind} · {displayDate(item.occurred_on)}</p>
        {item.actor_name && <p className="text-muted">{item.actor_name}</p>}
        <p className="whitespace-pre-wrap break-words">{item.summary}</p>
      </li>)}</ul>
    </div>}
    {tab === 'Agenda Follow-up' && <div className="space-y-3">
      <button className={control} onClick={() => onTabChange('Jejak Relasi')}>Catat interaksi dan follow-up</button>
      {profile.followups.length === 0 && <p className="text-sm">Belum ada tindak lanjut.</p>}
      <ul className="space-y-2">{profile.followups.map((item) => <li key={item.id} className="space-y-2 rounded-lg border p-3 text-sm border-line">
        <p className="break-words font-semibold">{item.follow_up}</p>
        <p>{displayDate(item.due_on)} · {item.completed_at ? 'Selesai' : item.due_on < today() ? 'Lewat jatuh tempo' : 'Terjadwal'}</p>
        {!item.completed_at && <button className={control} disabled={busy} onClick={() => void save('complete', { id: item.id })}>Tandai selesai</button>}
      </li>)}</ul>
    </div>}
    {tab === 'Kontrak' && <div className="space-y-4">
      <form className="space-y-3 rounded-lg border p-3 border-line" onSubmit={(event) => submit(event, 'contract')}>
        <label className="block text-sm">Jenis dokumen<select className={field} name="kind">
          {['PKS', 'MoU', 'Perpanjangan', 'Adendum'].map((kind) => <option key={kind}>{kind}</option>)}
        </select></label>
        <label className="block text-sm">Nomor dokumen<input className={field} name="number" required maxLength={160} /></label>
        <label className="block text-sm">Berlaku mulai<input className={field} type="date" name="starts_on" required /></label>
        <label className="block text-sm">Berlaku sampai<input className={field} type="date" name="ends_on" required /></label>
        <label className="block text-sm">Catatan<textarea className={field} name="notes" maxLength={2000} /></label>
        <button className={control} disabled={busy}>Catat dokumen</button>
      </form>
      {profile.contracts.length === 0 && <p className="text-sm">Belum ada riwayat kontrak.</p>}
      <ul className="space-y-2">{profile.contracts.map((item) => <li key={item.id} className="space-y-1 rounded-lg border p-3 text-sm border-line">
        <p className="break-words font-semibold">{item.kind} · {item.number}</p>
        <p>{displayDate(item.starts_on)} – {displayDate(item.ends_on)} · {item.status}</p>
        {item.notes && <p className="whitespace-pre-wrap break-words">{item.notes}</p>}
      </li>)}</ul>
    </div>}
  </section>;
}
