import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--canvas)',
        surface: 'var(--surface)',
        subtle: 'var(--subtle)',
        line: 'var(--line)',
        control: 'var(--control)',
        ink: 'var(--ink)',
        muted: 'var(--muted)',
        link: 'var(--link)',
        primary: { DEFAULT: 'var(--primary)', soft: 'var(--primary-soft)' },
        success: { DEFAULT: 'var(--success)', soft: 'var(--success-soft)' },
        warning: { DEFAULT: 'var(--warning)', soft: 'var(--warning-soft)' },
        danger: { DEFAULT: 'var(--danger)', soft: 'var(--danger-soft)' },
      },
      borderRadius: { card: '12px' },
    },
  },
  plugins: [],
} satisfies Config;
