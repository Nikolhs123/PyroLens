import { useId } from 'react';

/**
 * The PyroLens mark: a lens reticle (a ring with four sighting ticks) around a two-tone flame. The ring takes the
 * text colour, so it reads in both themes; the flame keeps its ember gradient. The flame alone moves when `live`.
 */
export function LogoMark({ size = 30 }: { size?: number }) {
  const id = useId();
  const outer = `${id}-outer`;
  const core = `${id}-core`;
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id={outer} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9480f" />
          <stop offset="0.55" stopColor="#f76707" />
          <stop offset="1" stopColor="#ff922b" />
        </linearGradient>
        <linearGradient id={core} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd8a8" />
          <stop offset="1" stopColor="#fff4e6" />
        </linearGradient>
      </defs>
      <g className="logo-reticle" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="16" cy="16" r="11.5" />
        <path d="M16 1.8v2.6M16 27.6v2.6M1.8 16h2.6M27.6 16h2.6" />
      </g>
      <g className="logo-flame">
        <path
          fill={`url(#${outer})`}
          d="M16 7.8c1.4 3.2 5.2 5 5.2 9.5 0 3.1-2.3 5.6-5.2 5.6s-5.2-2.5-5.2-5.4c0-2.1 1-3.5 2.4-4.6.2 1.6.9 2.7 2.1 3.1-.5-3-.3-5.7.7-8.2z"
        />
        <path
          fill={`url(#${core})`}
          d="M16 22.9c-1.4 0-2.4-1-2.4-2.4 0-1.3.8-2.2 1.7-2.9.1.9.6 1.4 1.2 1.5.2-1 .2-1.9-.1-2.9 1.4.8 2 2.4 2 4.1 0 1.5-1 2.6-2.4 2.6z"
        />
      </g>
    </svg>
  );
}

/** "PyroLens" in the display face: Pyro in ember like the flame, Lens in ink like the ring. */
export function Wordmark() {
  return (
    <span className="brand-name">
      <span className="brand-pyro">Pyro</span>Lens
    </span>
  );
}
