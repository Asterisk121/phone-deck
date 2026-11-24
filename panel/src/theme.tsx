import { useState } from 'react';

/** The look of the panel and the settings page. Kept on this device only; nothing is sent anywhere. */
export interface ThemeInfo { id: string; name: string; short: string; blurb: string; swatches: [string, string, string]; themeColor: string }

export const THEMES: ThemeInfo[] = [
  { id: 'graphite', short: 'Graphite', name: 'Graphite Desk Radio', blurb: 'Warm graphite with one orange live signal and a Day Dial.', swatches: ['#100f0e', '#35312c', '#ff7a1a'], themeColor: '#100f0e' },
  { id: 'glaze', short: 'Glazed', name: 'Glazed Tile', blurb: 'A deep glaze colour per tile, chosen by what it does.', swatches: ['#1f5a45', '#9a4224', '#e0a82e'], themeColor: '#0e1411' },
  { id: 'ink', short: 'Ink wash', name: 'Ink Wash', blurb: 'Sumi-e on rice paper: black ink in washes, one vermilion seal, mountains in the mist.', swatches: ['#ece5d6', '#1d1b18', '#b5301c'], themeColor: '#ece5d6' },
  { id: 'matrix', short: 'Dot matrix', name: 'Dot Matrix', blurb: 'Black glass and one red LED. Numbers, bars and effects are all made of dots, and a beam sweeps the grid.', swatches: ['#000000', '#232323', '#d71921'], themeColor: '#000000' },
  { id: 'midnight', short: 'Midnight', name: 'Midnight Deck', blurb: 'Near-black glass with a teal glow, one colour per metric, charts along the floor and a huge thin clock.', swatches: ['#06080b', '#2dd4bf', '#a78bfa'], themeColor: '#06080b' },
];

const KEY = 'phonebox.theme';
const DEFAULT = 'graphite';

export function loadTheme(): string {
  try {
    const v = localStorage.getItem(KEY);
    const id = v === 'dots' ? 'matrix' : v; // renamed; styles that no longer exist (surreal, manga, pop) fall back to the default below
    return THEMES.some((t) => t.id === id) ? id! : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** Sets the style on the page right now (and the browser's bar colour), without waiting for React. */
export function applyTheme(id: string): void {
  const t = THEMES.find((x) => x.id === id) ?? THEMES[0]!;
  document.documentElement.dataset.theme = t.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.themeColor);
}

export function useTheme(): [string, (id: string) => void] {
  const [id, setId] = useState(loadTheme);
  return [id, (next) => {
    setId(next);
    try { localStorage.setItem(KEY, next); } catch { /* private mode: the choice just lasts until reload */ }
    applyTheme(next);
  }];
}

export function StylePicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <div className="styles" role="group" aria-label="Style">
      {THEMES.map((t) => (
        <button key={t.id} type="button" className="style-card" aria-pressed={t.id === value} onClick={() => onChange(t.id)}>
          <span className="swatches" aria-hidden="true">{t.swatches.map((c) => <i key={c} style={{ background: c }} />)}</span>
          <b><span className="n-full">{t.name}</span><span className="n-short">{t.short}</span></b>
          <small>{t.blurb}</small>
        </button>
      ))}
    </div>
  );
}
