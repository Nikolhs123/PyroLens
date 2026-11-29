import maplibregl, { type Map as MapLibreMap, type Marker, type Popup } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { IncidentStatus, PublicFire } from '../api';
import { relativeTime } from '../format';
import { isCurrent } from '../incidents';
import { type Insets, PAINT, source, useBaseMap } from '../mapBase';
import { wirePicking } from '../mapPick';
import { STATUS } from '../operations';
import { describePlace, nearestPlace } from '../places';
import { LIVE_HOURS, type Pulse, hoursSince, syncPulses } from '../pulses';
import { RATINGS } from '../ratings';
import { type Spot, useSpotPicker } from '../spotPicker';
import type { Theme } from '../theme';

export type { Spot };

/** Satellite detections nobody has confirmed yet: a ring, so they read as "maybe". */
export const DETECTION_COLOR = '#d2601f';
const EMBER_COLOR = '#a0674a';

interface Props {
  fires: PublicFire[];
  theme: Theme;
  insets: Insets;
  /** While true, a tap on the map chooses the place of a report. */
  picking: boolean;
  spot: Spot | null;
  onSpot: (spot: Spot) => void;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The public map: a glow where fires burned this week, confirmed fires as solid dots, satellite detections as rings,
 * a breathing ring on what is burning now, and the pin of a report being written.
 */
export function PublicMap({ fires, theme, insets, picking, spot, onSpot }: Props) {
  const pulses = useRef(new Map<string, Marker>());
  const firesRef = useRef(fires);
  firesRef.current = fires;
  const card = useRef<{ popup: Popup; id: number | null } | null>(null);

  const { container, mapRef, styleVersion, ready } = useBaseMap(theme, addLayers, (map) => wire(map), 'Fires: NASA FIRMS', insets);
  const pickingRef = useSpotPicker(mapRef, ready, picking, spot, onSpot);

  /** Hover shows a fire's one-line label; a click or tap opens its card, a tap on empty map closes it. */
  function wire(map: MapLibreMap) {
    const opened = { popup: new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 14, maxWidth: '270px', className: 'pl-popup pl-card' }), id: null as number | null };
    card.current = opened;
    const { hideLabel } = wirePicking(map, {
      layers: ['fires-official', 'fires-detected'],
      label: (f) => (Number(f.properties?.id) === opened.id ? null : String(f.properties?.label ?? '')),
      pick: (f) => {
        const fire = f && firesRef.current.find((x) => x.id === Number(f.properties?.id));
        if (!fire) {
          opened.popup.remove();
          opened.id = null;
          return;
        }
        hideLabel();
        opened.id = fire.id;
        opened.popup.setLngLat([fire.longitude, fire.latitude]).setDOMContent(fireCard(fire)).addTo(map);
        requestAnimationFrame(() => keepInView(map, opened.popup.getElement()));
      },
      paused: () => pickingRef.current,
    });
    opened.popup.on('close', () => (opened.id = null));
  }

  // Choosing the place of a report: put any open card away.
  useEffect(() => {
    if (picking) card.current?.popup.remove();
  }, [picking]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const now = Date.now();
    source(map, 'fires').setData({
      type: 'FeatureCollection',
      features: fires.map((f) => {
        const current = isCurrent({ status: f.status, lastDetectedAt: f.lastSeenAt }, now);
        const about = describeFire(f, now);
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [f.longitude, f.latitude] },
          properties: {
            id: f.id,
            radius: f.status !== 'detected' ? 8 : current ? 5 : 3,
            official: f.status !== 'detected',
            current,
            weight: current ? (f.status === 'detected' ? 0.55 : 1) : 0.18,
            color: current ? STATUS[f.status].color : EMBER_COLOR,
            label: `${about.title} · ${about.status.text.toLowerCase()}`,
          },
        };
      }),
    });

    const live: Pulse[] = fires
      .filter((f) => f.status === 'active' || (isCurrent({ status: f.status, lastDetectedAt: f.lastSeenAt }, now) && hoursSince(f.lastSeenAt, now) <= LIVE_HOURS))
      .map((f) => ({
        id: `p${f.id}`,
        longitude: f.longitude,
        latitude: f.latitude,
        color: f.status === 'detected' ? DETECTION_COLOR : STATUS[f.status].color,
        size: f.status === 'detected' ? 10 : 16,
      }));
    syncPulses(map, pulses.current, live);
  }, [styleVersion, fires]);

  return <div ref={container} className="map" role="region" aria-label="Map of fires in Greece" />;
}

