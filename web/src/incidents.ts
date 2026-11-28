import type { Incident, IncidentStatus } from './api';
import { CURRENT_HOURS, hoursSince } from './pulses';
import { ratingStyle } from './ratings';

/**
 * On the board now: seen by satellites in the last 48 hours, or being handled by a dispatcher. The rest of the
 * week's fires are "earlier this week": shown faintly, for context.
 */
export const isCurrent = (i: { status: IncidentStatus; lastDetectedAt: string }, now: number = Date.now()) =>
  i.status === 'confirmed' || i.status === 'active' || i.status === 'contained' || hoursSince(i.lastDetectedAt, now) <= CURRENT_HOURS;

export type SortKey = 'id' | 'status' | 'rating' | 'pixels' | 'frp' | 'seen';

/** Direction a column starts in when first clicked: the most useful end first. */
export const DEFAULT_DESCENDING: Record<SortKey, boolean> = {
  id: false,
  status: true,
  rating: true,
  pixels: true,
  frp: true,
  seen: true, // most recently seen first
};

/** Urgency on the board: fires being fought first, then those waiting for a decision. */
const STATUS_RANK: Record<IncidentStatus, number> = { active: 4, confirmed: 3, contained: 2, detected: 1, closed: 0 };

const valueOf = (incident: Incident, key: SortKey): number => {
  switch (key) {
    case 'id':
      return incident.id;
    case 'status':
      return STATUS_RANK[incident.status];
    case 'rating':
      return ratingStyle(incident).rank;
    case 'pixels':
      return incident.detectionCount;
    case 'frp':
      return incident.maxFrpMegawatts ?? -1;
    case 'seen':
      return Date.parse(incident.lastDetectedAt);
  }
};

/**
 * Sorts by one column; ties fall back to danger, then size, then recency, then id,
 * so the order is stable and the most urgent rows rise within equal values.
 */
export function sortIncidents(incidents: Incident[], key: SortKey = 'rating', descending = DEFAULT_DESCENDING[key]): Incident[] {
  const sign = descending ? -1 : 1;
  return [...incidents].sort(
    (a, b) =>
      sign * (valueOf(a, key) - valueOf(b, key)) ||
      ratingStyle(b).rank - ratingStyle(a).rank ||
      b.detectionCount - a.detectionCount ||
      Date.parse(b.lastDetectedAt) - Date.parse(a.lastDetectedAt) ||
      a.id - b.id,
  );
}
