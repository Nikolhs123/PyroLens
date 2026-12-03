import type { Geometry, Polygon } from 'geojson';

/** Mirrors the API DTOs in src/PyroLens.Api (Endpoints.cs, OperationsEndpoints.cs). */
export type DangerRating = 'lowModerate' | 'high' | 'veryHigh' | 'severe' | 'extreme' | 'catastrophic';
export type IncidentStatus = 'detected' | 'confirmed' | 'active' | 'contained' | 'closed';
export type ResourceKind = 'engine' | 'crew' | 'helicopter' | 'aircraft' | 'drone';
export type ResourceStatus = 'available' | 'reserved' | 'assigned' | 'outOfService';
export type AirspaceLevel = 'low' | 'high';
export type EventType =
  | 'created'
  | 'statusChanged'
  | 'resourceReserved'
  | 'resourceAssigned'
  | 'resourceReleased'
  | 'airspaceReserved'
  | 'airspaceCancelled';

export interface ForecastSummary {
  weatherFrom: string;
  dangerRating: DangerRating;
  peakFfdi: number;
  headDistanceMeters: number;
  spreadBearingDegrees: number;
}

export interface Incident {
  id: number;
  status: IncidentStatus;
  latitude: number;
  longitude: number;
  firstDetectedAt: string;
  lastDetectedAt: string;
  detectionCount: number;
  maxFrpMegawatts: number | null;
  footprint: Geometry | null;
  forecast: ForecastSummary | null;
  /** Allowed next statuses, from the server's lifecycle rules. */
  nextStatuses: IncidentStatus[];
  acceptsResources: boolean;
  /** Why it needs attention right now; empty when it does not (missing on older servers). */
  attention?: Attention[];
}

export interface Detection {
  id: number;
  source: string;
  instrument: 'modis' | 'viirs';
  latitude: number;
  longitude: number;
  acquiredAt: string;
  confidence: string;
  frpMegawatts: number | null;
  likelyIndustrial: boolean;
  areaCode: string | null;
  incidentId: number | null;
}

export interface Weather {
  meanTemperatureC: number;
  meanRelativeHumidityPercent: number;
  meanWindSpeedKmh: number;
  meanWindFromDegrees: number;
  maxWindGustKmh: number | null;
}

export interface Horizon {
  horizonHours: number;
  weather: Weather;
  peakFfdi: number;
  dangerRating: DangerRating;
  peakRateOfSpreadMetersPerHour: number;
  headDistanceMeters: number;
  lengthToBreadth: number;
  spreadBearingDegrees: number;
  spreadArea: Polygon;
}

export interface Forecast {
  incidentId: number;
  issuedAt: string;
  weatherFrom: string;
  droughtFactor: number;
  fuelLoadTonnesPerHectare: number;
  model: string;
  disclaimer: string;
  attribution: string;
  horizons: Horizon[];
}

export type AttentionRule = 'noUnits' | 'spreading' | 'burningAgain' | 'danger' | 'reported';
export type AttentionLevel = 'watch' | 'urgent';

/** One reason a fire needs a dispatcher's attention (escalation rules). Only the fields its rule uses are set. */
export interface Attention {
  rule: AttentionRule;
  level: AttentionLevel;
  /** noUnits: since when no unit has been on it. burningAgain: when it was marked contained. */
  since: string | null;
  pixels: number | null;
  withinHours: number | null;
  from: DangerRating | null;
  to: DangerRating | null;
  /** reported: how many reports from the public. */
  reports?: number | null;
}

/** Who starts a background job: the worker container, the GitHub schedule, or the website itself on a visit. */
export type JobStarter = 'worker' | 'schedule' | 'website';

export interface JobStatus {
  /** When it last finished without failing: how fresh the data is. */
  lastSucceededAt: string | null;
  lastStartedAt: string;
  lastStartedBy: JobStarter | string;
  running: boolean;
}

export interface Status {
  lastDetectionIngestedAt: string | null;
  lastForecastIssuedAt: string | null;
  activeIncidents: number;
  /** Fire data job; null until it has run once (or on an older server). */
  ingestion: JobStatus | null;
  /** Weather and forecast job. */
  forecast: JobStatus | null;
}

export interface Resource {
  id: number;
  callsign: string;
  kind: ResourceKind;
  baseName: string;
  latitude: number;
  longitude: number;
  status: ResourceStatus;
  incidentId: number | null;
  reservedUntil: string | null;
}

export interface Suggestion {
  resource: Resource;
  distanceMeters: number;
  etaMinutes: number;
}

export interface TimelineEvent {
  id: number;
  occurredAt: string;
  type: EventType;
  actor: string;
  fromStatus: IncidentStatus | null;
  toStatus: IncidentStatus | null;
  note: string | null;
  details: Record<string, unknown>;
}

