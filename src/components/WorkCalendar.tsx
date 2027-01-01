import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { IconButton } from './affectui/icon-button-clean';
import { Button } from './affectui/button-clean';
import type { BadgeTone } from './affectui/badge-clean';

export type CalendarItem = { id: string; title: string; starts_on: string | null; ends_on?: string | null; tone: BadgeTone; detail: ReactNode };
const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayName = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const weekdays = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const iso = (date: Date) => date.toISOString().slice(0, 10);
export const todayJakarta = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());

// Tanggal disimpan tanpa jam, jadi semua hitungan memakai UTC agar tidak bergeser sehari.
export default function WorkCalendar({ items, onOpen, label }: { items: CalendarItem[]; onOpen: (id: string) => void; label: string }) {
  const today = todayJakarta();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const [year, index] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, index - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, index, 0)).getUTCDate();
  const days = Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, i) => iso(new Date(Date.UTC(year, index - 1, 1 - lead + i))));
  const on = (day: string) => items.filter(item => item.starts_on && item.starts_on <= day && (item.ends_on ?? item.starts_on) >= day);
  const undated = items.filter(item => !item.starts_on).length;
  const chosen = on(selected);
  function move(step: number) {
    const next = iso(new Date(Date.UTC(year, index - 1 + step, 1)));
    setMonth(next.slice(0, 7));
    setSelected(next.slice(0, 7) === today.slice(0, 7) ? today : next);
  }
  return <section className="work-calendar rt-card" aria-label={label}>
    <header className="work-calendar-head">
      <IconButton label="Bulan sebelumnya" icon={<ChevronLeft size={18} aria-hidden="true" />} onClick={() => move(-1)} />
      <h2 aria-live="polite">{monthName.format(first)}</h2>
      <IconButton label="Bulan berikutnya" icon={<ChevronRight size={18} aria-hidden="true" />} onClick={() => move(1)} />
      <Button type="button" variant="secondary" onClick={() => { setMonth(today.slice(0, 7)); setSelected(today); }}>Hari ini</Button>
    </header>
    <div className="work-calendar-grid">
      {weekdays.map(day => <div key={day} className="work-calendar-weekday" aria-hidden="true">{day}</div>)}
      {days.map(day => {
        const entries = on(day);
        return <button type="button" key={day} className="work-calendar-day" data-outside={day.slice(0, 7) !== month || undefined}
          aria-pressed={day === selected} aria-current={day === today ? 'date' : undefined}
          aria-label={`${dayName.format(new Date(day + 'T00:00:00Z'))}, ${entries.length} agenda`} onClick={() => setSelected(day)}>
          <span className="work-calendar-number">{Number(day.slice(8))}</span>
          {entries.slice(0, 3).map(item => <span key={item.id} className="work-calendar-chip" data-tone={item.tone}>{item.title}</span>)}
          {entries.length > 3 && <span className="work-calendar-more">+{entries.length - 3} lagi</span>}
        </button>;
      })}
    </div>
    <div className="work-calendar-list" aria-live="polite">
      <h3>{dayName.format(new Date(selected + 'T00:00:00Z'))}</h3>
      {chosen.length === 0 && <p className="text-sm text-muted">Tidak ada agenda di tanggal ini.</p>}
      <ul>{chosen.map(item => <li key={item.id}>
        <button type="button" className="work-link" onClick={() => onOpen(item.id)}>{item.title}</button>{item.detail}
      </li>)}</ul>
    </div>
    {undated > 0 && <p className="text-sm text-muted">{undated} data belum punya tanggal. Lihat di tampilan Tabel.</p>}
  </section>;
}

export function ViewSwitch({ view, onChange }: { view: 'table' | 'calendar'; onChange: (view: 'table' | 'calendar') => void }) {
  return <div className="work-switch" role="group" aria-label="Tampilan">
    {([['table', 'Tabel'], ['calendar', 'Kalender']] as const).map(([id, label]) =>
      <button type="button" key={id} aria-pressed={view === id} onClick={() => onChange(id)}>{label}</button>)}
  </div>;
}
