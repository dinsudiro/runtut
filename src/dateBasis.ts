// Dasar tanggal kunjungan. Bawaannya tanggal keluar, sama seperti di database.
export type DateBasis = 'keluar' | 'masuk';
export const dateBases: { key: DateBasis; label: string }[] = [{ key: 'keluar', label: 'Tanggal keluar' }, { key: 'masuk', label: 'Tanggal masuk' }];
