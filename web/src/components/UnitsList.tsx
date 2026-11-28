import type { CSSProperties } from 'react';
import type { Incident, Resource, ResourceStatus } from '../api';
import { countdown, KIND } from '../operations';
import { describePlace, nearestPlace } from '../places';
import { useNow } from '../usePolling';
import { KindIcon } from './Icon';

const GROUPS: { status: ResourceStatus; title: string }[] = [
  { status: 'assigned', title: 'On a fire' },
  { status: 'reserved', title: 'On hold' },
  { status: 'available', title: 'Ready' },
  { status: 'outOfService', title: 'Out of service' },
];

interface Props {
  resources: Resource[];
  incidents: Incident[];
  onOpenFire: (id: number) => void;
}

/** The whole fleet at a glance: who is out, who is held, who is ready, and where each one is based. */
export function UnitsList({ resources, incidents, onOpenFire }: Props) {
  const now = useNow(1000);
  if (resources.length === 0) return <p className="hint padded">Loading units…</p>;

  let index = 0;
  return (
    <div className="fire-list">
      {GROUPS.map(({ status, title }) => {
        const units = resources.filter((r) => r.status === status).sort((a, b) => a.callsign.localeCompare(b.callsign));
        if (units.length === 0) return null;
        return (
          <section key={status} className="group" aria-labelledby={`units-${status}`}>
            <h2 id={`units-${status}`}>
              <span className={`group-mark unit-${status}`} aria-hidden="true" />
              {title}
              <span className="group-count">{units.length}</span>
            </h2>
            <ul>
              {units.map((r) => {
                const fire = r.incidentId != null ? incidents.find((i) => i.id === r.incidentId) : undefined;
                return (
                  <li key={r.id} className="appear" style={{ '--i': Math.min(index++, 14) } as CSSProperties}>
                    <div className="unit-row">
                      <span className={`unit-icon unit-${status}`}>
                        <KindIcon kind={r.kind} />
                      </span>
                      <span className="fire-main">
                        <span className="fire-title">
                          <span className="callsign">{r.callsign}</span> {KIND[r.kind].label}
                        </span>
                        <span className="fire-sub">
                          Based at {r.baseName}
                          {status === 'reserved' && r.reservedUntil && <> · hold ends in {countdown(r.reservedUntil, now)}</>}
                        </span>
                      </span>
                      {r.incidentId != null && (
                        <button type="button" className="chip-link" onClick={() => onOpenFire(r.incidentId!)}>
                          {fire ? describePlace(nearestPlace(fire.latitude, fire.longitude)) : `Fire #${r.incidentId}`}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
