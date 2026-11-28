import maplibregl, { type Map as MapLibreMap, type Marker } from 'maplibre-gl';
import { reducedMotion } from './motion';

/** A fire (or report) that should visibly breathe on the map: burning now, or needing attention. */
export interface Pulse {
  id: string;
  longitude: number;
  latitude: number;
  color: string;
  /** Diameter of the marker it surrounds, in pixels. */
  size: number;
}

/**
 * Keeps one HTML marker per pulse. The rings are CSS animations of transform and opacity only, so the browser runs
 * them on the compositor: the WebGL map is not redrawn for them, and only the few live fires get one.
 * With reduced motion there are none.
 */
export function syncPulses(map: MapLibreMap, markers: Map<string, Marker>, pulses: Pulse[]) {
  const wanted = reducedMotion() ? [] : pulses;
  const ids = new Set(wanted.map((p) => p.id));

  for (const [id, marker] of markers) {
    if (!ids.has(id)) {
      marker.remove();
      markers.delete(id);
    }
  }

  for (const p of wanted) {
    const existing = markers.get(p.id);
    if (existing) {
      existing.setLngLat([p.longitude, p.latitude]);
      const el = existing.getElement();
      el.style.setProperty('--pulse-color', p.color);
      el.style.setProperty('--pulse-size', `${p.size}px`);
      continue;
    }
    const el = document.createElement('div');
    el.className = 'pulse';
    el.setAttribute('aria-hidden', 'true');
    el.style.setProperty('--pulse-color', p.color);
    el.style.setProperty('--pulse-size', `${p.size}px`);
    el.innerHTML = '<span></span><span></span>';
    markers.set(p.id, new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([p.longitude, p.latitude]).addTo(map));
  }
}

/** Seen within this many hours: shown as burning now. */
export const CURRENT_HOURS = 48;
/** Seen within this many hours: gets a pulse. */
export const LIVE_HOURS = 12;

export const hoursSince = (iso: string, now: number = Date.now()) => (now - Date.parse(iso)) / 3_600_000;
