import LoadingRows from './components/LoadingRows';
import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from './components/affectui/button-clean';
import Teams, { type TeamMenu } from './Teams';

export const features = [
  ['space', 'Ruang Kerja'], ['plan', 'Target & Analitik'], ['visits', 'Kunjungan'], ['import', 'Impor Excel SIMRS'],
  ['approvals', 'Approval'], ['crm', 'CRM Mitra dan Penjamin'], ['references', 'Setup Referensi'],
] as const;
const roles = [
  ['director', 'Direktur'], ['manager', 'Manager'], ['coordinator', 'Koordinator'], ['staff', 'Staf / Pelaksana'],
] as const;
type Role = typeof roles[number][0];
type Feature = typeof features[number][0];
type Rules = Record<Feature, boolean>;
// menus: 0 tidak tampil, 1 lihat saja, 2 bisa ubah. Sudah menggabungkan peran dan tim.
export type WorkspaceAccess = {
  role: Role; admin: boolean; features: Rules; menus: Record<TeamMenu, 0 | 1 | 2>; teams: string[]; plan_unit: string | null; visit_units: string[];
};
type Account = { id: string; name: string; account_role: Role };
type TeamProfile = { id: string; name: string; role: Role; email: string | null; user_id: string | null };
type PendingAccount = { email: string; name: string; role: Role };
type Rule = { account_role: Role; feature: Feature; allowed: boolean };
const defaultAllowed = (role: Role, feature: Feature) =>
  (feature !== 'import' && feature !== 'references') || role === 'director' || role === 'manager';

