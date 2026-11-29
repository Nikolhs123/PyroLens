import { type CSSProperties, useEffect, useState } from 'react';
import { type IncidentStatus, type PublicFire, api } from '../api';
import { FloatingCard, KeyDots } from '../components/FloatingCard';
import { Icon } from '../components/Icon';
import { PanelTabs } from '../components/PanelTabs';
import { TopBar } from '../components/TopBar';
import { relativeTime } from '../format';
import { isCurrent } from '../incidents';
import { PHONE_QUERY, useCountUp, useMediaQuery } from '../motion';
import { STATUS } from '../operations';
import { describePlace, nearestPlace } from '../places';
import { RATINGS } from '../ratings';
import { LIVE_HOURS, hoursSince } from '../pulses';
import { REPORT_COLOR } from '../reports';
import { type Theme, applyTheme, initialTheme } from '../theme';
import { usePolling } from '../usePolling';
import { useSheet } from '../useSheet';
import { DETECTION_COLOR, PublicMap, type Spot } from './PublicMap';
import { ReportForm } from './ReportForm';

const REFRESH_MS = 60_000;
const PANEL_SPACE = 380 + 2 * 14;
const TOPBAR_SPACE = 82;
const PHONE_TOPBAR_SPACE = 68;
const ORDER: IncidentStatus[] = ['active', 'confirmed', 'contained'];
const PUBLIC_WORD: Partial<Record<IncidentStatus, string>> = {
  active: 'Being fought',
  confirmed: 'Confirmed',
  contained: 'Contained',
};
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The page for the public: what is burning, and a way to report what you see. */
export function PublicApp() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [reporting, setReporting] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const sheet = useSheet(isPhone, PHONE_TOPBAR_SPACE);
  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    document.title = 'PyroLens · Fires in Greece';
  }, []);

  const fires = usePolling((s) => api.publicFires(s), REFRESH_MS, 'public-fires');
  const list = fires.data ?? [];
  const now = Date.now();
  const current = list.filter((f) => isCurrent({ status: f.status, lastDetectedAt: f.lastSeenAt }, now));
  const official = current
    .filter((f) => f.status !== 'detected')
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
  const detections = current.length - official.length;

  const startReport = () => {
    setReporting(true);
    if (isPhone) sheet.setSnap('half');
  };
  const closeReport = () => {
    setReporting(false);
    setSpot(null);
  };

  const insets = isPhone ? { top: PHONE_TOPBAR_SPACE, left: 0, bottom: sheet.visible } : { top: TOPBAR_SPACE, left: PANEL_SPACE, bottom: 0 };
  const live = list.some((f) => f.status === 'active' || (f.status !== 'closed' && hoursSince(f.lastSeenAt, now) <= LIVE_HOURS));

  return (
    <div className="app public" data-sheet={isPhone ? sheet.snap : undefined} style={{ '--inset-bottom': `${insets.bottom}px` } as CSSProperties}>
      <main className="map-wrap">
        <PublicMap fires={list} theme={theme} insets={insets} picking={reporting} spot={spot} onSpot={setSpot} />
        <div className="map-overlay">
          <FloatingCard
            key={isPhone ? 'phone' : 'wide'}
            storageKey={isPhone ? 'pyrolens.public-legend.phone' : 'pyrolens.public-legend'}
            title="Map key"
            defaultOpen={!isPhone}
            draggable={!isPhone}
            chip={
              <>
                <KeyDots /> Map key
              </>
            }
          >
            <ul className="legend-row">
              {ORDER.map((s) => (
                <li key={s}>
                  <i className="legend-dot" style={{ background: STATUS[s].color }} /> {PUBLIC_WORD[s]}
                </li>
              ))}
              <li>
                <i className="legend-ring solid" style={{ borderColor: DETECTION_COLOR }} /> Satellite only
              </li>
              <li>
                <i className="legend-ember" /> This week
              </li>
              {reporting && (
                <li>
                  <i className="legend-dot" style={{ background: REPORT_COLOR }} /> Your report
                </li>
              )}
            </ul>
          </FloatingCard>
        </div>
      </main>

      <TopBar
        home="/public"
        live={live}
        busy={false}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        center={
          <PanelTabs<'fires' | 'report'>
            tabs={[
              { id: 'fires', label: 'Fires', count: official.length },
              { id: 'report', label: isPhone ? 'Report' : 'Report a fire' },
            ]}
            current={reporting ? 'report' : 'fires'}
            onChange={(id) => (id === 'report' ? startReport() : closeReport())}
            label="Fires or report"
          />
        }
        right={
          !isPhone && (
            <a className="topbar-link" href="/">
              Dispatcher view
            </a>
          )
        }
      />

      <aside className={`panel snap-${sheet.snap}`} ref={sheet.sheetRef} style={sheet.style} aria-label="Fires in Greece">
        <div className="panel-top" ref={sheet.topRef} onPointerDown={sheet.onPointerDown}>
          {isPhone && (
            <button type="button" className="grip" onClick={sheet.toggle} aria-label={sheet.snap === 'peek' ? 'Show more' : 'Show less'}>
              <span />
            </button>
          )}
          <header className="sb-head">
            <Stats official={official.length} detections={detections} week={list.length} loading={fires.data === undefined} />
            {!reporting && (
              <button type="button" className="button primary big report-button" onClick={startReport} data-no-drag>
                <Icon name="flame" size={18} /> Report a fire
              </button>
            )}
          </header>
        </div>

        <div className="panel-body">
          <div key={reporting ? 'report' : 'browse'} className="view-enter">
            {reporting ? (
              <ReportForm spot={spot} onSpot={setSpot} onClose={closeReport} />
            ) : (
              <div className="public-body">
                <p className="hint">If anyone is in danger, call 112 first. Updated every minute; a demo project, not an official source.</p>

                <section aria-labelledby="official-title">
                  <h2 id="official-title" className="public-h2">
                    Fires the dispatchers are handling
                  </h2>
                  {official.length === 0 ? (
                    <p className="hint">None right now.</p>
                  ) : (
                    <ul className="public-list">
                      {official.map((f, n) => (
                        <PublicFireRow key={f.id} fire={f} order={n} />
                      ))}
                    </ul>
                  )}
                </section>

                <section aria-labelledby="detections-title">
                  <h2 id="detections-title" className="public-h2">
                    Seen by satellite, not confirmed
                  </h2>
                  <p className="hint">
                    {detections === 1 ? '1 hot spot' : `${detections} hot spots`} in the last two days. Many are farm burning or
                    industry; dispatchers check each one. The faint glow shows where fires were earlier this week.
                  </p>
                </section>
              </div>
            )}
          </div>
          <footer className="sb-foot">
            In an emergency call 112. <a href="/">Dispatcher view</a>
          </footer>
        </div>
      </aside>
    </div>
  );
}