export interface AirspaceReservation {
  id: number;
  incidentId: number;
  level: AirspaceLevel;
  radiusMeters: number;
  startsAt: string;
  endsAt: string;
  reservedBy: string;
  area: Polygon;
}

// ---------- Reports from the public ----------

export type ReportKind = 'smoke' | 'flames' | 'other';
export type ReportStatus = 'new' | 'seen' | 'dismissed';

export interface Report {
  id: number;
  latitude: number;
  longitude: number;
  kind: ReportKind;
  /** Only sent to people who are signed in. */
  note: string | null;
  submittedAt: string;
  status: ReportStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  /** The open fire nearest to the report, if one is within 3 km. */
  nearestIncidentId: number | null;
  nearestIncidentMeters: number | null;
}

/** A fire as the public map shows it: no units, airspace or forecasts. */
export interface PublicFire {
  id: number;
  status: IncidentStatus;
  latitude: number;
  longitude: number;
  dangerRating: DangerRating | null;
  lastSeenAt: string;
}

export interface ReportReceipt {
  id: number | null;
  message: string;
}

// ---------- Accounts ----------

/** `user` is a dispatcher: acts on fires, units, airspace and reports. `admin` also manages the accounts. */
export type Role = 'user' | 'admin';

/** Who is signed in in this browser. */
export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
}

/** An account as admins see it. */
export interface Account {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  createdAt: string;
  lastLoginAt: string | null;
  disabled: boolean;
}

/** GET a JSON resource; null when the API answers 404 (e.g. no forecast yet). The session cookie goes along. */
async function getJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as T;
}

export const api = {
  status: (signal?: AbortSignal) => getJson<Status>('/api/status', signal),
  incidents: (signal?: AbortSignal, hours = 48) => getJson<Incident[]>(`/api/incidents?hours=${hours}`, signal).then((r) => r ?? []),
  detections: (signal?: AbortSignal) => getJson<Detection[]>('/api/detections?hours=24', signal).then((r) => r ?? []),
  forecast: (id: number, signal?: AbortSignal) => getJson<Forecast>(`/api/incidents/${id}/forecast`, signal),
  timeline: (id: number, signal?: AbortSignal) => getJson<TimelineEvent[]>(`/api/incidents/${id}/events`, signal).then((r) => r ?? []),
  resources: (signal?: AbortSignal) => getJson<Resource[]>('/api/resources', signal).then((r) => r ?? []),
  suggestions: (id: number, signal?: AbortSignal) =>
    getJson<Suggestion[]>(`/api/incidents/${id}/resources/suggestions?limit=6`, signal).then((r) => r ?? []),
  airspace: (signal?: AbortSignal) => getJson<AirspaceReservation[]>('/api/airspace', signal).then((r) => r ?? []),
  /** Reports of the last 24 h, not dismissed. Notes are included only for people who are signed in. */
  reports: (signal?: AbortSignal) => getJson<Report[]>('/api/reports?hours=24', signal).then((r) => r ?? []),
  publicFires: (signal?: AbortSignal) => getJson<PublicFire[]>('/api/public/fires', signal).then((r) => r ?? []),
};

// ---------- Actions (signed in) ----------

export type ActionResult<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

/** Called when the server says the session is gone (it ended, the password changed or the account was switched off). */
let onSessionLost: (() => void) | null = null;
const LOGIN_URL = '/api/auth/login';
export const whenSessionLost = (handler: (() => void) | null) => {
  onSessionLost = handler;
};

/** Sends an action; the session cookie goes along. Turns problem responses into a readable message. */
async function send<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<ActionResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let response: Response;
  try {
    response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    return { ok: false, status: 0, message: 'The server cannot be reached. Try again in a moment.' };
  }

  if (response.ok) {
    const text = await response.text();
    return { ok: true, value: (text ? JSON.parse(text) : undefined) as T };
  }

  if (response.status === 401 && url !== LOGIN_URL) onSessionLost?.();

  let message = `The server answered ${response.status}.`;
  try {
    const problem = (await response.json()) as { title?: string; detail?: string };
    message = problem.detail ?? problem.title ?? message;
  } catch {
    // Not a problem document; keep the status.
  }
  if (response.status === 429) message = 'Too many tries in a short time. Wait a few minutes.';
  if (response.status === 401 && url !== LOGIN_URL) message = 'Your session has ended. Sign in again.';
  return { ok: false, status: response.status, message };
}