export default function WorkspaceRbac({ client, workspace, userId, onChange }: {
  client: SupabaseClient; workspace: string; userId: string; onChange: () => void;
}) {
  const [data, setData] = useState<{ accounts: Account[]; rules: Rule[]; pendingAccounts: PendingAccount[]; profiles: TeamProfile[] }>();
  const [role, setRole] = useState<Role>('director');
  const [account, setAccount] = useState('');
  const [accountRole, setAccountRole] = useState<Role>('staff');
  const [edit, setEdit] = useState<Partial<Rules>>({});
  const [attempt, retry] = useState(0);
  const [linking, setLinking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const [accounts, rules, pendingAccounts, profiles] = await Promise.all([
          client.rpc('runtut_rbac_accounts', { w: workspace }).returns<Account[]>().abortSignal(abort.signal),
          client.from('runtut_feature_rules').select('account_role,feature,allowed').eq('workspace_id', workspace).returns<Rule[]>().abortSignal(abort.signal),
          client.rpc('runtut_pending_team_members', { w: workspace }).returns<PendingAccount[]>().abortSignal(abort.signal),
          client.rpc('runtut_team_profiles', { w: workspace }).returns<TeamProfile[]>().abortSignal(abort.signal),
        ]);
        if (abort.signal.aborted) return;
        if (accounts.error || rules.error || pendingAccounts.error || profiles.error) throw new Error();
        setData({ accounts: accounts.data ?? [], rules: rules.data ?? [], pendingAccounts: pendingAccounts.data ?? [], profiles: profiles.data ?? [] });
      } catch { if (!abort.signal.aborted) setError('Gagal memuat pengaturan akses workspace.'); }
    })();
    return () => abort.abort();
  }, [client, workspace, userId, attempt]);

  async function saveProfile(event: FormEvent<HTMLFormElement>, profile: string | null = null) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const email = String(fields.get('email') ?? '').trim();
    setBusy(true); setMessage(''); setError('');
    try {
      const result = await client.rpc('runtut_save_team_profile', {
        w: workspace, profile, member_email: email || null,
        member_name: fields.get('name'), member_role: fields.get('role'),
      });
      if (result.error) {
        setError(result.error.code === 'PT409' || result.error.code === '22023'
          ? result.error.message : 'Profil gagal disimpan. Periksa isian dan coba lagi.');
        return;
      }
      form.reset();
      setLinking(null);
      retry(n => n + 1);
      setMessage(email ? 'Email disimpan. Jika belum menjadi anggota, pemilik email perlu masuk setelah verifikasi.'
        : 'Profil anggota ditambahkan dan bisa dipilih sebagai PIC.');
    } catch {
      setError('Profil gagal disimpan. Coba lagi.');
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
    ? <p role="alert" className="rt-notice" data-tone="danger">{error} <Button variant="secondary" onClick={() => { setError(''); retry(n => n + 1); }}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat pengaturan akses…" />;

  return <div className="space-y-4">
    <p className="rt-notice">Peran menentukan boleh melakukan apa. Tim menentukan menu yang tampil. Impor SIMRS, Setup Referensi, dan pengelolaan RBAC mengikuti akses admin workspace yang berlaku.</p>
    <section className="rt-card space-y-3">
      <h2 className="font-semibold">Tambah anggota</h2>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => void saveProfile(e)}>
        <label className="rt-label">Nama anggota
          <input className="rt-input" name="name" maxLength={160} disabled={busy} required />
        </label>
        <label className="rt-label">Email anggota (opsional)
          <input className="rt-input" name="email" type="email" maxLength={254} disabled={busy} />
        </label>
        <label className="rt-label">Jenis akun
          <select className="rt-input" name="role" defaultValue="staff" disabled={busy}>
            {roles.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <Button className="self-end justify-self-start" type="submit" disabled={busy}>Tambah anggota</Button>
      </form>
      <p className="text-sm text-muted">Profil bisa dipilih sebagai PIC tanpa email. Hubungkan email agar anggota bisa mengakses workspace setelah verifikasi dan masuk.</p>
      {data.profiles.length > 0 && <ul className="divide-y divide-line" aria-label="Profil anggota">
        {data.profiles.map(item => <li key={item.id} className="space-y-2 py-3">
          <div className="rt-toolbar">
            <div className="rt-grow break-words">
              <strong>{item.name}</strong>
              <p className="text-muted">{roles.find(([id]) => id === item.role)?.[1]} · {
                item.user_id ? 'Akun terhubung' : item.email ? 'Menunggu anggota masuk' : 'Belum punya akun'
              }</p>
              {item.email && <p className="text-muted">{item.email}</p>}
            </div>
            {!item.user_id && linking !== item.id && <Button type="button" variant="secondary" disabled={busy}
              onClick={() => { setLinking(item.id); setError(''); }}>{item.email ? 'Ubah email' : 'Hubungkan akun'}</Button>}
          </div>
          {linking === item.id && <form className="rt-toolbar" onSubmit={event => void saveProfile(event,item.id)}>
            <label className="rt-label rt-grow">Email untuk {item.name}
              <input className="rt-input" name="email" type="email" defaultValue={item.email ?? ''} maxLength={254} disabled={busy} required autoFocus />
            </label>
            <Button type="submit" loading={busy} disabled={busy}>Simpan email</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setLinking(null)}>Batal</Button>
          </form>}
        </li>)}
      </ul>}
      {data.pendingAccounts.some(item => !data.profiles.some(profile => profile.email === item.email)) && <div className="space-y-2 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">Menunggu anggota masuk</h3>
        <ul className="space-y-2 text-sm">{data.pendingAccounts.filter(item => !data.profiles.some(profile => profile.email === item.email)).map(item => <li key={item.email} className="break-words">
          <strong>{item.name}</strong> · {item.email} · {roles.find(([id]) => id === item.role)?.[1]}
        </li>)}</ul>
      </div>}
    </section>
    <Teams key={attempt} client={client} workspace={workspace} />
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <form className="rt-card space-y-3" onSubmit={e => void save(e, 'role')}>
        <h2 className="font-semibold">Jenis akun</h2>
        <label className="rt-label">Anggota workspace
          <select className="rt-input" value={account} disabled={busy} onChange={e => {
            const id = e.target.value;
            setAccount(id);
            setAccountRole(data.accounts.find(a => a.id === id)?.account_role ?? 'staff');
          }} required>
            <option value="">Pilih akun</option>
            {data.accounts.map(m => <option key={m.id} value={m.id}>{m.name}{m.id === userId ? ' (saya)' : ''}</option>)}
          </select>
        </label>
        <label className="rt-label">Role
          <select className="rt-input" value={accountRole} disabled={busy || !account} onChange={e => setAccountRole(e.target.value as Role)}>
            {roles.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <Button type="submit" disabled={busy || !account}>Simpan jenis akun</Button>
      </form>
      <form className="rt-card space-y-3" onSubmit={e => void save(e, 'rules')}>
        <h2 className="font-semibold">Izin fitur per role</h2>
        <label className="rt-label">Role
          <select className="rt-input" value={role} disabled={busy} onChange={e => { setRole(e.target.value as Role); setEdit({}); }}>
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
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
  </div>;
}
