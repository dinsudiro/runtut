import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ClassBadge, alerting, currency, percent, type Account, type AccountKind } from './CrmAccounts';
import { ActivityForm } from './PayerCrm';
import ListTools, { SortHead, useSort } from './components/ListTools';
import LoadingRows from './components/LoadingRows';
import RowName from './components/RowName';
import { todayJakarta } from './components/WorkCalendar';
import { Badge, type BadgeTone } from './components/affectui/badge-clean';
import { Button } from './components/affectui/button-clean';
import { showDate } from './useWork';
import './work.css';

type Row = Account & { kind: AccountKind; last_kind: string | null; last_summary: string | null };
type Status = 'drop' | 'due' | 'safe';
const statusOf = (row: Row): Status => alerting(row) ? 'drop' : row.overdue ? 'due' : 'safe';
const statuses: Record<Status, [string, BadgeTone]> = { drop: ['Turun tajam', 'danger'], due: ['Perlu dihubungi', 'warning'], safe: ['Aman', 'success'] };
const filters: ['' | Status, string][] = [['', 'Semua akun'], ['drop', 'Turun tajam'], ['due', 'Perlu dihubungi'], ['safe', 'Aman']];
const shortMonth = new Intl.DateTimeFormat('id-ID', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const keyOf = (row: Row) => row.kind + row.account;

function Trend({ row }: { row: Row }) {
  if (!row.base_revenue) return null;
  const change = Math.round((row.month_revenue / row.base_revenue - 1) * 100);
  if (!change) return <small>Tetap</small>;
  return <small className="crm-trend" data-down={change < 0 || undefined}>{change < 0 ? 'Turun' : 'Naik'} {percent.format(Math.abs(change))}%</small>;
}
// Akun yang belum pernah dihubungi dihitung paling awal, kelas C tidak punya jadwal.
const nextOrder = (row: Row) => row.class === 'C' ? null : row.due_on ?? '0000';
function nextContact(row: Row) {
  if (row.class === 'C') return ['Tanpa jadwal', ''];
  if (!row.due_on) return ['Sekarang', ''];
  const days = Math.round((Date.parse(row.due_on) - Date.parse(todayJakarta())) / 86400000);
  return [showDate(row.due_on), days < 0 ? `Lewat ${-days} hari` : days ? `${days} hari lagi` : 'Hari ini'];
}

// Penjamin dan mitra milik PIC yang sedang masuk. Akun PIC lain tidak ikut dikirim dari database.
export default function CrmMonitor({ client, workspace, readOnly, onOpen }: {
  client: SupabaseClient; workspace: string; readOnly: boolean; onOpen?: (kind: AccountKind, account: string) => void;
}) {
  const [rows, setRows] = useState<Row[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<'' | Status>('');
  const [classes, setClasses] = useState('AB');
  const [query, setQuery] = useState('');
  const [noting, setNoting] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const panel = useRef<HTMLElement>(null);
  const sorting = useSort<Row>([{ id: 'name', label: 'Nama', value: row => row.name }, { id: 'class', label: 'Kelas', value: row => row.class },
    { id: 'revenue', label: 'Pendapatan bulan terakhir', value: row => row.month_revenue, desc: true },
    { id: 'last', label: 'Kontak terakhir', value: row => row.last_contact }, { id: 'next', label: 'Kontak berikutnya', value: nextOrder }], 'Paling mendesak');
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void (async () => {
      try {
        const result = await client.rpc('runtut_crm_accounts', { w: workspace, action: 'monitor' }).returns<Row[]>().abortSignal(abort.signal);
        if (abort.signal.aborted) return;
        if (result.error || !result.data) setFailed(true); else setRows(result.data as Row[]);
      } catch { if (!abort.signal.aborted) setFailed(true); }
    })();
    return () => abort.abort();
  }, [client, workspace, attempt]);
  useEffect(() => {
    if (!noting) return;
    panel.current?.scrollIntoView({ block: 'nearest' });
    panel.current?.querySelector<HTMLElement>('select')?.focus({ preventScroll: true });
  }, [noting]);
  const reload = () => setAttempt(value => value + 1);
  async function save(row: Row, input: Record<string, FormDataEntryValue>) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = row.kind === 'payer' ? await client.rpc('hospitalops_payer_crm', { w: workspace, action: 'activity', payer: row.account, input })
        : await client.rpc('runtut_partner_crm', { w: workspace, action: 'activity', payload: { ...input, partner: row.account } });
      if (result.error) { setError('Interaksi gagal disimpan. Periksa isian lalu coba lagi.'); return; }
      setMessage(`Interaksi dengan ${row.name} dicatat.`); setNoting(null); reload();
    } catch { setError('Interaksi gagal disimpan. Coba lagi.'); }
    finally { setBusy(false); }
  }
  if (!rows) return failed ? <p role="alert" className="rt-notice" data-tone="danger">Monitoring CRM gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>
    : <LoadingRows label="Memuat akun…" />;
  if (!rows.length) return <p className="rt-empty">Belum ada penjamin atau mitra yang PIC-nya akun ini.</p>;
  const term = query.trim().toLowerCase();
  const scope = rows.filter(row => (!classes || classes.includes(row.class ?? '-')) && (!term || row.name.toLowerCase().includes(term)));
  const shown = sorting.sort(scope.filter(row => !filter || statusOf(row) === filter));
  const month = rows.find(row => row.month_on)?.month_on;
  const revenueLabel = month ? `Pendapatan ${shortMonth.format(new Date(month + 'T00:00:00Z'))}` : 'Pendapatan';

  return <div className="space-y-4">
    {failed && <p role="alert" className="rt-notice" data-tone="danger">Data terbaru gagal dimuat. <Button variant="secondary" onClick={reload}>Coba lagi</Button></p>}
    {message && <p role="status" className="rt-notice" data-tone="success">{message}</p>}
    <div className="work-stages" role="group" aria-label="Saring status">{filters.map(([key, label]) => <button key={label} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
      <span>{label}</span><strong>{scope.filter(row => !key || statusOf(row) === key).length}</strong></button>)}</div>
    <ListTools active={Number(classes !== 'AB')} sorting={sorting} search={<label className="rt-label">Cari<input type="search" className="rt-input" value={query} maxLength={160} placeholder="Nama penjamin atau mitra" onChange={event => setQuery(event.target.value)} /></label>}>
      <label className="rt-label">Kelas<select className="rt-input" value={classes} onChange={event => setClasses(event.target.value)}>
        <option value="AB">A dan B</option><option value="A">A</option><option value="B">B</option><option value="C">C</option><option value="">Semua kelas</option></select></label>
    </ListTools>
    {noting && <section ref={panel} className="rt-card space-y-3" aria-label={`Catat interaksi ${noting.name}`}>
      <h2 className="font-semibold">{noting.name}</h2>
      {error && <p role="alert" className="rt-notice" data-tone="danger">{error}</p>}
      <ActivityForm key={keyOf(noting)} busy={busy} onError={setError} onSave={input => void save(noting, input)} onCancel={() => setNoting(null)} />
    </section>}
    {shown.length === 0 ? <p className="rt-empty">Tidak ada akun yang cocok.</p>
      : <div className="rt-table-wrap rt-cards" tabIndex={0} role="region" aria-label="Akun saya"><table className="rt-table">
        <thead><tr><SortHead sorting={sorting} id="name">Penjamin atau mitra</SortHead><th scope="col">Status</th><SortHead sorting={sorting} id="revenue">{revenueLabel}</SortHead><SortHead sorting={sorting} id="last">Kontak terakhir</SortHead><SortHead sorting={sorting} id="next">Kontak berikutnya</SortHead>{!readOnly && <th scope="col">Interaksi</th>}</tr></thead>
        <tbody>{shown.map(row => {
          const [status, tone] = statuses[statusOf(row)];
          const [next, note] = nextContact(row);
          return <tr key={keyOf(row)} data-selected={noting && keyOf(noting) === keyOf(row) || undefined}>
            <th scope="row">{onOpen ? <button type="button" className="work-link" onClick={() => onOpen(row.kind, row.account)}><RowName>{row.name}</RowName></button> : <RowName>{row.name}</RowName>}
              <small>{row.kind === 'partner' ? 'Mitra' : row.type}</small><ClassBadge value={row.class} /></th>
            <td data-label="Status"><Badge size="md" dot tone={tone}>{status}</Badge></td>
            <td data-label={revenueLabel}>{currency.format(row.month_revenue)}<Trend row={row} /></td>
            <td data-label="Kontak terakhir">{row.last_contact ? showDate(row.last_contact) : 'Belum pernah'}{row.last_summary && <small>{row.last_kind}: {row.last_summary}</small>}</td>
            <td data-label="Kontak berikutnya">{next}{note && <small>{note}</small>}</td>
            {!readOnly && <td data-label="Interaksi"><Button type="button" variant="secondary" aria-label={`Catat interaksi ${row.name}`} disabled={busy} onClick={() => { setError(''); setMessage(''); setNoting(row); }}>Catat</Button></td>}
          </tr>;
        })}</tbody></table></div>}
  </div>;
}
