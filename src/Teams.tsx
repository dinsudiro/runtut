import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import LoadingRows from './components/LoadingRows';
import { Button } from './components/affectui/button-clean';
import { useWork, type Person } from './useWork';
import './work.css';

export type TeamMenu = 'task' | 'monitor' | 'event' | 'campaign' | 'pipeline' | 'ucc' | 'content' | 'contribution' | 'approvals' | 'plan' | 'visits' | 'crm' | 'leads';
type Level = 'none' | 'view' | 'edit';
type Team = { id: string; name: string; plan_unit: string | null; visit_units: string[]; revision: number; levels: Record<TeamMenu, Level>; members: number };
type Member = Person & { role: string; teams: string[] };
type Data = { teams: Team[]; people: Member[]; plan_units: string[]; visit_units: string[] };
const groups: [string, [TeamMenu, string][]][] = [
  ['Ruang Kerja', [['task', 'Tugas Saya'], ['monitor', 'Monitoring CRM'], ['event', 'Event'], ['campaign', 'Campaign'], ['pipeline', 'Pipeline Mitra'], ['ucc', 'Teman UCC Saya'],
    ['content', 'Rencana Konten'], ['contribution', 'Kontribusi Saya'], ['approvals', 'Approval']]],
  ['Menu lain', [['plan', 'Target & Analitik'], ['visits', 'Kunjungan'], ['crm', 'CRM'], ['leads', 'Leads Campaign Ads']]],
];
const levels: [Level, string][] = [['none', 'Tidak tampil'], ['view', 'Lihat saja'], ['edit', 'Bisa ubah']];
const roleNames: Record<string, string> = { director: 'Direktur', manager: 'Manager', coordinator: 'Koordinator', staff: 'Staf / Pelaksana' };

