import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';

export interface PanelTab<T extends string> {
  id: T;
  label: string;
  /** Shown next to the label; `alert` makes it stand out (e.g. new reports). */
  count?: number;
  alert?: boolean;
}

interface Props<T extends string> {
  tabs: PanelTab<T>[];
  current: T;
  onChange: (id: T) => void;
  label: string;
}

/** Tabs with an underline that slides to the chosen one (a transform, so it costs no layout). */
export function PanelTabs<T extends string>({ tabs, current, onChange, label }: Props<T>) {
  const refs = useRef(new Map<T, HTMLButtonElement>());
  const [bar, setBar] = useState({ x: 0, w: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current.get(current);
      if (el) setBar({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    refs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [current, tabs.map((t) => `${t.id}:${t.count ?? ''}`).join()]);

  return (
    <nav className="panel-tabs" role="tablist" aria-label={label} style={{ '--bar-x': `${bar.x}px`, '--bar-w': `${bar.w}px` } as CSSProperties}>
      {tabs.map((t) => (
        <button
          key={t.id}
          ref={(el) => {
            if (el) refs.current.set(t.id, el);
            else refs.current.delete(t.id);
          }}
          type="button"
          role="tab"
          aria-selected={t.id === current}
          className={t.id === current ? 'panel-tab current' : 'panel-tab'}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.count != null && t.count > 0 && <span className={t.alert ? 'tab-badge alert' : 'tab-badge'}>{t.count}</span>}
        </button>
      ))}
      <span className="panel-tabs-bar" aria-hidden="true" />
    </nav>
  );
}