/** Three numbers that glide into place: confirmed fires, satellite hot spots, the week so far. */
function Stats({ official, detections, week, loading }: { official: number; detections: number; week: number; loading: boolean }) {
  const a = useCountUp(official);
  const b = useCountUp(detections);
  const c = useCountUp(week);
  return (
    <dl className={loading ? 'stats loading' : 'stats'}>
      <div>
        <dt>Being handled</dt>
        <dd>{a}</dd>
      </div>
      <div>
        <dt>Satellite, 48 h</dt>
        <dd>{b}</dd>
      </div>
      <div>
        <dt>This week</dt>
        <dd>{c}</dd>
      </div>
    </dl>
  );
}

function PublicFireRow({ fire: f, order }: { fire: PublicFire; order: number }) {
  const place = capitalise(describePlace(nearestPlace(f.latitude, f.longitude)));
  return (
    <li className="public-fire appear" style={{ '--i': Math.min(order, 14) } as CSSProperties}>
      <span className="fire-dot" style={{ background: STATUS[f.status].color }} aria-hidden="true" />
      <span className="fire-main">
        <span className="fire-title">{place}</span>
        <span className="fire-sub">
          {PUBLIC_WORD[f.status]}
          {f.dangerRating && <> · {RATINGS[f.dangerRating].short.toLowerCase()} fire danger</>} · last seen {relativeTime(f.lastSeenAt)}
        </span>
      </span>
    </li>
  );
}
