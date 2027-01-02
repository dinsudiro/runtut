// Angka merah untuk hal yang perlu ditindaklanjuti. Tidak tampil kalau nol.
export default function ActionBadge({ count }: { count: number | undefined }) {
  if (!count) return null;
  return <span className="runtut-action-badge"><span aria-hidden="true">{count > 99 ? '99+' : count}</span>
    <span className="sr-only">, {count} perlu ditindaklanjuti</span></span>;
}
