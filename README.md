# Runtut

Aplikasi analitik kunjungan SIMRS untuk tim sales dan marketing rumah sakit.

Acuan produk: PRD dan MVP versi 1.2.

Keputusan awal:

- TypeScript
- React, Tailwind CSS, shadcn/ui, Vite
- Kata sandi minimal 8 karakter
- Ekspor tidak masuk versi pertama

## Menjalankan lokal

Gunakan Node.js 20 atau versi yang lebih baru. Salin `.env.example` ke
`.env.local` dan isi URL proyek serta publishable key dari proyek pengujian.
Gunakan akun uji dari Supabase Auth untuk masuk.

```sh
npm ci
npm run dev
```

Jalankan `npm run build` untuk memeriksa tipe dan membuat build produksi.
Tanpa konfigurasi Supabase, layar awal menampilkan status konfigurasi.

Login email dan kata sandi, pemulihan sesi, serta keluar ditangani Supabase Auth.
Daftar kunjungan menunggu verifikasi kontrak RPC, otorisasi workspace, dan
audit akses di lingkungan pengujian.
