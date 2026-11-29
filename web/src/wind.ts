import maplibregl, { type Map as MapLibreMap, type Marker } from 'maplibre-gl';
import { compass } from './format';

export interface Wind {
  longitude: number;
  latitude: number;
  /** Where the wind comes from, in degrees (meteorological convention: 0 = from the north). */
  fromDegrees: number;
  speedKmh: number;
}

/** Streaks per field: enough to read as moving air, few enough to stay light. */
const STREAKS = 11;

/** Degrees to turn a left-to-right streak so it flows where the wind goes (screen y grows downwards). */
export const flowRotation = (fromDegrees: number) => (((fromDegrees + 180) % 360) - 90 + 360) % 360;

/** Seconds for a streak to cross the field: quicker in a strong wind, never frantic, never still. */
export const streakSeconds = (speedKmh: number) => Math.min(3.2, Math.max(0.9, 3.2 - speedKmh / 22));

/**
 * Animated wind over the selected fire: fine streaks drift across a circle in the direction the wind blows, with a
 * small label (arrow, speed, where it comes from). An HTML marker whose streaks move with CSS transforms, so the WebGL
 * map is not redrawn for it. Returns the marker kept in `holder` (or removes it when `wind` is null).
 */
export function syncWind(map: MapLibreMap, holder: { current: Marker | null }, wind: Wind | null) {
  if (!wind) {
    holder.current?.remove();
    holder.current = null;
    return;
  }

  const rotation = flowRotation(wind.fromDegrees);
  const seconds = streakSeconds(wind.speedKmh);
  const from = compass(wind.fromDegrees);

  let el = holder.current?.getElement();
  if (!el) {
    el = document.createElement('div');
    el.className = 'wind';
    el.setAttribute('aria-hidden', 'true');
    const streaks = Array.from({ length: STREAKS }, (_, i) => {
      // Spread across the field, with a little irregularity so it does not look like a grid.
      const y = Math.round(((i + 0.5) / STREAKS - 0.5) * 190 + ((i * 37) % 13) - 6);
      const length = 34 + ((i * 53) % 40);
      const delay = -((i * 0.61) % 1);
      return `<span class="streak" style="--y:${y}px;--len:${length}px;--delay:${delay}"></span>`;
    }).join('');
    el.innerHTML =
      `<div class="wind-field">${streaks}</div>` +
      `<div class="wind-label"><svg viewBox="0 0 24 24" width="14" height="14" class="wind-arrow-icon"><path d="M12 3v18M6 15l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><strong></strong><span></span></div>`;
    holder.current = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([wind.longitude, wind.latitude]).addTo(map);
  } else {
    holder.current!.setLngLat([wind.longitude, wind.latitude]);
  }

  el.style.setProperty('--wind-rotate', `${rotation}deg`);
  // The arrow icon points down (south), which is where a north wind goes: turning it by the "from" angle aims it
  // where any wind goes.
  el.style.setProperty('--arrow-rotate', `${wind.fromDegrees}deg`);
  el.style.setProperty('--wind-seconds', `${seconds}s`);
  el.querySelector('.wind-label strong')!.textContent = `${Math.round(wind.speedKmh)} km/h`;
  el.querySelector('.wind-label span')!.textContent = `from ${from}`;
}
