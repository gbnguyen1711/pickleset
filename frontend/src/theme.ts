/**
 * Theme management module for PickleSet.
 * Maintains the central `data-theme` registry, syncs the chosen theme to `localStorage`,
 * updates DOM attributes/classes (including Tailwind's `dark` class and mobile `theme-color`),
 * and exposes the `useTheme` React hook.
 */
import { useEffect, useState } from 'react';

export interface ThemePreview {
  bg: string;
  card: string;
  accent: string;
}

/**
 * Central Theme Registry (Single Source of Truth).
 * To add a new theme in the future:
 * 1. Add its CSS variable block `[data-theme="<id>"] { ... }` in `src/index.css`.
 * 2. Append one entry to `THEMES` below.
 * Settings UI, boot script, and header toggle adapt automatically.
 */
export const THEMES = [
  {
    id: 'light',
    name: 'Sáng',
    description: 'Trắng–Xanh rõ nét ban ngày',
    isDark: false,
    settingsOnly: false,
    preview: { bg: '#F6F8F6', card: '#FFFFFF', accent: '#15803D' },
  },
  {
    id: 'dark',
    name: 'Tối',
    description: 'Đen nhám & Xanh bạc hà',
    isDark: true,
    settingsOnly: false,
    preview: { bg: '#121214', card: '#1A1A1E', accent: '#3ECF8E' },
  },
  {
    id: 'coral',
    name: 'San Hô',
    description: 'Xám chì & Cam san hô dịu ấm',
    isDark: true,
    settingsOnly: true,
    preview: { bg: '#18191C', card: '#212328', accent: '#EB7A67' },
  },
  {
    id: 'ocean',
    name: 'Biển Đêm',
    description: 'Xanh đại dương & Xanh băng dịu mắt',
    isDark: true,
    settingsOnly: true,
    preview: { bg: '#0F141A', card: '#161D26', accent: '#38A3D1' },
  },
  {
    id: 'sand-coral-light',
    name: 'Cát Ấm',
    description: 'Cát ấm & Cam đất dịu mắt ban ngày',
    isDark: false,
    settingsOnly: true,
    preview: { bg: '#F8F5F1', card: '#FFFFFF', accent: '#D45D48' },
  },
] as const;

export type ThemePreference = (typeof THEMES)[number]['id'];

const THEME_KEY = 'pickleset_theme';
// O(1) lookup map derived from THEMES so validation and metadata reads stay synchronized.
const THEME_MAP = new Map<string, (typeof THEMES)[number]>(THEMES.map((t) => [t.id, t]));

export function isValidTheme(value: string | null): value is ThemePreference {
  return value !== null && THEME_MAP.has(value);
}

export function getThemeMeta(pref: ThemePreference) {
  return THEME_MAP.get(pref) ?? THEMES[0];
}

export function isDarkTheme(pref?: ThemePreference): boolean {
  if (!pref) return false;
  return getThemeMeta(pref).isDark;
}

/**
 * Applies a theme to `<html>`: sets/removes `data-theme` (light uses default `:root` tokens),
 * toggles the `dark` class for Tailwind dark variants, and updates the browser's `theme-color` meta tag.
 */
export function applyTheme(pref: ThemePreference) {
  const root = document.documentElement;
  const meta = getThemeMeta(pref);

  if (pref === 'light') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', pref);
  }
  root.classList.toggle('dark', meta.isDark);

  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', meta.isDark ? meta.preview.bg : meta.preview.accent);
  }
}

/**
 * React hook for reading, persisting, and switching the active theme.
 * Restores any valid saved theme from `localStorage` on initial render (defaulting to `'light'`).
 */
export function useTheme() {
  const [themePref, setThemePref] = useState<ThemePreference>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return isValidTheme(saved) ? saved : 'light';
  });

  useEffect(() => {
    localStorage.setItem(THEME_KEY, themePref);
    applyTheme(themePref);
  }, [themePref]);

  // Quick header toggle stays simple: Sáng <-> Tối (settingsOnly themes are chosen in Settings)
  function toggleTheme() {
    setThemePref((prev) => (isDarkTheme(prev) ? 'light' : 'dark'));
  }

  return { themePref, setThemePref, toggleTheme };
}