export const actions = {
  changeStatus: (id: number, from: IncidentStatus, to: IncidentStatus, note?: string) =>
    send<{ id: number; status: IncidentStatus }>('POST', `/api/incidents/${id}/status`, { from, to, note }),
  reserve: (resourceId: number, incidentId: number) => send<Resource>('POST', `/api/resources/${resourceId}/reserve`, { incidentId }),
  assign: (resourceId: number, incidentId: number) => send<Resource>('POST', `/api/resources/${resourceId}/assign`, { incidentId }),
  release: (resourceId: number, incidentId: number) => send<Resource>('POST', `/api/resources/${resourceId}/release`, { incidentId }),
  reserveAirspace: (incidentId: number, level: AirspaceLevel, radiusMeters: number, durationMinutes: number) =>
    send<AirspaceReservation>('POST', `/api/incidents/${incidentId}/airspace`, { level, radiusMeters, durationMinutes }),
  cancelAirspace: (reservationId: number) => send<AirspaceReservation>('DELETE', `/api/airspace/${reservationId}`),
  reviewReport: (reportId: number, status: 'seen' | 'dismissed') => send<Report>('POST', `/api/reports/${reportId}/review`, { status }),
};

/** Anyone can send a report; `website` is the hidden field that only bots fill in. Signed-in dispatchers skip the spam limit. */
export const submitReport = (report: { latitude: number; longitude: number; kind: ReportKind; note?: string; website?: string }) =>
  send<ReportReceipt>('POST', '/api/public/reports', report);

// ---------- Signing in, and the accounts admins manage ----------

export const auth = {
  /** Who is signed in; null when nobody is. Throws when the server cannot be reached. */
  me: async (signal?: AbortSignal) => (await getJson<{ user: SessionUser | null }>('/api/auth/me', signal))?.user ?? null,
  login: (username: string, password: string) => send<{ user: SessionUser }>('POST', LOGIN_URL, { username, password }),
  logout: () => send<void>('POST', '/api/auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) =>
    send<SessionUser>('POST', '/api/auth/password', { currentPassword, newPassword }),
};

export interface AccountChanges {
  displayName?: string;
  role?: Role;
  disabled?: boolean;
  newPassword?: string;
}

export const people = {
  list: () => send<Account[]>('GET', '/api/users'),
  add: (account: { username: string; displayName: string; role: Role; password: string }) => send<Account>('POST', '/api/users', account),
  change: (id: number, changes: AccountChanges) => send<Account>('PATCH', `/api/users/${id}`, changes),
};

// ---------- Weekly summaries ----------

/** `weekly`: a Monday–Sunday week, written once it is over. `onDemand`: the 7 days up to when an admin asked. */
export type SummaryKind = 'weekly' | 'onDemand';

/** One of the period's biggest fires, as the model was told about it. Times are Athens time, already formatted. */
export interface TopFire {
  id: number;
  place: string;
  status: IncidentStatus;
  firstSeen: string;
  lastSeen: string;
  pixelsInPeriod: number;
  maxFrpMw: number | null;
  peakDanger: string | null;
  unitsSent: number;
  reportsNearby: number;
  flagsNow: string[];
}

/** The numbers a summary was written from. The server counts them; the model only puts them into words. */
export interface SummaryFacts {
  period: string;
  from: string;
  to: string;
  writtenAt: string;
  fires: {
    seen: number;
    new: number;
    newPeriodBefore: number;
    pixels: number;
    industrialPixels: number;
    confirmed: number;
    contained: number;
    closed: number;
    falseAlarms: number;
    onBoardNow: number;
  };
  danger: { highest: string | null; firesVeryHighOrWorse: number };
  response: { unitsSent: number; unitsSentByKind: Partial<Record<ResourceKind, number>>; firesWithUnits: number; airspaceReservations: number };
  reports: { received: number; smoke: number; flames: number; other: number; dismissed: number; stillNew: number };
  topFires: TopFire[];
}

/** What the model wrote, checked by the server against the facts. */
export interface SummaryText {
  headline: string;
  overview: string;
  fires: { fireId: number; summary: string }[];
  response: string;
  watch: string[];
  dataNote: string | null;
}

export interface SummaryListItem {
  id: number;
  kind: SummaryKind;
  period: string;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
  headline: string;
}

export interface WeeklySummary extends SummaryListItem {
  createdBy: string;
  /** The model that wrote it, or "none" for a quiet week written without one. */
  model: string;
  facts: SummaryFacts;
  summary: SummaryText;
  inputTokens: number | null;
  outputTokens: number | null;
  attempts: number;
}

export interface SummaryList {
  /** Whether the server can write new ones (it has a key for the model). */
  enabled: boolean;
  items: SummaryListItem[];
}

export const summaries = {
  list: (signal?: AbortSignal) => getJson<SummaryList>('/api/summaries', signal).then((r) => r ?? { enabled: false, items: [] }),
  get: (id: number, signal?: AbortSignal) => getJson<WeeklySummary>(`/api/summaries/${id}`, signal),
  /** Admins: a summary of the last 7 days, now. Takes as long as the model needs. */
  write: () => send<WeeklySummary>('POST', '/api/summaries'),
};
