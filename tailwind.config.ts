import type { Config } from 'tailwindcss';

// Warna dipakai sebagai token. Nilai diambil dari bahasa warna di PRD 1.2:
// hijau tua untuk aksi dan nilai positif, abu-abu untuk latar, merah hanya untuk status gagal.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef8f3',
          100: '#d4eee2',
          600: '#1f7a55',
          700: '#17603f',
          900: '#0d3324',
        },
        danger: '#b42318',
      },
      borderRadius: {
        card: '14px',
      },
    },
  },
  plugins: [],
} satisfies Config;
