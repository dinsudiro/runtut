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
type Rule = { account_role: Role; feature: Feature; allowed: boolean };
const defaultAllowed = (role: Role, feature: Feature) =>
  (feature !== 'import' && feature !== 'references') || role === 'director' || role === 'manager';

export default function WorkspaceRbac({ client, workspace, userId, onChange }: {
  client: SupabaseClient; workspace: string; userId: string; onChange: () => void;
}) {
  const [data, setData] = useState<{ accounts: Account[]; rules: Rule[] }>();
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
        const [accounts, rules] = await Promise.all([
          client.rpc('runtut_rbac_accounts', { w: workspace }).returns<Account[]>().abortSignal(abort.signal),
          client.from('runtut_feature_rules').select('account_role,feature,allowed').eq('workspace_id', workspace).returns<Rule[]>().abortSignal(abort.signal),
        ]);
        if (abort.signal.aborted) return;
        if (accounts.error || rules.error) throw new Error();
        setData({ accounts: accounts.data ?? [], rules: rules.data ?? [] });
      } catch { if (!abort.signal.aborted) setError('Gagal memuat pengaturan akses workspace.'); }
    })();
    return () => abort.abort();
  }, [client, workspace, userId, attempt]);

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
