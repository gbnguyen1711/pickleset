/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Be Vietnam Pro"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        main: 'var(--bg-main)',
        card: 'var(--bg-card)',
        elevated: 'var(--bg-elevated)',
        subtle: 'var(--border-subtle)',
        strong: 'var(--border-strong)',
        primary: 'var(--text-primary)',
        secondary: 'var(--text-secondary)',
        muted: 'var(--text-muted)',
        accent: {
          DEFAULT: 'var(--accent-primary)',
          hover: 'var(--accent-hover)',
          ink: 'var(--accent-text-on-btn)',
          soft: 'var(--accent-soft-bg)',
          border: 'var(--accent-soft-border)',
        },
        status: {
          available: 'var(--status-available)',
          'available-bg': 'var(--status-available-bg)',
          playing: 'var(--status-playing)',
          'playing-bg': 'var(--status-playing-bg)',
          queue: 'var(--status-queue)',
          'queue-bg': 'var(--status-queue-bg)',
          full: 'var(--status-full)',
          'full-bg': 'var(--status-full-bg)',
          danger: 'var(--status-danger)',
          'danger-bg': 'var(--status-danger-bg)',
        },
      },
    },
  },
  plugins: [],
};
