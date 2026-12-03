import { type CSSProperties, type ReactNode, useState } from 'react';
import type { Incident, IncidentStatus } from '../api';
import { ATTENTION_COLORS, attentionLevel, describeAttention, sortAttention } from '../attention';
import { relativeTime } from '../format';
import { isCurrent, sortIncidents } from '../incidents';
import { STATUS } from '../operations';
import { nearestPlace } from '../places';
import { ratingStyle } from '../ratings';
import { useNow } from '../usePolling';

const GROUP_ORDER: IncidentStatus[] = ['active', 'confirmed', 'contained', 'detected'];

interface Props {
  incidents: Incident[];
  onOpen: (id: number) => void;
  /** Shown above the list: the weekly summary's card. */
  top?: ReactNode;
}

/**
 * The board: first the fires that need attention (escalation rules), then the rest grouped by what is happening to
 * them, most dangerous first. Below, folded away, the fires seen earlier in the week. A fire appears once.
 */
export function FireList({ incidents, onOpen, top }: Props) {
  // Ticks so "No units sent for 34 min" counts up between refreshes.
  const now = useNow(30_000);
  const [showEarlier, setShowEarlier] = useState(false);

  const current = incidents.filter((i) => isCurrent(i, now));
  const earlier = incidents.filter((i) => !isCurrent(i, now)).sort((a, b) => Date.parse(b.lastDetectedAt) - Date.parse(a.lastDetectedAt));

  // Urgent before watch; Array.sort is stable, so the danger order from sortIncidents holds within each level.
  const flagged = sortIncidents(current.filter((i) => attentionLevel(i) != null)).sort(
    (a, b) => Number(attentionLevel(b) === 'urgent') - Number(attentionLevel(a) === 'urgent'),
  );
  const rest = current.filter((i) => attentionLevel(i) == null);
  let index = 0;
  const next = () => Math.min(index++, 14);

  return (
    <div className="fire-list">
      {top}
      {current.length === 0 && (
        <div className="empty quiet">
          <p className="empty-title">Quiet right now</p>
          <p className="hint">
            No fire seen in Greece in the last 48 hours. The satellites pass over several times a day; anything new appears
            here within minutes.
          </p>
        </div>
      )}

      {flagged.length > 0 && (
        <Group id="attention" title="Needs attention" color={ATTENTION_COLORS.urgent} count={flagged.length}>
          {flagged.map((i) => (
            <FireRow key={i.id} incident={i} now={now} onOpen={onOpen} order={next()} withReason />
          ))}
        </Group>
      )}
      {GROUP_ORDER.map((status) => {
        const fires = sortIncidents(rest.filter((i) => i.status === status));
        if (fires.length === 0) return null;
        return (
          <Group key={status} id={status} title={STATUS[status].group} color={STATUS[status].color} count={fires.length}>
            {fires.map((i) => (
              <FireRow key={i.id} incident={i} now={now} onOpen={onOpen} order={next()} />
            ))}
          </Group>
        );
      })}

      {earlier.length > 0 && (
        <section className="group group-earlier" aria-labelledby="group-earlier">
          <h2 id="group-earlier">
            <button type="button" className="fold" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
              <span className="fold-arrow" aria-hidden="true" />
              Earlier this week
              <span className="group-count">{earlier.length}</span>
            </button>
          </h2>
          {showEarlier && (
            <ul>
              {earlier.map((i, n) => (
                <FireRow key={i.id} incident={i} now={now} onOpen={onOpen} order={Math.min(n, 14)} faded />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function Group({ id, title, color, count, children }: { id: string; title: string; color: string; count: number; children: ReactNode }) {
  return (
    <section className={`group group-${id}`} aria-labelledby={`group-${id}`}>
      <h2 id={`group-${id}`}>
        <span className="group-mark" style={{ background: color }} aria-hidden="true" />
        {title}
        <span className="group-count">{count}</span>
      </h2>
      <ul>{children}</ul>
    </section>
  );
}

function FireRow({
  incident: i,
  now,
  onOpen,
  order,
  withReason = false,
  faded = false,
}: {
  incident: Incident;
  now: number;
  onOpen: (id: number) => void;
  order: number;
  withReason?: boolean;
  faded?: boolean;
}) {
  const place = nearestPlace(i.latitude, i.longitude);
  const danger = ratingStyle(i);
  const level = attentionLevel(i);
  const reasons = sortAttention(i.attention ?? []);
  const className = ['fire-row', withReason && level ? `flagged ${level}` : '', faded ? 'faded' : ''].filter(Boolean).join(' ');

  return (
    <li className="appear" style={{ '--i': order } as CSSProperties}>
      <button type="button" className={className} onClick={() => onOpen(i.id)}>
        <span className="fire-dot" style={{ background: faded ? undefined : danger.color }} aria-hidden="true" />
        <span className="fire-main">
          <span className="fire-title">{place.town}</span>
          {withReason && reasons.length > 0 ? (
            <span className="fire-reason">
              {describeAttention(reasons[0], now)}
              {reasons.length > 1 && <span className="fire-more"> · {reasons.length - 1} more</span>}
              <span className="fire-sub"> · {STATUS[i.status].label}</span>
            </span>
          ) : (
            <span className="fire-sub">
              {place.distanceKm < 3 ? 'In the area' : `${Math.round(place.distanceKm)} km ${place.direction}`} ·{' '}
              {i.detectionCount} {i.detectionCount === 1 ? 'pixel' : 'pixels'} · {relativeTime(i.lastDetectedAt, now)}
            </span>
          )}
        </span>
        {!faded && (
          <span className="fire-danger" title={`Fire danger: ${danger.label}`}>
            {danger.short}
          </span>
        )}
      </button>
    </li>
  );
}
