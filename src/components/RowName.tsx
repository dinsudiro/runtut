// Nama baris di kolom pertama tabel. Nama panjang memakai huruf lebih kecil supaya muat dua baris.
export default function RowName({ children }: { children: string }) {
  return <span className="rt-name" data-long={children.length > 50 || undefined}>{children}</span>;
}
