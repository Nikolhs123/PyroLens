import type { Point } from 'geojson';
import maplibregl, { type MapGeoJSONFeature, type Map as MapLibreMap, type MapMouseEvent } from 'maplibre-gl';

/**
 * How far outside a marker a click still picks it, in CSS pixels. A fingertip covers 40 pixels or more and hides the
 * marker under it, so on touch screens the reach is generous and the nearest marker wins; a mouse pointer is precise.
 */
export const REACH = { touch: 22, mouse: 5 } as const;

/** A marker on screen: its centre and drawn radius, in pixels. */
export interface Candidate<T> {
  item: T;
  x: number;
  y: number;
  radius: number;
}

/**
 * The candidate whose edge is nearest (x, y), if one is within `reach` of it. When the point is inside several
 * markers, the one whose centre is closest wins.
 */
export function nearest<T>(candidates: Candidate<T>[], x: number, y: number, reach: number): T | null {
  let best: T | null = null;
  let bestGap = Infinity;
  let bestDistance = Infinity;
  for (const c of candidates) {
    const distance = Math.hypot(c.x - x, c.y - y);
    const gap = Math.max(0, distance - c.radius);
    if (gap > reach) continue;
    if (gap < bestGap || (gap === bestGap && distance < bestDistance)) {
      best = c.item;
      bestGap = gap;
      bestDistance = distance;
    }
  }
  return best;
}

const coordinates = (feature: MapGeoJSONFeature) => (feature.geometry as Point).coordinates as [number, number];

/** The marker on these layers nearest a point on the map, within `reach`. Layers not on the map are skipped. */
export function markerAt(map: MapLibreMap, at: { x: number; y: number }, layers: string[], reach: number): MapGeoJSONFeature | null {
  const present = layers.filter((id) => map.getLayer(id));
  if (present.length === 0) return null;
  const hits = map.queryRenderedFeatures(
    [
      [at.x - reach, at.y - reach],
      [at.x + reach, at.y + reach],
    ],
    { layers: present },
  );
  const candidates = hits
    .filter((f) => f.geometry.type === 'Point')
    .map((f) => {
      const p = map.project(coordinates(f));
      return { item: f, x: p.x, y: p.y, radius: Number(f.properties?.radius ?? 6) };
    });
  return nearest(candidates, at.x, at.y, reach);
}

interface Wiring {
  /** Point layers whose markers can be picked; a feature's `radius` property is its drawn radius (default 6). */
  layers: string[];
  /** The short label shown while the mouse is over a marker; null for none. */
  label: (feature: MapGeoJSONFeature) => string | null;
  /** A click or tap: the marker it picked, or null when it landed on empty map. */
  pick: (feature: MapGeoJSONFeature | null) => void;
  /** While true (choosing the place of a report), markers are neither labelled nor picked. */
  paused?: () => boolean;
}

/**
 * Hover labels and click-to-pick for map markers, forgiving on touch screens: a tap picks the nearest marker within a
 * finger's reach instead of needing to land on a dot a few pixels wide. Hover runs at most once per frame, and only
 * where there is a mouse.
 */
export function wirePicking(map: MapLibreMap, { layers, label, pick, paused = () => false }: Wiring) {
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'pl-popup' });
  const canHover = window.matchMedia('(hover: hover)');
  const coarse = window.matchMedia('(pointer: coarse)');
  let shown: string | null = null;
  let frame = 0;
  let latest: { x: number; y: number } | null = null;

  const hide = () => {
    popup.remove();
    shown = null;
  };

  const hover = () => {
    frame = 0;
    if (!latest || paused()) return;
    const feature = markerAt(map, latest, layers, REACH.mouse);
    map.getCanvas().style.cursor = feature ? 'pointer' : '';
    const text = feature ? label(feature) : null;
    if (!feature || !text) return hide();
    const key = `${feature.layer.id}:${feature.properties?.id}:${text}`;
    if (key === shown) return;
    shown = key;
    popup.setLngLat(coordinates(feature)).setText(text).addTo(map);
  };

  map.on('mousemove', (e) => {
    if (!canHover.matches) return;
    latest = e.point;
    if (!frame) frame = requestAnimationFrame(hover);
  });
  map.on('mouseout', () => {
    latest = null;
    hide();
  });

  map.on('click', (e: MapMouseEvent) => {
    if (paused()) return;
    // Phones: always a finger. Laptops with a touch screen: whatever made this click, where the browser says.
    const type = (e.originalEvent as Partial<PointerEvent>).pointerType;
    const touch = coarse.matches || type === 'touch' || type === 'pen';
    pick(markerAt(map, e.point, layers, touch ? REACH.touch : REACH.mouse));
  });

  return { hideLabel: hide };
}