export default function Teams({ client, workspace }: { client: SupabaseClient; workspace: string }) {
  const { data, loadError, reload, busy, error, message, run, clear } = useWork<Data>(client, 'runtut_teams', workspace);
  const [chosen, setChosen] = useState('');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Centang langsung terlihat selagi disimpan, lalu mengikuti data terbaru.
  const [pending, setPending] = useState<{ id: string; teams: string[] } | null>(null);
  useEffect(() => setPending(null), [data]);
  const [area, setArea] = useState<'team' | 'member'>('team');
  if (!data) return loadError
    ? <p role="alert" className="rt-notice" data-tone="danger">Tim gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat tim…" />;
  const team = adding ? undefined : data.teams.find(item => item.id === chosen) ?? data.teams[0];
  const status = <>
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
  </>;
  async function act(where: typeof area, action: string, payload: Record<string, unknown>, done: string) {
    setArea(where);
    return run(action, payload, done);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const payload = {
      id: team?.id, revision: team?.revision, name: fields.get('name'), plan_unit: fields.get('plan_unit'), visit_units: fields.getAll('visit_units'),
      levels: Object.fromEntries(groups.flatMap(([, items]) => items.map(([id]) => [id, fields.get(`level-${id}`)]))),
    };
    if (await act('team', 'save', payload, team ? 'Tim disimpan.' : 'Tim ditambahkan.')) { setAdding(false); setRemoving(false); }
  }
  const teamsOf = (person: Member) => pending?.id === person.id ? pending.teams : person.teams;
  async function toggle(person: Member, id: string, on: boolean) {
    const teams = on ? [...person.teams, id] : person.teams.filter(item => item !== id);
    setPending({ id: person.id, teams });
    if (!await act('member', 'members', { person: person.id, teams }, `Tim ${person.name} disimpan.`)) setPending(null);
  }

  return <>
    <section className="rt-card space-y-3" aria-label="Tim tiap anggota">
      <h2 className="font-semibold">Tim tiap anggota</h2>
      <p className="text-sm text-muted">Boleh lebih dari satu tim. Yang berlaku akses paling luas. Anggota tanpa tim melihat semua menu sesuai perannya. Direktur dan manager selalu melihat semua.</p>
      {area === 'member' && status}
      {data.teams.length === 0 ? <p>Tambah tim dulu di bawah.</p> : <ul className="divide-y divide-line">{data.people.map(person => <li key={person.id} className="team-member">
        <div className="min-w-0 break-words"><strong>{person.name}{person.me ? ' (saya)' : ''}</strong><p className="text-sm text-muted">{roleNames[person.role] ?? person.role}</p></div>
        <div role="group" aria-label={`Tim ${person.name}`} className="team-choices">{data.teams.map(item => <label key={item.id} className="work-check">
          <input type="checkbox" checked={teamsOf(person).includes(item.id)} disabled={busy} onChange={event => void toggle(person, item.id, event.target.checked)} />{item.name}</label>)}</div>
      </li>)}</ul>}
    </section>

    <section className="rt-card space-y-3" aria-label="Menu per tim">
      <div className="rt-toolbar"><h2 className="rt-grow font-semibold">Menu per tim</h2>
        {!adding && <Button type="button" variant="secondary" disabled={busy} onClick={() => { clear(); setRemoving(false); setAdding(true); }}>Tambah tim</Button>}</div>
      {!adding && data.teams.length > 0 && <nav className="runtut-tabs" aria-label="Pilih tim">{data.teams.map(item => <button key={item.id} type="button" aria-current={item.id === team?.id ? 'page' : undefined}
        onClick={() => { clear(); setRemoving(false); setChosen(item.id); }}>{item.name}</button>)}</nav>}
      {area === 'team' && status}
      {(adding || team) && <form key={team ? team.id + team.revision : 'new'} className="space-y-4" aria-label={team ? `Atur tim ${team.name}` : 'Tim baru'} onSubmit={event => void save(event)}>
        <label className="rt-label">Nama tim<input className="rt-input" name="name" required maxLength={60} defaultValue={team?.name} disabled={busy} /></label>
        {groups.map(([title, items]) => <fieldset key={title} className="team-menus" disabled={busy}><legend className="font-semibold">{title}</legend>
          {items.map(([id, label]) => <label key={id} className="rt-label">{label}<select className="rt-input" name={`level-${id}`} defaultValue={team?.levels[id] ?? 'edit'}>
            {levels.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>)}
        </fieldset>)}
        <details><summary className="cursor-pointer font-semibold">Filter awal{team && (team.plan_unit || team.visit_units.length) ? ' · aktif' : ''}</summary>
          <div className="mt-2 space-y-3">
            <p className="text-sm text-muted">Halaman langsung terbuka dengan pilihan ini. Anggota tetap bisa menggantinya.</p>
            <label className="rt-label">Unit di Target<select className="rt-input" name="plan_unit" defaultValue={team?.plan_unit ?? ''} disabled={busy}>
              <option value="">Semua unit</option>{[...new Set([...data.plan_units, ...(team?.plan_unit ? [team.plan_unit] : [])])].map(unit => <option key={unit}>{unit}</option>)}</select></label>
            <fieldset disabled={busy}><legend className="rt-label">Unit layanan di Kunjungan</legend>
              <div className="team-units">{[...new Set([...data.visit_units, ...(team?.visit_units ?? [])])].map(unit => <label key={unit} className="work-check">
                <input type="checkbox" name="visit_units" value={unit} defaultChecked={team?.visit_units.includes(unit)} />{unit}</label>)}</div></fieldset>
          </div></details>
        {removing && team ? <div className="rt-notice space-y-2" data-tone="danger"><p>Hapus tim {team.name}? Pengaturan menunya ikut terhapus.</p>
          <div className="rt-actions"><Button type="button" variant="destructive" loading={busy} disabled={busy} onClick={async () => {
            if (await act('team', 'delete', { id: team.id }, 'Tim dihapus.')) { setRemoving(false); setChosen(''); }
          }}>Hapus tim</Button><Button type="button" variant="ghost" disabled={busy} onClick={() => setRemoving(false)}>Batal</Button></div></div>
          : <div className="rt-actions"><Button type="submit" loading={busy} disabled={busy}>{team ? 'Simpan tim' : 'Tambah tim'}</Button>
            {adding ? <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); setAdding(false); }}>Batal</Button>
              : team && (team.members === 0 ? <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); setRemoving(true); }}>Hapus</Button>
                : <span className="text-sm text-muted">{team.members} anggota</span>)}</div>}
      </form>}
    </section>
  </>;
}
