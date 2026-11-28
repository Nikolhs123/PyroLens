import type { Status } from '../api';
import { type Freshness, describeFreshness } from '../freshness';
import { useCountUp } from '../motion';
import type { Theme } from '../theme';
import { useNow } from '../usePolling';
import { Icon } from './Icon';
import { OperatorControl } from './OperatorControl';

interface Props {
  status: Status | undefined;
  offline: boolean;
  /** On the board now, and seen earlier in the week. */
  fires: number;
  earlier: number;
  theme: Theme;
  onToggleTheme: () => void;
  operatorKey: string | null;
  onUnlock: (key: string) => void;
  onLock: () => void;
  onOperatorOpen?: () => void;
}

/** Brand, the situation in one line, and how fresh the data is, in words. */
export function SidebarHeader({ status, offline, fires, earlier, theme, onToggleTheme, operatorKey, onUnlock, onLock, onOperatorOpen }: Props) {
  const now = useNow(15_000);
  const shownFires = useCountUp(fires);
  const shownEarlier = useCountUp(earlier);

  return (
    <header className="sb-head">
      <div className="brand-row">
        <span className="logo" aria-hidden="true">
          <Icon name="flame" size={22} />
        </span>
        <h1>PyroLens</h1>
        <OperatorControl operatorKey={operatorKey} onUnlock={onUnlock} onLock={onLock} onOpen={onOperatorOpen} />
        <button
          type="button"
          className="icon-button theme-toggle"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          data-no-drag
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </div>

      <p className="lede">
        {offline ? (
          'The server is not answering. Retrying every minute.'
        ) : (
          <>
            <span className="big-number">{shownFires}</span> {fires === 1 ? 'fire' : 'fires'} on the board
            {earlier > 0 && <span className="lede-soft"> · {shownEarlier} earlier this week</span>}
          </>
        )}
      </p>
      {status && (
        <p className="fresh" aria-live="polite">
          <span className="live-dot" aria-hidden="true" />
          <FreshnessText f={describeFreshness('satellites', status.ingestion, status.lastDetectionIngestedAt, now)} />
          <span aria-hidden="true"> · </span>
          <FreshnessText f={describeFreshness('weather', status.forecast, status.lastForecastIssuedAt, now)} />
        </p>
      )}
    </header>
  );
}

function FreshnessText({ f }: { f: Freshness }) {
  return (
    <span className={f.busy ? 'busy' : f.late ? 'late' : undefined} title={f.detail}>
      {f.text}
    </span>
  );
}
