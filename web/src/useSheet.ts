import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from 'react';

export type Snap = 'peek' | 'half' | 'full';
const ORDER: Snap[] = ['peek', 'half', 'full'];

/** Pixels the finger must travel before a press becomes a drag, so taps on buttons still work. */
const DRAG_THRESHOLD = 6;
/** A flick faster than this (px per ms) moves one snap point in its direction, however short. */
const FLICK_SPEED = 0.45;

/**
 * A bottom sheet for phones: the panel slides over a full-screen map and rests at three heights. Dragging moves the
 * element directly through its style (no React render per frame); letting go picks a snap point by position and
 * speed, and a CSS transition finishes the move.
 *
 * `peek` is measured from `topRef` (the always-visible part: header and tabs), so it adapts to the content.
 */
export function useSheet(enabled: boolean, reserveTop = 0, initial: Snap = 'peek') {
  const [snap, setSnap] = useState<Snap>(initial);
  const [viewport, setViewport] = useState(() => window.innerHeight);
  const [peek, setPeek] = useState(160);
  const sheetRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onResize = () => setViewport(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const top = topRef.current;
    if (!enabled || !top) return;
    const observer = new ResizeObserver(() => setPeek(Math.round(top.getBoundingClientRect().height) + 14));
    observer.observe(top);
    return () => observer.disconnect();
  }, [enabled]);

  // At its fullest the sheet stops just below the top bar.
  const full = Math.round(Math.min(viewport * 0.92, viewport - reserveTop));
  const heights: Record<Snap, number> = { peek: Math.min(peek, full), half: Math.max(peek, Math.round(viewport * 0.52)), full };
  const visible = enabled ? heights[snap] : 0;

  const drag = useRef<{ y: number; t: number; startVisible: number; moved: boolean; id: number } | null>(null);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      if (!enabled || e.button !== 0) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [data-no-drag]')) return;
      drag.current = { y: e.clientY, t: performance.now(), startVisible: visible, moved: false, id: e.pointerId };
    },
    [enabled, visible],
  );

  useEffect(() => {
    if (!enabled) return;
    const el = sheetRef.current;
    if (!el) return;

    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      const dy = e.clientY - d.y;
      if (!d.moved) {
        if (Math.abs(dy) < DRAG_THRESHOLD) return;
        d.moved = true;
        el.setPointerCapture?.(e.pointerId);
        el.classList.add('dragging');
      }
      const next = Math.max(heights.peek * 0.7, Math.min(full, d.startVisible - dy));
      el.style.transform = `translate3d(0, ${full - next}px, 0)`;
    };

    const up = (e: PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d || e.pointerId !== d.id || !d.moved) return;
      el.classList.remove('dragging');
      el.style.transform = '';
      const dy = e.clientY - d.y;
      const speed = dy / Math.max(1, performance.now() - d.t);
      const now = d.startVisible - dy;
      const index = ORDER.indexOf(snapFor(d.startVisible));
      let target: Snap;
      if (speed < -FLICK_SPEED) target = ORDER[Math.min(ORDER.length - 1, index + 1)];
      else if (speed > FLICK_SPEED) target = ORDER[Math.max(0, index - 1)];
      else target = ORDER.reduce((best, s) => (Math.abs(heights[s] - now) < Math.abs(heights[best] - now) ? s : best), 'peek' as Snap);
      setSnap(target);
    };

    const snapFor = (h: number): Snap => ORDER.reduce((best, s) => (Math.abs(heights[s] - h) < Math.abs(heights[best] - h) ? s : best), 'peek' as Snap);

    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [enabled, full, heights.peek, heights.half]);

  /** Tapping the grip steps between peek and half (or back down from full). */
  const toggle = useCallback(() => setSnap((s) => (s === 'peek' ? 'half' : 'peek')), []);

  const style: CSSProperties | undefined = enabled
    ? ({
        height: full,
        transform: `translate3d(0, ${full - visible}px, 0)`,
        '--sheet-hidden': `${full - visible}px`,
      } as CSSProperties)
    : undefined;

  return { snap, setSnap, toggle, visible, sheetRef, topRef, onPointerDown, style };
}
