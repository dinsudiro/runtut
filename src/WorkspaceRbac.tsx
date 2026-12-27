import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './components/affectui/button-clean';
import { picControl as control } from './PicAccounts';

export const features = [
  ['plan', 'My Workspace'], ['visits', 'Kunjungan'], ['import', 'Impor Excel SIMRS'],
  ['approvals', 'Approval'], ['crm', 'CRM Penjamin'], ['references', 'Setup Referensi'],
] as const;
const roles = [
  ['director', 'Direktur'], ['manager', 'Manager'], ['coordinator', 'Koordinator'], ['staff', 'Staf / Pelaksana'],
] as const;
type Role = typeof roles[number][0];
type Feature = typeof features[number][0];
type Rules = Record<Feature, boolean>;
export type WorkspaceAccess = { role: Role; admin: boolean; features: Rules };
type Account = { id: string; name: string; account_role: Role };
type PendingAccount = { email: string; name: string; role: Role };
type Rule = { account_role: Role; feature: Feature; allowed: boolean };
const defaultAllowed = (role: Role, feature: Feature) =>
  (feature !== 'import' && feature !== 'references') || role === 'director' || role === 'manager';

export default function WorkspaceRbac({ client, workspace, userId, onChange }: {
  client: SupabaseClient; workspace: string; userId: string; onChange: () => void;
}) {
  const [data, setData] = useState<{ accounts: Account[]; rules: Rule[]; pendingAccounts: PendingAccount[] }>();
  const [role, setRole] = useState<Role>('director');
  const [account, setAccount] = useState('');
  const [accountRole, setAccountRole] = useState<Role>('staff');
  const [edit, setEdit] = useState<Partial<Rules>>({});
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const [accounts, rules, pendingAccounts] = await Promise.all([
          client.rpc('runtut_rbac_accounts', { w: workspace }).returns<Account[]>().abortSignal(abort.signal),
          client.from('runtut_feature_rules').select('account_role,feature,allowed').eq('workspace_id', workspace).returns<Rule[]>().abortSignal(abort.signal),
          client.rpc('runtut_pending_team_members', { w: workspace }).returns<PendingAccount[]>().abortSignal(abort.signal),
        ]);
        if (abort.signal.aborted) return;
        if (accounts.error || rules.error || pendingAccounts.error) throw new Error();
        setData({ accounts: accounts.data ?? [], rules: rules.data ?? [], pendingAccounts: pendingAccounts.data ?? [] });
      } catch { if (!abort.signal.aborted) setError('Gagal memuat pengaturan akses workspace.'); }
    })();
    return () => abort.abort();
  }, [client, workspace, userId, attempt]);

  async function addMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true); setMessage(''); setError('');
    try {
      const result = await client.rpc('runtut_invite_team_member', {
        w: workspace, member_email: String(fields.get('email') ?? '').trim(),
        member_name: String(fields.get('name') ?? '').trim(), member_role: fields.get('role'),
      }).returns<boolean>();
      if (result.error) throw result.error;
      if (result.data === true) {
        form.reset();
        retry(n => n + 1);
        setMessage('Anggota ditambahkan ke daftar. Akses aktif saat anggota masuk dengan email yang sudah terverifikasi.');
      } else setMessage('Email ini sudah menjadi anggota workspace. Ubah jenis akunnya di bagian Jenis akun.');
    } catch {
      setError('Gagal menambahkan anggota. Periksa nama dan email, lalu coba lagi.');
    } finally { setBusy(false); }
  }

  function ruleValue(feature: Feature) {
    return edit[feature] ?? data?.rules.find(row => row.account_role === role && row.feature === feature)?.allowed ?? defaultAllowed(role, feature);
  }
  async function save(event: FormEvent<HTMLFormElement>, type: 'role' | 'rules') {
    event.preventDefault();
    setBusy(true); setMessage(''); setError('');
    try {
      const result = type === 'role'
        ? await client.from('runtut_account_roles')
          .upsert({ workspace_id: workspace, user_id: account, account_role: accountRole }, { onConflict: 'workspace_id,user_id' })
        : await client.from('runtut_feature_rules')
          .upsert(Object.entries(edit).map(([feature, allowed]) => ({ workspace_id: workspace, account_role: role, feature, allowed })),
            { onConflict: 'workspace_id,account_role,feature' });
      if (result.error) throw result.error;
      setMessage(type === 'role' ? 'Jenis akun disimpan.' : 'Izin fitur disimpan.');
      setEdit({}); retry(n => n + 1); onChange();
    } catch { setError('Perubahan akses gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  if (!data) return error
    ? <p role="alert">{error} <Button variant="secondary" onClick={() => { setError(''); retry(n => n + 1); }}>Coba lagi</Button></p>
    : <p role="status">Memuat pengaturan akses…</p>;

  return <div className="space-y-4">
    <p className="text-sm text-slate-700">Izin fitur menambah batas pada hak akses workspace, cakupan unit koordinator, dan penugasan PIC. Impor SIMRS, Setup Referensi, dan pengelolaan RBAC mengikuti akses admin workspace yang berlaku.</p>
    <section className="space-y-3 rounded-xl border border-slate-200 p-4">
      <h2 className="font-semibold">Tambah anggota</h2>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => void addMember(e)}>
        <label className="grid gap-1 text-sm">Nama anggota
          <input className={control} name="name" maxLength={160} disabled={busy} required />
        </label>
        <label className="grid gap-1 text-sm">Email anggota
          <input className={control} name="email" type="email" maxLength={254} disabled={busy} required />
        </label>
        <label className="grid gap-1 text-sm">Jenis akun
          <select className={control} name="role" defaultValue="staff" disabled={busy}>
            {roles.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <Button className="self-end justify-self-start" type="submit" disabled={busy}>Tambah anggota</Button>
      </form>
      <p className="text-sm text-slate-700">Anggota baru mendaftar sendiri dengan email yang dicatat. Akses aktif setelah email terverifikasi dan anggota masuk.</p>
      {data.pendingAccounts.length > 0 && <div className="space-y-2 border-t border-slate-200 pt-3">
        <h3 className="text-sm font-semibold">Menunggu anggota masuk</h3>
        <ul className="space-y-2 text-sm">{data.pendingAccounts.map(item => <li key={item.email} className="break-words">
          <strong>{item.name}</strong> · {item.email} · {roles.find(([id]) => id === item.role)?.[1]}
        </li>)}</ul>
      </div>}
    </section>
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <form className="space-y-3 rounded-xl border border-slate-200 p-4" onSubmit={e => void save(e, 'role')}>
        <h2 className="font-semibold">Jenis akun</h2>
        <label className="grid gap-1 text-sm">Anggota workspace
          <select className={control} value={account} disabled={busy} onChange={e => {
            const id = e.target.value;
            setAccount(id);
            setAccountRole(data.accounts.find(a => a.id === id)?.account_role ?? 'staff');
          }} required>
            <option value="">Pilih akun</option>
            {data.accounts.map(m => <option key={m.id} value={m.id}>{m.name}{m.id === userId ? ' (saya)' : ''}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Role
          <select className={control} value={accountRole} disabled={busy || !account} onChange={e => setAccountRole(e.target.value as Role)}>
            {roles.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <Button type="submit" disabled={busy || !account}>Simpan jenis akun</Button>
      </form>
      <form className="space-y-3 rounded-xl border border-slate-200 p-4" onSubmit={e => void save(e, 'rules')}>
        <h2 className="font-semibold">Izin fitur per role</h2>
        <label className="grid gap-1 text-sm">Role
          <select className={control} value={role} disabled={busy} onChange={e => { setRole(e.target.value as Role); setEdit({}); }}>
            {roles.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <fieldset className="grid gap-2" disabled={busy}>
          <legend className="sr-only">Fitur yang diizinkan</legend>
          {features.map(([id,label]) => <label key={id} className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" checked={ruleValue(id)} onChange={e => setEdit({ ...edit, [id]: e.target.checked })} />{label}
          </label>)}
        </fieldset>
        <Button type="submit" disabled={busy || !Object.keys(edit).length}>Simpan izin fitur</Button>
      </form>
    </div>
    {message && <p role="status" className="text-sm">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
  </div>;
}
