import type { ReactNode } from 'react';
import { SortHead, type Sorting } from './ListTools';
import RowName from './RowName';

export type ReferenceTableRow = {
  id: string;
  name: string;
  values: ReactNode[];
  action: ReactNode;
};

export default function ReferenceTable({ columns, rows, sorting }: {
  columns: string[];
  rows: ReferenceTableRow[];
  // Id kolomnya 'name', lalu nomor kolom mulai dari 0.
  sorting?: Sorting;
}) {
  return <div className="rt-table-wrap rt-cards rt-cards-compact" tabIndex={0} role="region" aria-label="Daftar referensi">
    <table className="rt-table">
      <thead><tr>{sorting ? <SortHead sorting={sorting} id="name">Nama</SortHead> : <th scope="col">Nama</th>}
        {columns.map((label, index) => sorting ? <SortHead key={label} sorting={sorting} id={String(index)}>{label}</SortHead> : <th scope="col" key={label}>{label}</th>)}
        <th scope="col">Tindakan</th>
      </tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <th scope="row"><RowName>{row.name}</RowName></th>
        {row.values.map((value, index) => <td key={columns[index]} data-label={columns[index]}>{value}</td>)}
        <td data-action="">{row.action}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
