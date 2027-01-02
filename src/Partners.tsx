import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AccountStatus, ClassBadge, useCrmAccounts } from './CrmAccounts';
import PartnerCrm from './PartnerCrm';
import PartnerGaps from './PartnerGaps';
import ListTools, { SortHead, useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import RowName from './components/RowName';
import { Badge } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import { useReferenceEditor } from './components/useReferenceEditor';
import { showDate, useWork, type Person } from './useWork';
import './work.css';

type Group = { key: string; name: string };
type Partner = {
  id: string; name: string; partner_type: string | null; contact: string | null; channel: string | null; note: string | null; revision: number;
  pic: string | null; pic_name: string | null; visits: number; revenue: number; last_on: string | null;
  payers: { name: string; visits: number; revenue: number }[]; groups: Group[];
};
type Unknown = Group & { visits: number; payers: string[] | null; suggest: string | null };
type Data = { manager: boolean; can_assign: boolean; people: Person[]; types: string[]; items: Partner[]; unknown?: Unknown[]; ignored?: Group[] };
type Tab = 'list' | 'unknown' | 'gaps';
const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const count = new Intl.NumberFormat('id-ID');

export default function Partners({ client, workspace, initial = null, readOnly = false }: { client: SupabaseClient; workspace: string; initial?: string | null; readOnly?: boolean }) {
  const work = useWork<Data>(client, 'runtut_partners', workspace);
  const { data, loadError, reload, busy, error, message, run, clear } = work;
  const accounts = useCrmAccounts(client, workspace, 'partner');
  const editor = useReferenceEditor();
  const opened = useRef(false);
  const [tab, setTab] = useState<Tab>('list');
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<'detail' | 'edit' | 'delete'>('detail');
  const [query, setQuery] = useState('');
  const [pic, setPic] = useState('');
  const [grade, setGrade] = useState('');
  const classOf = (item: Partner) => accounts.data?.items.find(row => row.account === item.id)?.class;
  const sorting = useSort<Partner>([{ id: 'name', label: 'Nama mitra', value: row => row.name }, { id: 'class', label: 'Kelas', value: row => classOf(row) }, { id: 'pic', label: 'PIC', value: row => row.pic_name },
    { id: 'visits', label: 'Kunjungan', value: row => row.visits, desc: true }, { id: 'revenue', label: 'Pendapatan', value: row => row.revenue, desc: true }], 'Nama A ke Z');
  const [picked, setPicked] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  // Dibuka langsung ke satu mitra dari Pipeline atau halaman penjamin.
  useEffect(() => {
    if (!initial || !data || opened.current) return;
    opened.current = true;
    if (data.items.some(item => item.id === initial)) { setOpenId(initial); setMode('detail'); editor.show(); }
  }, [initial, data, editor]);
  if (!data) return loadError
    ? <p role="alert" className="rt-notice" data-tone="danger">Daftar mitra gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat mitra…" />;
  const { manager } = data;
  const unknown = data.unknown ?? [];
  const chosen = picked.filter(key => unknown.some(item => item.key === key));
  const term = query.trim().toLowerCase();
  const pics = [...new Set(data.items.map(item => item.pic_name ?? ''))].sort();
  const rows = sorting.sort(data.items.filter(item => (!pic || (item.pic_name ?? 'none') === pic) && (!grade || (classOf(item) ?? '-') === grade) && (!term || [item.name, item.partner_type, item.pic_name, ...item.groups.map(group => group.name)]
    .some(text => text?.toLowerCase().includes(term)))));
  const selected = data.items.find(item => item.id === openId);
  function show(id: string | null, next: typeof mode) { clear(); setOpenId(id); setMode(next); editor.show(); }
  function close(saved = false) { setOpenId(null); setMode('detail'); editor.close(saved); }
  function change(next: Tab) { clear(); close(); setTab(next); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (await run('save', { ...fields, id: selected?.id, revision: selected?.revision }, selected ? 'Data mitra diperbarui.' : 'Mitra ditambahkan.')) close(true);
  }
  async function decide(action: 'create' | 'link' | 'ignore', groups: string[], done: string, partner?: string) {
    if (await run(action, { groups, id: partner }, done)) { setPicked([]); setTarget(''); }
  }

  return <div className="space-y-4">
    {manager && <nav className="runtut-tabs" aria-label="Bagian mitra">
      {([['list', 'Daftar mitra'], ['unknown', 'Belum dikenali'], ...(data.can_assign ? [['gaps', 'Pasien tanpa mitra']] : [])] as [Tab, string][]).map(([id, label]) =>
        <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => change(id)}>{label}
          {id === 'unknown' && unknown.length > 0 && <span className="runtut-review-count">{count.format(unknown.length)}</span>}</button>)}
    </nav>}
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    {error && !editor.open && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
    {loadError && <p role="alert" className="rt-notice" data-tone="danger">Daftar terbaru gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>}

    {tab === 'gaps' && data.can_assign && <PartnerGaps client={client} workspace={workspace} partners={data.items} onChanged={reload} />}

    {tab === 'unknown' && manager && <>
      <p className="text-sm text-muted">Nama dari kolom Group SIMRS yang belum punya mitra. Keputusan di sini berlaku juga untuk impor berikutnya.</p>
      {unknown.length === 0 ? <p className="rt-empty">Semua nama Group sudah dikenali.</p> : <>
        <div className="rt-toolbar">
          <label className="work-check"><input type="checkbox" checked={chosen.length === unknown.length} disabled={busy}
            onChange={event => setPicked(event.target.checked ? unknown.slice(0, 200).map(item => item.key) : [])} />Pilih semua</label>
          <Button type="button" disabled={busy || !chosen.length} onClick={() => void decide('create', chosen, `${chosen.length} mitra ditambahkan dari Group.`)}>Jadikan mitra{chosen.length ? ` (${chosen.length})` : ''}</Button>
          <label className="rt-label">Tautkan ke mitra<select className="rt-input" value={target} disabled={busy || !chosen.length} onChange={event => setTarget(event.target.value)}>
            <option value="">Pilih mitra</option>{data.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <Button type="button" variant="secondary" disabled={busy || !chosen.length || !target} onClick={() => void decide('link', chosen, 'Nama Group ditautkan.', target)}>Tautkan</Button>
          <Button type="button" variant="ghost" disabled={busy || !chosen.length} onClick={() => void decide('ignore', chosen, 'Nama Group diabaikan.')}>Abaikan</Button>
        </div>
        <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Nama Group belum dikenali"><table className="rt-table">
          <thead><tr><th scope="col">Nama Group</th><th scope="col" className="rt-num">Kunjungan</th><th scope="col">Penjamin</th><th scope="col">Mirip dengan</th></tr></thead>
          <tbody>{unknown.map(item => {
            const similar = data.items.find(partner => partner.id === item.suggest);
            return <tr key={item.key} data-selected={chosen.includes(item.key) || undefined}>
              <th scope="row"><label className="work-check"><input type="checkbox" checked={chosen.includes(item.key)} disabled={busy}
                onChange={event => setPicked(event.target.checked ? [...chosen, item.key] : chosen.filter(key => key !== item.key))} /><RowName>{item.name}</RowName></label></th>
              <td className="rt-num" data-label="Kunjungan">{count.format(item.visits)}</td><td data-label="Penjamin">{item.payers?.join(', ') ?? '—'}</td>
              <td data-label="Mirip dengan">{similar ? <Button type="button" variant="secondary" disabled={busy}
                onClick={() => void decide('link', [item.key], `${item.name} ditautkan ke ${similar.name}.`, similar.id)}>Tautkan ke {similar.name}</Button> : '—'}</td>
            </tr>;
          })}</tbody></table></div>
      </>}
      {!!data.ignored?.length && <details className="rt-card"><summary className="cursor-pointer font-semibold">Diabaikan ({data.ignored.length})</summary>
        <ul className="mt-2 divide-y divide-line">{data.ignored.map(item => <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="min-w-0">{item.name}</span>
          <Button type="button" variant="ghost" disabled={busy} aria-label={`Munculkan lagi ${item.name}`} onClick={() => void run('unlink', { groups: [item.key] }, 'Nama Group dimunculkan lagi.')}>Munculkan lagi</Button></li>)}</ul></details>}
    </>}

    {tab === 'list' && <>
      {manager && <div className="rt-actions"><Button ref={editor.addButtonRef} type="button" onClick={() => show(null, 'edit')}>Tambah mitra</Button></div>}
      {editor.open && mode === 'edit' && manager && <form key={selected?.id ?? 'new'} ref={editor.formRef} className="rt-card work-form" aria-label={selected ? 'Ubah mitra' : 'Mitra baru'} onSubmit={event => void submit(event)}>
        <h2>{selected ? 'Ubah mitra' : 'Mitra baru'}</h2>
        {error && <p role="alert" className="rt-notice work-wide" data-tone="danger">{error}</p>}
        <label className="rt-label work-wide">Nama mitra<input className="rt-input" name="name" required maxLength={200} defaultValue={selected?.name} disabled={busy} placeholder="Misalnya Club Bola Bogor" /></label>
        <label className="rt-label">Tipe mitra (opsional)<select className="rt-input" name="partner_type" defaultValue={selected?.partner_type ?? ''} disabled={busy}>
          <option value="">Belum ditentukan</option>{data.types.map(type => <option key={type}>{type}</option>)}</select></label>
        <label className="rt-label">PIC (opsional)<select className="rt-input" name="pic" defaultValue={selected?.pic ?? ''} disabled={busy}>
          <option value="">Ikut PIC penjamin</option>{data.people.map(person => <option key={person.id} value={person.id}>{person.name}{person.me ? ' (saya)' : ''}</option>)}</select></label>
        <label className="rt-label">Nama kontak (opsional)<input className="rt-input" name="contact" maxLength={160} defaultValue={selected?.contact ?? ''} disabled={busy} /></label>
        <label className="rt-label">Telepon atau email (opsional)<input className="rt-input" name="channel" maxLength={160} defaultValue={selected?.channel ?? ''} disabled={busy} /></label>
        <label className="rt-label work-wide">Catatan (opsional)<textarea className="rt-input" name="note" maxLength={2000} defaultValue={selected?.note ?? ''} disabled={busy} /></label>
        <div className="rt-actions work-wide"><Button type="submit" loading={busy} disabled={busy}>{selected ? 'Simpan perubahan' : 'Simpan mitra'}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); close(); }}>Batal</Button></div>
      </form>}
      {editor.open && selected && mode !== 'edit' && <section className="rt-card space-y-4" aria-label={`Rincian ${selected.name}`}>
        <div className="work-detail-head"><div><h2>{selected.name}</h2>{selected.partner_type && <p className="text-sm text-muted">{selected.partner_type}</p>}</div></div>
        {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
        <dl className="rt-dl">{[['PIC', selected.pic_name ?? 'Ikut PIC penjamin'], ['Kontak', [selected.contact, selected.channel].filter(Boolean).join(' · ') || '—'],
          ['Kunjungan', count.format(selected.visits)], ['Pendapatan', currency.format(selected.revenue)], ['Kunjungan terakhir', showDate(selected.last_on)],
        ].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        {selected.note && <p className="whitespace-pre-wrap break-words">{selected.note}</p>}
        {selected.payers.length > 0 && <div className="space-y-2"><h3 className="font-semibold">Pendapatan per penjamin</h3>
          <ul className="divide-y divide-line">{selected.payers.map(payer => <li key={payer.name} className="flex flex-wrap justify-between gap-2 py-2">
            <span className="min-w-0">{payer.name}<small className="block text-muted">{count.format(payer.visits)} kunjungan</small></span><span className="tabular-nums">{currency.format(payer.revenue)}</span></li>)}</ul></div>}
        <AccountStatus state={accounts} account={selected.id} kind="partner" readOnly={readOnly} />
        <PartnerCrm key={selected.id} onActivity={accounts.reload} client={client} workspace={workspace} partner={selected.id} readOnly={readOnly} />
        {selected.groups.length > 0 && <div className="space-y-2"><h3 className="font-semibold">Nama Group SIMRS</h3>
          <ul className="divide-y divide-line">{selected.groups.map(group => <li key={group.key} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="min-w-0">{group.name}</span>
            {manager && <Button type="button" variant="ghost" disabled={busy} aria-label={`Lepas ${group.name}`}
              onClick={() => void run('unlink', { groups: [group.key] }, 'Nama Group dilepas dan kembali ke Belum dikenali.')}>Lepas</Button>}</li>)}</ul></div>}
        {mode === 'delete' ? <div className="rt-notice space-y-2" data-tone="danger"><p>Hapus mitra ini? Data kunjungan tetap ada, tetapi tautannya ke mitra ini dilepas.</p>
          <div className="rt-actions"><Button type="button" loading={busy} disabled={busy} onClick={() => void run('delete', { id: selected.id, revision: selected.revision }, 'Mitra dihapus.').then(done => { if (done) close(true); })}>Hapus mitra</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); setMode('detail'); }}>Batal</Button></div></div>
          : <div className="rt-actions">{manager && <><Button type="button" variant="secondary" disabled={busy} onClick={() => show(selected.id, 'edit')}>Ubah</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); setMode('delete'); }}>Hapus</Button></>}
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { clear(); close(); }}>Tutup</Button></div>}
      </section>}
      {data.items.length > 0 && <ListTools active={Number(Boolean(pic)) + Number(Boolean(grade))} sorting={sorting} search={<label className="rt-label">Cari mitra<input type="search" className="rt-input" value={query} maxLength={160} placeholder="Nama, tipe, PIC, atau nama Group" onChange={event => setQuery(event.target.value)} /></label>}>
        <label className="rt-label">PIC<select className="rt-input" value={pic} onChange={event => setPic(event.target.value)}>
          <option value="">Semua PIC</option>{pics.map(name => <option key={name} value={name || 'none'}>{name || 'Ikut PIC penjamin'}</option>)}</select></label>
        <label className="rt-label">Kelas<select className="rt-input" value={grade} onChange={event => setGrade(event.target.value)}>
          <option value="">Semua kelas</option>{['A', 'B', 'C'].map(name => <option key={name}>{name}</option>)}<option value="-">Belum ada kelas</option></select></label>
      </ListTools>}
      {rows.length === 0 ? <p className="rt-empty">{data.items.length ? 'Tidak ada mitra yang cocok.' : manager ? 'Belum ada mitra. Tambah sendiri, atau ambil dari nama Group di tab Belum dikenali.' : 'Belum ada mitra yang dikelola.'}</p>
        : <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Daftar mitra"><table className="rt-table">
          <thead><tr><SortHead sorting={sorting} id="name">Mitra</SortHead><SortHead sorting={sorting} id="pic">PIC</SortHead><th scope="col">Penjamin</th><SortHead sorting={sorting} id="visits" className="rt-num">Kunjungan</SortHead><SortHead sorting={sorting} id="revenue" className="rt-num">Pendapatan</SortHead></tr></thead>
          <tbody>{rows.map(row => <tr key={row.id} data-selected={row.id === openId || undefined}>
            <th scope="row"><button type="button" className="work-link" onClick={() => show(row.id, 'detail')}><RowName>{row.name}</RowName></button>{row.partner_type && <small>{row.partner_type}</small>}
              <ClassBadge value={classOf(row)} /></th>
            <td data-label="PIC">{row.pic_name ?? <Badge size="md" tone="neutral">Ikut PIC penjamin</Badge>}</td>
            <td data-label="Penjamin">{row.payers.length ? row.payers.slice(0, 2).map(payer => payer.name).join(', ') + (row.payers.length > 2 ? ` +${row.payers.length - 2}` : '') : '—'}</td>
            <td className="rt-num" data-label="Kunjungan">{count.format(row.visits)}</td><td className="rt-num" data-label="Pendapatan">{currency.format(row.revenue)}</td></tr>)}</tbody></table></div>}
    </>}
  </div>;
}
