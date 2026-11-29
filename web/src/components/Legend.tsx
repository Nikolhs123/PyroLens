import type { CSSProperties } from 'react';
import type { Incident } from '../api';
import { ATTENTION_COLORS } from '../attention';
import { RATINGS, ratingStyle } from '../ratings';
import { REPORT_COLOR } from '../reports';
import { AIRSPACE_COLORS } from './AirspaceTab';
import { FloatingCard, KeyDots } from './FloatingCard';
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

/** Map key, and the one map setting: show raw satellite pixels. Drag it by its title, or fold it away. */
export function Legend({ selected, showAirspace, showAttention, showReports, showEmbers, showPixels, onTogglePixels, collapsible }: Props) {
  const colors = {
    '--forecast-color': selected ? ratingStyle(selected).color : BURNING_COLOR,
    '--burning-color': BURNING_COLOR,
  } as CSSProperties;

  // Phone and desktop remember their own position and state; the key makes React start afresh when the layout changes.
  const storageKey = collapsible ? 'pyrolens.legend.phone' : 'pyrolens.legend';
  return (
    <FloatingCard
      key={storageKey}
      storageKey={storageKey}
      title="Fire danger"
      defaultOpen={!collapsible}
      draggable={!collapsible}
      style={colors}
      chip={
        <>
          <KeyDots /> Map key
        </>
      }
    >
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
            <i className="legend-wind" /> Wind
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
    </FloatingCard>
  );
}
