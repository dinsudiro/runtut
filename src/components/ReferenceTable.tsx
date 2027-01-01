import type { ReactNode } from 'react';
import RowName from './RowName';

export type ReferenceTableRow = {
  id: string;
  name: string;
  values: ReactNode[];
  action: ReactNode;
};

export default function ReferenceTable({ columns, rows }: {
  columns: string[];
  rows: ReferenceTableRow[];
}) {
  return <div className="rt-table-wrap rt-cards rt-cards-compact" tabIndex={0} role="region" aria-label="Daftar referensi">
    <table className="rt-table">
      <thead><tr><th scope="col">Nama</th>
        {columns.map(label => <th scope="col" key={label}>{label}</th>)}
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
