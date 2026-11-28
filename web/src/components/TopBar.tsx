import type { ReactNode } from 'react';
import type { Status } from '../api';
import { describeFreshness } from '../freshness';
import type { Theme } from '../theme';
import { useNow } from '../usePolling';
import { Icon } from './Icon';

interface Props {
  /** Where the logo leads: the page itself. */
  home: string;
  /** A fire burned in the last hours: the flame flickers. */
  live: boolean;
  /** A job is fetching new data right now: a thin line runs along the bottom of the bar. */
  busy: boolean;
  /** The tabs, in the middle. */
  center?: ReactNode;
  /** Status, buttons, links on the right. */
  right?: ReactNode;
  theme: Theme;
  onToggleTheme: () => void;
}

/** The bar across the top: logo, tabs, and what is going on right now. */
export function TopBar({ home, live, busy, center, right, theme, onToggleTheme }: Props) {
  return (
    <header className={busy ? 'topbar busy' : 'topbar'}>
      <a className={live ? 'brand live' : 'brand'} href={home} aria-label="PyroLens, start page">
        <span className="logo" aria-hidden="true">
          <Icon name="flame" size={24} />
        </span>
        <span className="brand-name">PyroLens</span>
      </a>
      <div className="topbar-center">{center}</div>
      <div className="topbar-right">
        {right}
        <button
          type="button"
          className="icon-button theme-toggle"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </div>
      <span className="topbar-progress" aria-hidden="true" />
    </header>
  );
}

/** "Satellites 2 min ago · weather 20 min ago", with a live dot; in words when something is running or late. */
export function LiveStatus({ status }: { status: Status | undefined }) {
  const now = useNow(15_000);
  if (!status) return null;
  const sat = describeFreshness('satellites', status.ingestion, status.lastDetectionIngestedAt, now);
  const wx = describeFreshness('weather', status.forecast, status.lastForecastIssuedAt, now);
  const late = sat.late || wx.late;
  return (
    <p className={late ? 'live-status late' : 'live-status'} aria-live="polite" title={`${sat.detail} ${wx.detail}`}>
      <span className={sat.busy || wx.busy ? 'live-dot busy' : late ? 'live-dot late' : 'live-dot'} aria-hidden="true" />
      <span className={sat.busy ? 'busy' : sat.late ? 'late' : undefined}>{sat.text}</span>
      <span aria-hidden="true">·</span>
      <span className={wx.busy ? 'busy' : wx.late ? 'late' : undefined}>{wx.text}</span>
    </p>
  );
}

/** True while either job is running: drives the progress line in the bar. */
export const isBusy = (status: Status | undefined) => Boolean(status?.ingestion?.running || status?.forecast?.running);
