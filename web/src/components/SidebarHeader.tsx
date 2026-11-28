import type { ReactNode } from 'react';
import type { Status } from '../api';
import { useCountUp } from '../motion';
import { LiveStatus } from './TopBar';

interface Props {
  status: Status | undefined;
  offline: boolean;
  /** On the board now, and seen earlier in the week. */
  fires: number;
  earlier: number;
  /** On phones the top bar has no room for these, so they live here. */
  showStatus: boolean;
  extra?: ReactNode;
}

/** The top of the panel: the situation in one line (numbers glide to new values), and on phones how fresh it is. */
export function PanelSummary({ status, offline, fires, earlier, showStatus, extra }: Props) {
  const shownFires = useCountUp(fires);
  const shownEarlier = useCountUp(earlier);

  return (
    <header className="sb-head">
      <div className="lede-row">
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
        {extra}
      </div>
      {showStatus && <LiveStatus status={status} />}
    </header>
  );
}
