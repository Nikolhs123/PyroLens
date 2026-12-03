import { useCallback, useEffect, useRef, useState } from 'react';

export interface Toast {
  id: string;
  title: string;
  body: string;
  tone: 'fire' | 'report' | 'info';
  onOpen?: () => void;
}

const LIFETIME_MS = 8000;
const MAX = 3;

/** Short notes about what just arrived. Each disappears by itself; at most three at a time. */
export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<string, number>());

  const dismiss = useCallback((id: string) => {
    setToasts((list) => list.filter((t) => t.id !== id));
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);

  const push = useCallback(
    (toast: Toast) => {
      setToasts((list) => [toast, ...list.filter((t) => t.id !== toast.id)].slice(0, MAX));
      window.clearTimeout(timers.current.get(toast.id));
      timers.current.set(toast.id, window.setTimeout(() => dismiss(toast.id), LIFETIME_MS));
    },
    [dismiss],
  );

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  return { toasts, push, dismiss };
}

/**
 * Remembers which ids it has seen and reports the new ones. The first list only fills the memory: opening the page
 * should not announce everything already on the board.
 */
export function useArrivals<T>(list: T[] | undefined, idOf: (item: T) => string, onArrive: (items: T[]) => void) {
  const seen = useRef<Set<string> | null>(null);
  const onArriveRef = useRef(onArrive);
  onArriveRef.current = onArrive;

  useEffect(() => {
    if (!list) return;
    if (seen.current === null) {
      seen.current = new Set(list.map(idOf));
      return;
    }
    const fresh = list.filter((item) => !seen.current!.has(idOf(item)));
    fresh.forEach((item) => seen.current!.add(idOf(item)));
    if (fresh.length > 0) onArriveRef.current(fresh);
    // idOf is a stable mapping by contract.
  }, [list]);
}

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  return (
    <div className="toasts" aria-live="polite" aria-relevant="additions">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`} role="status">
          <span className="toast-mark" aria-hidden="true" />
          <button
            type="button"
            className="toast-body"
            onClick={() => {
              t.onOpen?.();
              onDismiss(t.id);
            }}
          >
            <span className="toast-title">{t.title}</span>
            <span className="toast-text">{t.body}</span>
          </button>
          <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => onDismiss(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
