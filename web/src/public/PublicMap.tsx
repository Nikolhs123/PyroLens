import type { Point } from 'geojson';
import maplibregl, { type Map as MapLibreMap, type Marker } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { PublicFire } from '../api';
import { isCurrent } from '../incidents';
import { type Insets, PAINT, source, useBaseMap } from '../mapBase';
import { STATUS } from '../operations';
import { describePlace, nearestPlace } from '../places';
import { LIVE_HOURS, type Pulse, hoursSince, syncPulses } from '../pulses';
import { REPORT_COLOR } from '../reports';
import type { Theme } from '../theme';

export interface Spot {
  latitude: number;
  longitude: number;
}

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
  const pickingRef = useRef(picking);
  pickingRef.current = picking;
  const onSpotRef = useRef(onSpot);
  onSpotRef.current = onSpot;
  const marker = useRef<Marker | null>(null);
  const pulses = useRef(new Map<string, Marker>());

  const { container, mapRef, styleVersion, ready } = useBaseMap(theme, addLayers, (map) => wire(map), 'Fires: NASA FIRMS', insets);

  function wire(map: MapLibreMap) {
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'pl-popup' });
    for (const layer of ['fires-official', 'fires-detected']) {
      map.on('mouseenter', layer, (e) => {
        const feature = e.features?.[0];
        if (!feature || pickingRef.current) return;
        const [lng, lat] = (feature.geometry as Point).coordinates;
        popup.setLngLat([lng, lat]).setText(String(feature.properties?.label ?? '')).addTo(map);
      });
      map.on('mouseleave', layer, () => popup.remove());
    }
    map.on('click', (e) => {
      if (pickingRef.current) onSpotRef.current({ latitude: e.lngLat.lat, longitude: e.lngLat.lng });
    });
  }

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const now = Date.now();
    source(map, 'fires').setData({
      type: 'FeatureCollection',
      features: fires.map((f) => {
        const current = isCurrent({ status: f.status, lastDetectedAt: f.lastSeenAt }, now);
        const place = capitalise(describePlace(nearestPlace(f.latitude, f.longitude)));
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [f.longitude, f.latitude] },
          properties: {
            official: f.status !== 'detected',
            current,
            weight: current ? (f.status === 'detected' ? 0.55 : 1) : 0.18,
            color: current ? STATUS[f.status].color : EMBER_COLOR,
            label: !current
              ? `${place} · earlier this week`
              : f.status === 'detected'
                ? `${place} · seen by satellite, not confirmed`
                : `${place} · ${STATUS[f.status].label}`,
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

  // Crosshair while choosing a place.
  useEffect(() => {
    const canvas = mapRef.current?.getCanvas();
    if (canvas) canvas.style.cursor = picking ? 'crosshair' : '';
  }, [picking, ready]);

  // The report's pin: draggable, so a rough tap can be corrected.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!spot) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      marker.current = new maplibregl.Marker({ color: REPORT_COLOR, draggable: true }).setLngLat([spot.longitude, spot.latitude]).addTo(map);
      marker.current.getElement().classList.add('drop-in');
      marker.current.on('dragend', () => {
        const { lat, lng } = marker.current!.getLngLat();
        onSpotRef.current({ latitude: lat, longitude: lng });
      });
      map.flyTo({ center: [spot.longitude, spot.latitude], zoom: Math.max(map.getZoom(), 11), duration: 900 });
    } else {
      marker.current.setLngLat([spot.longitude, spot.latitude]);
    }
  }, [spot, ready]);

  return <div ref={container} className="map" role="region" aria-label="Map of fires in Greece" />;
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
