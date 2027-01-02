import { ArrowDownNarrowWide, ArrowUpNarrowWide, ListFilter } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Button } from './affectui/button-clean';

type SortValue = string | number | null | undefined;
// desc menentukan arah awal kolom, misalnya pendapatan dimulai dari yang terbesar.
export type SortColumn<T> = { id: string; label: string; value: (row: T) => SortValue; desc?: boolean };
type SortState = { id: string; desc: boolean };
export type Sorting = {
  state: SortState | null; columns: { id: string; label: string }[]; initial: string;
  choose: (id: string) => void; toggle: (id: string) => void; flip: () => void;
};

// Tanpa pilihan, daftar memakai urutan awalnya. Nilai kosong selalu paling bawah, ke arah mana pun diurutkan.
export function useSort<T>(columns: SortColumn<T>[], initial: string): Sorting & { sort: (rows: T[]) => T[] } {
  const [state, setState] = useState<SortState | null>(null);
  const choose = (id: string) => setState(id ? { id, desc: Boolean(columns.find(item => item.id === id)?.desc) } : null);
  const flip = () => setState(current => current && { ...current, desc: !current.desc });
  const column = columns.find(item => item.id === state?.id);
  return {
    state: column ? state : null, columns, initial, choose, flip, toggle: id => id === state?.id ? flip() : choose(id),
    sort: rows => !column || !state ? rows : [...rows].sort((a, b) => {
      const x = column.value(a), y = column.value(b);
      const emptyX = x == null || x === '', emptyY = y == null || y === '';
      if (emptyX || emptyY) return Number(emptyX) - Number(emptyY);
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'id', { numeric: true });
      return state.desc ? -order : order;
    }),
  };
}

// Judul kolom yang bisa diklik untuk mengurutkan.
export function SortHead({ sorting, id, className, children }: { sorting: Sorting; id: string; className?: string; children: ReactNode }) {
  const active = sorting.state?.id === id ? sorting.state : null;
  return <th scope="col" className={className} aria-sort={active ? active.desc ? 'descending' : 'ascending' : undefined}>
    <button type="button" className="rt-sort-head" onClick={() => sorting.toggle(id)}>{children}<span aria-hidden="true">{active ? active.desc ? '↓' : '↑' : '↕'}</span></button></th>;
}

// Cari selalu terlihat. Di HP, filter dan urutkan dibuka dengan satu tombol.
export default function ListTools({ search, active = 0, sorting, children }: { search?: ReactNode; active?: number; sorting?: Sorting; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const used = active + Number(Boolean(sorting?.state));
  const name = children ? sorting ? 'Filter dan urutkan' : 'Filter' : 'Urutkan';
  return <div className="list-tools" data-open={open || undefined}>
    {search && <div className="list-tools-search">{search}</div>}
    <Button type="button" variant="secondary" className="list-tools-toggle" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
      <span className="list-tools-label"><ListFilter size={16} aria-hidden="true" />{name}{used > 0 && ` · ${used}`}</span></Button>
    <div id={panel} className="list-tools-panel">
      {children}
      {sorting && <div className="list-tools-sort"><label className="rt-label">Urutkan<select className="rt-input" value={sorting.state?.id ?? ''} onChange={event => sorting.choose(event.target.value)}>
        <option value="">{sorting.initial}</option>{sorting.columns.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        {sorting.state && <Button type="button" variant="secondary" aria-label={`Arah urutan: ${sorting.state.desc ? 'menurun' : 'menaik'}. Balik urutan`} onClick={sorting.flip}>
          {sorting.state.desc ? <ArrowDownNarrowWide size={16} aria-hidden="true" /> : <ArrowUpNarrowWide size={16} aria-hidden="true" />}</Button>}</div>}
    </div>
  </div>;
}
