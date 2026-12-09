import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        brand: {
          50: '#f2f5fb',
          100: '#e2e8f4',
          200: '#c5d1e8',
          300: '#9fb1d6',
          400: '#7089bd',
          500: '#4d68a3',
          600: '#3a5288',
          700: '#2f436f',
          800: '#28385b',
          900: '#222f4b',
          950: '#151d30',
        },
        canvas: '#f5f6fa',
      },
      fontSize: { '2xs': ['0.6875rem', { lineHeight: '1rem' }] },
      borderRadius: { md: '8px', lg: '10px', xl: '14px', '2xl': '18px' },
      boxShadow: {
        soft: '0 1px 2px rgba(16, 24, 40, 0.04), 0 1px 3px rgba(16, 24, 40, 0.06)',
        card: '0 1px 2px rgba(16, 24, 40, 0.04), 0 1px 1px rgba(16, 24, 40, 0.02)',
        lift: '0 8px 24px -6px rgba(16, 24, 40, 0.12), 0 2px 6px -2px rgba(16, 24, 40, 0.06)',
        glow: '0 1px 2px rgba(16, 24, 40, 0.08)',
        pop: '0 16px 48px -12px rgba(16, 24, 40, 0.25), 0 4px 12px -4px rgba(16, 24, 40, 0.08)',
        focus: '0 0 0 4px rgba(77, 104, 163, 0.14)',
        'btn-primary': 'inset 0 1px 0 rgba(255,255,255,0.14), 0 1px 2px rgba(21,29,48,0.24), 0 0 0 1px rgba(34,47,75,0.9)',
      },
      transitionTimingFunction: { smooth: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'rise-in': { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        'zoom-in': { from: { opacity: '0', transform: 'translate(-50%, -48%) scale(0.97)' }, to: { opacity: '1', transform: 'translate(-50%, -50%) scale(1)' } },
        'pop-in': { from: { opacity: '0', transform: 'scale(0.96) translateY(-4px)' }, to: { opacity: '1', transform: 'scale(1) translateY(0)' } },
        'slide-in-right': { from: { transform: 'translateX(100%)' }, to: { transform: 'translateX(0)' } },
        'accordion-down': { from: { opacity: '0', transform: 'translateY(-4px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        shimmer: { from: { backgroundPosition: '200% 0' }, to: { backgroundPosition: '-200% 0' } },
        bell: { '0%, 100%': { transform: 'rotate(0)' }, '20%': { transform: 'rotate(14deg)' }, '40%': { transform: 'rotate(-10deg)' }, '60%': { transform: 'rotate(6deg)' }, '80%': { transform: 'rotate(-3deg)' } },
        'live-ping': { '0%': { transform: 'scale(1)', opacity: '0.7' }, '80%, 100%': { transform: 'scale(2.4)', opacity: '0' } },
      },
      animation: {
        'fade-in': 'fade-in 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        'rise-in': 'rise-in 320ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'zoom-in': 'zoom-in 220ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'pop-in': 'pop-in 160ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'slide-in-right': 'slide-in-right 300ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'accordion-down': 'accordion-down 200ms cubic-bezier(0.22, 1, 0.36, 1) both',
        bell: 'bell 0.7s ease-in-out 1',
        shimmer: 'shimmer 1.6s linear infinite',
        'live-ping': 'live-ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;
