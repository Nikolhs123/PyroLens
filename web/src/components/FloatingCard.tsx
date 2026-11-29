import { type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RATINGS } from '../ratings';

/** Small coloured dots that stand for the danger scale on a folded "Map key" button. */
export const KeyDots = () => (
  <span className="legend-chip-dots" aria-hidden="true">
    {Object.values(RATINGS)
      .slice(0, 4)
      .map((r) => (
        <i key={r.code} style={{ background: r.color }} />
      ))}
  </span>
);

interface Props {
  /** Where its position and open state are remembered (per browser). */
  storageKey: string;
  title: string;
  /** Shown when folded: a small button that opens it again. */
  chip: ReactNode;
  defaultOpen: boolean;
  /** Off on phones: a drag there fights with panning the map, and the sheet below changes height. */
  draggable?: boolean;
  style?: CSSProperties;
  children: ReactNode;
}

interface Saved {
  open: boolean;
  x: number;
  y: number;
}

const MARGIN = 8;

function load(key: string): Partial<Saved> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Saved>;
  } catch {
    return {};
  }
}

/**
 * A card over the map that can be dragged by its handle (mouse or finger) and folded into a small button. It stays
 * inside the map and below the top bar; position and open state are remembered. Double-click the handle to put it back.
 * While dragging, only `transform` changes, written straight to the element.
 */
export function FloatingCard({ storageKey, title, chip, defaultOpen, draggable = true, style, children }: Props) {
  const saved = useRef(load(storageKey));
  const [open, setOpen] = useState(saved.current.open ?? defaultOpen);
  const [offset, setOffset] = useState(draggable ? { x: saved.current.x ?? 0, y: saved.current.y ?? 0 } : { x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ open, ...offset }));
    } catch {
      // Not remembered; it still works.
    }
  }, [storageKey, open, offset]);

  /** Keeps a wanted offset inside the map and below the top bar, given where the card sits without any offset. */
  const clamp = (x: number, y: number, base: { left: number; top: number }) => {
    const el = ref.current;
    const area = el?.closest('.map-wrap')?.getBoundingClientRect();
    if (!el || !area) return { x, y };
    const { width, height } = el.getBoundingClientRect();
    const barBottom = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? area.top;
    const left = Math.min(Math.max(base.left + x, area.left + MARGIN), area.right - width - MARGIN);
    const top = Math.min(Math.max(base.top + y, Math.max(area.top, barBottom) + MARGIN), area.bottom - height - MARGIN);
    return { x: Math.round(left - base.left), y: Math.round(top - base.top) };
  };

  // A remembered position may be off-screen on a smaller window: pull it back in, now and on resize.
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const base = { left: rect.left - offset.x, top: rect.top - offset.y };
      const next = clamp(offset.x, offset.y, base);
      if (next.x !== offset.x || next.y !== offset.y) setOffset(next);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open, offset.x, offset.y]);

  const grab = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const el = ref.current;
    if (!el) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const base = { left: rect.left - offset.x, top: rect.top - offset.y };
    const start = { x: e.clientX, y: e.clientY };
    let latest = offset;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    el.classList.add('dragging');

    const move = (ev: PointerEvent) => {
      latest = clamp(offset.x + ev.clientX - start.x, offset.y + ev.clientY - start.y, base);
      el.style.transform = `translate3d(${latest.x}px, ${latest.y}px, 0)`;
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      el.classList.remove('dragging');
      setOffset(latest);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  const position = { ...style, transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` } as CSSProperties;

  if (!open) {
    return (
      <div ref={ref} className="floating-chip" style={position}>
        <button type="button" className="legend-chip" onClick={() => setOpen(true)} aria-expanded={false}>
          {chip}
        </button>
      </div>
    );
  }

  return (
    <div ref={ref} className="legend floating pop" style={position} aria-label={title}>
      <div className="legend-head">
        {draggable ? (
          <span
            className="drag-handle"
            onPointerDown={grab}
            onDoubleClick={() => setOffset({ x: 0, y: 0 })}
            title="Drag to move · double-click to put it back"
            aria-hidden="true"
          >
            <span className="grip-dots" />
            <span className="legend-title">{title}</span>
          </span>
        ) : (
          <span className="legend-title">{title}</span>
        )}
        <button type="button" className="legend-close" onClick={() => setOpen(false)} aria-label={`Hide the ${title.toLowerCase()}`} title="Hide">
          ×
        </button>
      </div>
      {children}
    </div>
  );
}