/** How the public page names each status: what the people handling the fire are doing about it. */
export const PUBLIC_WORD: Partial<Record<IncidentStatus, string>> = {
  active: 'Being fought',
  confirmed: 'Confirmed',
  contained: 'Contained',
};

/** What a fire's card says: where, what it is, when it was last seen, and what a satellite-only spot means. */
export function describeFire(f: PublicFire, now: number = Date.now()) {
  const current = isCurrent({ status: f.status, lastDetectedAt: f.lastSeenAt }, now);
  const status = !current
    ? { text: 'Earlier this week', color: EMBER_COLOR }
    : f.status === 'detected'
      ? { text: 'Seen by satellite, not confirmed', color: DETECTION_COLOR }
      : { text: PUBLIC_WORD[f.status] ?? STATUS[f.status].label, color: STATUS[f.status].color };
  const danger = current && f.dangerRating ? ` · ${RATINGS[f.dangerRating].short.toLowerCase()} fire danger` : '';
  return {
    title: capitalise(describePlace(nearestPlace(f.latitude, f.longitude))),
    status,
    meta: `Last seen ${relativeTime(f.lastSeenAt, now)}${danger}`,
    note: current && f.status === 'detected' ? 'Often farm burning or industry. Dispatchers check each one.' : null,
  };
}

function fireCard(f: PublicFire): HTMLElement {
  const d = describeFire(f);
  const add = (parent: HTMLElement, tag: string, className: string, text = '') => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    parent.append(el);
    return el;
  };
  const root = document.createElement('div');
  root.className = 'fire-card';
  add(root, 'strong', 'fire-card-title', d.title);
  const status = add(root, 'span', 'fire-card-status');
  add(status, 'i', 'fire-card-dot').style.background = d.status.color;
  status.append(d.status.text);
  add(root, 'span', 'fire-card-meta', d.meta);
  if (d.note) add(root, 'span', 'fire-card-note', d.note);
  return root;
}

/** Pans just enough that an opened card is not under the top bar, the panel or the sheet. */
function keepInView(map: MapLibreMap, el: HTMLElement) {
  const box = el.getBoundingClientRect();
  const area = map.getContainer().getBoundingClientRect();
  const pad = map.getPadding();
  const margin = 10;
  const left = area.left + pad.left + margin;
  const right = area.right - pad.right - margin;
  const top = area.top + pad.top + margin;
  const bottom = area.bottom - pad.bottom - margin;
  const dx = box.left < left ? box.left - left : box.right > right ? box.right - right : 0;
  const dy = box.top < top ? box.top - top : box.bottom > bottom ? box.bottom - bottom : 0;
  if (dx || dy) map.panBy([dx, dy], { duration: 350 });
}

function addLayers(map: MapLibreMap, theme: Theme) {
  const paint = PAINT[theme];
  map.addSource('fires', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: 'embers',
    type: 'heatmap',
    source: 'fires',
    maxzoom: 11,
    paint: {
      'heatmap-weight': ['get', 'weight'],
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 5, 0.9, 10, 1.8],
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 5, 16, 8, 30, 10, 46],
      'heatmap-color': [
        'interpolate',
        ['linear'],
        ['heatmap-density'],
        0, 'rgba(255, 120, 20, 0)',
        0.15, 'rgba(255, 120, 20, 0.18)',
        0.4, 'rgba(255, 96, 24, 0.42)',
        0.7, 'rgba(255, 150, 50, 0.62)',
        1, 'rgba(255, 226, 160, 0.8)',
      ],
      'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 7, theme === 'dark' ? 0.95 : 0.8, 11, 0],
    },
  });
  map.addLayer({
    id: 'fires-detected',
    type: 'circle',
    source: 'fires',
    filter: ['==', ['get', 'official'], false],
    paint: {
      'circle-radius': ['case', ['get', 'current'], 5, 3],
      'circle-color': ['case', ['get', 'current'], DETECTION_COLOR, EMBER_COLOR],
      'circle-opacity': ['case', ['get', 'current'], 0.2, 0.5],
      'circle-stroke-color': ['case', ['get', 'current'], DETECTION_COLOR, EMBER_COLOR],
      'circle-stroke-width': ['case', ['get', 'current'], 1.5, 0.75],
      'circle-stroke-opacity': ['case', ['get', 'current'], 0.85, 0.5],
    },
  });
  map.addLayer({
    id: 'fires-official',
    type: 'circle',
    source: 'fires',
    filter: ['==', ['get', 'official'], true],
    paint: {
      'circle-radius': 8,
      'circle-color': ['get', 'color'],
      'circle-stroke-color': paint.outline,
      'circle-stroke-width': 2,
    },
  });
}
