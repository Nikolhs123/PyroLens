import maplibregl, { type Map as MapLibreMap, type MapMouseEvent, type Marker } from 'maplibre-gl';
import { type MutableRefObject, useEffect, useRef } from 'react';
import { REPORT_COLOR } from './reports';

export interface Spot {
  latitude: number;
  longitude: number;
}

/**
 * Choosing a place on a map for a report: while `picking`, a tap sets the spot, a draggable pin shows it (drag to
 * correct), and the map flies to it the first time. Shared by the public map and the dispatcher map.
 * Returns a ref that is true while picking, so the map can ignore clicks on its own markers meanwhile.
 */
export function useSpotPicker(
  mapRef: MutableRefObject<MapLibreMap | null>,
  ready: boolean,
  picking: boolean,
  spot: Spot | null,
  onSpot: (spot: Spot) => void,
) {
  const pickingRef = useRef(picking);
  pickingRef.current = picking;
  const onSpotRef = useRef(onSpot);
  onSpotRef.current = onSpot;
  const marker = useRef<Marker | null>(null);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const onClick = (e: MapMouseEvent) => {
      if (pickingRef.current) onSpotRef.current({ latitude: e.lngLat.lat, longitude: e.lngLat.lng });
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [ready]);

  // Crosshair while choosing a place.
  useEffect(() => {
    const canvas = mapRef.current?.getCanvas();
    if (canvas) canvas.style.cursor = picking ? 'crosshair' : '';
  }, [picking, ready]);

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

  return pickingRef;
}
