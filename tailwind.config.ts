import type { Config } from 'tailwindcss';

/**
 * Tailwind configuration for the AragonRouter console (C10 design tokens).
 *
 * Every colour resolves to a CSS custom property declared in
 * `src/app/globals.css`, so a single `.light` class on `<html>` flips the whole
 * console between the dark (default) and light palettes without duplicating
 * utility classes. `darkMode` stays class-based because the orchestrator drives
 * the theme with `class="dark"` on `<html>` plus an anti-flash inline script.
 */
const config: Config = {
  darkMode: ['class'],
  content: [
    './src/app/**/*.{ts,tsx}',
    './src/components/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        /** Page background (C10 `--bg`). */
        bg: 'var(--bg)',
        /** Card / panel background (C10 `--surface`). */
        surface: 'var(--surface)',
        /** Nested / hover background (C10 `--surface-2`). */
        'surface-2': 'var(--surface-2)',
        /** Default 1px hairline (C10 `--border`). */
        border: 'var(--border)',
        /** Emphasised hairline (C10 `--border-strong`). */
        'border-strong': 'var(--border-strong)',
        /** Primary foreground (C10 `--text`). */
        text: 'var(--text)',
        /** Secondary foreground (C10 `--text-muted`). */
        muted: 'var(--text-muted)',
        brand: {
          DEFAULT: 'var(--brand)',
          hover: 'var(--brand-hover)',
        },
        'on-brand': 'var(--on-brand)',
        danger: 'var(--danger)',
        warning: 'var(--warning)',
        info: 'var(--info)',
      },
      borderColor: {
        DEFAULT: 'var(--border)',
      },
      divideColor: {
        DEFAULT: 'var(--border)',
      },
      ringColor: {
        DEFAULT: 'var(--brand)',
      },
      caretColor: {
        DEFAULT: 'var(--brand)',
      },
      fontFamily: {
        // C10: system font stack only - no next/font, no web fonts.
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          '"Helvetica Neue"',
          'Arial',
          '"Noto Sans"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          'sans-serif',
          '"Apple Color Emoji"',
          '"Segoe UI Emoji"',
        ],
        mono: [
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Consolas',
          '"Liberation Mono"',
          'monospace',
        ],
      },
      fontSize: {
        // C10: 11px uppercase section labels, 13-14px body copy.
        '2xs': ['11px', { lineHeight: '16px', letterSpacing: '0.08em' }],
        xs: ['12px', { lineHeight: '18px' }],
        sm: ['13px', { lineHeight: '20px' }],
        base: ['14px', { lineHeight: '22px' }],
        lg: ['16px', { lineHeight: '24px' }],
        xl: ['20px', { lineHeight: '28px', letterSpacing: '-0.01em' }],
        '2xl': ['24px', { lineHeight: '32px', letterSpacing: '-0.02em' }],
      },
      borderRadius: {
        // C10: 6px controls, 8px cards.
        DEFAULT: '6px',
        sm: '4px',
        md: '6px',
        lg: '8px',
        card: '8px',
        xl: '10px',
      },
      spacing: {
        18: '4.5rem',
        22: '5.5rem',
      },
      maxWidth: {
        console: '1200px',
      },
      boxShadow: {
        card: '0 1px 0 0 rgba(255, 255, 255, 0.03) inset, 0 12px 32px -24px rgba(0, 0, 0, 0.9)',
        pop: '0 24px 64px -24px rgba(0, 0, 0, 0.75)',
        focus: '0 0 0 3px rgba(62, 207, 142, 0.24)',
      },
      backgroundImage: {
        'dot-grid': 'radial-gradient(circle at 1px 1px, var(--dot) 1px, transparent 0)',
      },
      backgroundSize: {
        'dot-grid': '22px 22px',
      },
      transitionTimingFunction: {
        console: 'cubic-bezier(0.22, 1, 0.36, 1)',
        // Landing reveals and chart growth: fast start, soft landing.
        reveal: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
      keyframes: {
        // Landing only. Keyframes live here and never in globals.css, so the console's
        // stylesheet only pays for the ones a page actually uses.
        'rise-in': {
          from: { opacity: '0', transform: 'translateY(12px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        breathe: {
          '0%, 100%': { opacity: '0.55', transform: 'scale(0.96)' },
          '50%': { opacity: '1', transform: 'scale(1.04)' },
        },
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'translateY(6px) scale(0.98)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        'slide-in-right': {
          from: { opacity: '0', transform: 'translateX(16px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        'stroke-dash': {
          from: { strokeDashoffset: '1' },
          to: { strokeDashoffset: '0' },
        },
        shimmer: {
          '0%': { opacity: '0.35' },
          '50%': { opacity: '0.75' },
          '100%': { opacity: '0.35' },
        },
        // Armour charge: a one-shot jade sweep across the hero figure. The displacement
        // lives inside an `aria-hidden` overlay, so it moves a layer and never a layout box.
        'seam-sweep': {
          '0%': { opacity: '0', transform: 'translateY(-18%)' },
          '35%': { opacity: '0.55' },
          '100%': { opacity: '0', transform: 'translateY(18%)' },
        },
        // Staged ignition of the three captions under the triptych.
        ignite: {
          '0%': { opacity: '0.25' },
          '60%': { opacity: '1' },
          '100%': { opacity: '1' },
        },
        // Two specular passes over the armour plate seams, then it stops for good.
        'plate-glint': {
          '0%, 100%': { opacity: '0' },
          '50%': { opacity: '0.35' },
        },
        // The hero's ambient light: two layers whose periods are coprime (10s and 18s), so the
        // combined envelope only repeats every 90s and reads as breathing rather than pulsing.
        // Each ends on the same opacity its paint rule declares, which is what turns the
        // reduced-motion terminal state into a soft light instead of a washed-out headline.
        'aura-breathe': {
          '0%, 100%': { opacity: '0.35', transform: 'scale(0.92)' },
          '50%': { opacity: '0.75', transform: 'scale(1.06)' },
        },
        'aura-drift': {
          '0%, 100%': { opacity: '0.30', transform: 'translateX(-3%)' },
          '50%': { opacity: '0.55', transform: 'translateX(3%)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 160ms ease-out both',
        'scale-in': 'scale-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'slide-in-right': 'slide-in-right 220ms cubic-bezier(0.22, 1, 0.36, 1) both',
        shimmer: 'shimmer 1.4s ease-in-out infinite',
        'rise-in': 'rise-in 520ms cubic-bezier(0.16, 1, 0.3, 1) both',
        breathe: 'breathe 6000ms ease-in-out infinite',
        'seam-sweep': 'seam-sweep 1800ms cubic-bezier(0.16, 1, 0.3, 1) 240ms 1 both',
        ignite: 'ignite 620ms cubic-bezier(0.16, 1, 0.3, 1) both',
        'plate-glint': 'plate-glint 5200ms ease-in-out 2000ms 2 both',
        // `both` is required, not stylistic. The reduced-motion rule collapses the duration to
        // 0.001ms and the iteration count to 1, so the animation runs to its end and stops;
        // with `fill-mode: none` the layer would fall back to whatever its paint rule declares.
        'aura-breathe': 'aura-breathe 10000ms ease-in-out infinite both',
        'aura-drift': 'aura-drift 18000ms ease-in-out infinite both',
      },
    },
  },
  plugins: [],
};

export default config;
