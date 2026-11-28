import { type CSSProperties, useState } from 'react';
import type { Incident } from '../api';
import { ATTENTION_COLORS } from '../attention';
import { RATINGS, ratingStyle } from '../ratings';
import { REPORT_COLOR } from '../reports';
import { AIRSPACE_COLORS } from './AirspaceTab';
import { BURNING_COLOR, SELECTED_COLOR } from './MapView';

interface Props {
  selected: Incident | null;
  showAirspace: boolean;
  showAttention: boolean;
  showReports: boolean;
  showEmbers: boolean;
  showPixels: boolean;
  onTogglePixels: (on: boolean) => void;
  /** Phones: start folded into a small "Map key" button. */
  collapsible: boolean;
}

/** Map key, and the one map setting: show raw satellite pixels. */
export function Legend({ selected, showAirspace, showAttention, showReports, showEmbers, showPixels, onTogglePixels, collapsible }: Props) {
  const [open, setOpen] = useState(!collapsible);
  const colors = {
    '--forecast-color': selected ? ratingStyle(selected).color : BURNING_COLOR,
    '--burning-color': BURNING_COLOR,
  } as CSSProperties;

  if (collapsible && !open) {
    return (
      <button type="button" className="legend-chip" onClick={() => setOpen(true)} aria-expanded={false}>
        <span className="legend-chip-dots" aria-hidden="true">
          {Object.values(RATINGS).slice(0, 4).map((r) => (
            <i key={r.code} style={{ background: r.color }} />
          ))}
        </span>
        Map key
      </button>
    );
  }

  return (
    <div className="legend pop" style={colors} aria-label="Map key">
      <div className="legend-head">
        <p className="legend-title">Fire danger</p>
        {collapsible && (
          <button type="button" className="legend-close" onClick={() => setOpen(false)} aria-label="Fold the map key">
            ×
          </button>
        )}
      </div>
      <ul className="legend-row">
        {Object.values(RATINGS).map((r) => (
          <li key={r.code}>
            <i className="legend-dot" style={{ background: r.color }} />
            {r.short}
          </li>
        ))}
      </ul>
      {(showEmbers || showReports || showAttention) && (
        <ul className="legend-row">
          {showAttention && (
            <li>
              <i className="legend-ring" style={{ borderColor: ATTENTION_COLORS.urgent }} /> Needs attention
            </li>
          )}
          {showReports && (
            <li>
              <i className="legend-dot" style={{ background: REPORT_COLOR }} /> Report from the public
            </li>
          )}
          {showEmbers && (
            <li>
              <i className="legend-ember" /> Earlier this week
            </li>
          )}
        </ul>
      )}
      {selected && (
        <ul className="legend-row">
          <li>
            <i className="swatch swatch-now" /> Burning now
          </li>
          <li>
            <i className="swatch swatch-1h" /> 1 h
          </li>
          <li>
            <i className="swatch swatch-3h" /> 3 h
          </li>
          <li>
            <i className="legend-dot" style={{ background: SELECTED_COLOR }} /> Unit
          </li>
        </ul>
      )}
      {showAirspace && (
        <ul className="legend-row">
          <li>
            <i className="legend-ring" style={{ borderColor: AIRSPACE_COLORS.low }} /> Drone airspace
          </li>
          <li>
            <i className="legend-ring" style={{ borderColor: AIRSPACE_COLORS.high }} /> Aircraft airspace
          </li>
        </ul>
      )}
      <label className="legend-toggle" title="Shortcut: P">
        <input type="checkbox" checked={showPixels} onChange={(e) => onTogglePixels(e.target.checked)} />
        Satellite pixels, last 24 h
      </label>
    </div>
  );
}
