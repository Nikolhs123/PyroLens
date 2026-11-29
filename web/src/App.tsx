import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { attentionLevel } from './attention';
import { FireDetail } from './components/FireDetail';
import { FireList } from './components/FireList';
import { Legend } from './components/Legend';
import { MapView } from './components/MapView';
import { type PanelTab, PanelTabs } from './components/PanelTabs';
import { ReportDetail } from './components/ReportDetail';
import { ReportForm } from './public/ReportForm';
import type { Spot } from './spotPicker';
import { ReportsList } from './components/ReportsList';
import { OperatorControl } from './components/OperatorControl';
import { PanelSummary } from './components/SidebarHeader';
import { Toasts, useArrivals, useToasts } from './components/Toasts';
import { LiveStatus, TopBar, isBusy } from './components/TopBar';
import { UnitsList } from './components/UnitsList';
import { dataStamp, needsAttention } from './freshness';
import { isCurrent } from './incidents';
import { PHONE_QUERY, useMediaQuery } from './motion';
import { describePlace, nearestPlace } from './places';
import { LIVE_HOURS, hoursSince } from './pulses';
import { REPORT_KIND, reportPlace } from './reports';
import { type Theme, applyTheme, initialTheme } from './theme';
import { usePolling } from './usePolling';
import { useSheet } from './useSheet';

const REFRESH_MS = 60_000;
const BUSY_REFRESH_MS = 15_000;
const OPS_REFRESH_MS = 15_000;
const KEY_STORAGE = 'pyrolens.operatorKey';
/** Width of the floating panel on wide screens, plus its margins. */
const PANEL_SPACE = 400 + 2 * 14;
/** Height of the top bar plus its margins: 58 + 14 + 10 on wide screens, 50 + 10 + 8 on phones. */
const TOPBAR_SPACE = 82;
const PHONE_TOPBAR_SPACE = 68;

type Tab = 'fires' | 'reports' | 'units';

// sessionStorage can be unavailable (private mode, blocked storage); the app works without it.
const readKey = () => {
  try {
    return sessionStorage.getItem(KEY_STORAGE);
  } catch {
    return null;
  }
};
const writeKey = (key: string | null) => {
  try {
    if (key) sessionStorage.setItem(KEY_STORAGE, key);
    else sessionStorage.removeItem(KEY_STORAGE);
  } catch {
    // Kept in memory only.
  }
};

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What the address says to open: /?fire=38, /?report=5 or /?tab=units, so a fire can be shared as a link. */
function fromAddress(): { fire: number | null; report: number | null; tab: Tab } {
  const params = new URLSearchParams(window.location.search);
  const id = (name: string) => {
    const n = Number(params.get(name));
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const tab = params.get('tab');
  return { fire: id('fire'), report: id('report'), tab: tab === 'reports' || tab === 'units' ? tab : 'fires' };
}

export function App() {
  const [opened] = useState(fromAddress);
  const [selectedId, setSelectedId] = useState<number | null>(opened.fire);
  const [reportId, setReportId] = useState<number | null>(opened.fire ? null : opened.report);
  const [tab, setTab] = useState<Tab>(opened.report && !opened.fire ? 'reports' : opened.tab);
  // Adding a report from the Reports tab: the form in the panel, the place chosen on this map.
  const [newReport, setNewReport] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const ownReports = useRef(new Set<number>());
  const [showPixels, setShowPixels] = useState(false);
  const [operatorKey, setOperatorKey] = useState<string | null>(readKey);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const sheet = useSheet(isPhone, PHONE_TOPBAR_SPACE, opened.fire || opened.report ? 'half' : 'peek');
  const { toasts, push, dismiss } = useToasts();

  useEffect(() => applyTheme(theme), [theme]);

  // Keep the address in step with what is open (without adding history entries), so it can be copied and shared.
  useEffect(() => {
    const params = new URLSearchParams();
    if (selectedId != null) params.set('fire', String(selectedId));
    else if (reportId != null) params.set('report', String(reportId));
    else if (tab !== 'fires') params.set('tab', tab);
    const query = params.toString();
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
  }, [selectedId, reportId, tab]);

  // The week, so a quiet day still shows where fires were; the list splits current from earlier.
  const incidents = usePolling((s) => api.incidents(s, 168), REFRESH_MS, 'incidents');
  // While a job is fetching new data (or the data is late and one should start soon), ask more often.
  const [statusEvery, setStatusEvery] = useState(REFRESH_MS);
  const status = usePolling((s) => api.status(s), statusEvery, 'status');
  const detections = usePolling((s) => api.detections(s), REFRESH_MS, 'detections', showPixels);
  const forecast = usePolling((s) => api.forecast(selectedId!, s), REFRESH_MS, selectedId, selectedId != null);
  const resources = usePolling((s) => api.resources(s), OPS_REFRESH_MS, 'resources');
  const airspace = usePolling((s) => api.airspace(s), OPS_REFRESH_MS, 'airspace');
  const timeline = usePolling((s) => api.timeline(selectedId!, s), OPS_REFRESH_MS, selectedId, selectedId != null);
  // With the operator key the server includes the reports' notes; a new key means a new request.
  const reports = usePolling((s) => api.reports(operatorKey, s), OPS_REFRESH_MS, operatorKey ? 'reports:operator' : 'reports');

  const list = incidents.data ?? [];
  const now = Date.now();
  const currentCount = list.filter((i) => isCurrent(i, now)).length;
  const selected = list.find((i) => i.id === selectedId) ?? null;
  const reportList = reports.data ?? [];
  const selectedReport = reportList.find((r) => r.id === reportId) ?? null;
  const resourceList = resources.data ?? [];
  // undefined = still loading, null = none yet (or the request failed), otherwise this fire's forecast.
  const selectedForecast = forecast.error != null ? null : forecast.data;

  useEffect(() => {
    setStatusEvery(needsAttention(status.data ?? undefined, Date.now()) ? BUSY_REFRESH_MS : REFRESH_MS);
  }, [status.data]);

  // New fire or weather data landed: fetch the lists now instead of waiting for their next round.
  const stamp = status.data ? dataStamp(status.data) : null;
  const lastStamp = useRef<string | null>(null);
  const { reload: reloadIncidents } = incidents;
  const { reload: reloadDetections } = detections;
  const { reload: reloadForecast } = forecast;
  useEffect(() => {
    if (stamp == null) return;
    if (lastStamp.current != null && lastStamp.current !== stamp) {
      reloadIncidents();
      reloadDetections();
      reloadForecast();
    }
    lastStamp.current = stamp;
  }, [stamp, reloadIncidents, reloadDetections, reloadForecast]);

  // One thing is open at a time: a fire or a report. On a phone, opening one lifts the sheet halfway.
  const lift = useCallback(() => {
    if (isPhone && sheet.snap === 'peek') sheet.setSnap('half');
  }, [isPhone, sheet]);
  const openFire = useCallback(
    (id: number) => {
      setReportId(null);
      setSelectedId(id);
      setTab('fires');
      lift();
    },
    [lift],
  );
  const toggleFire = useCallback(
    (id: number) => {
      setReportId(null);
      setTab('fires');
      setSelectedId((current) => (current === id ? null : id));
      lift();
    },
    [lift],
  );
  const toggleReport = useCallback(
    (id: number) => {
      setSelectedId(null);
      setTab('reports');
      setReportId((current) => (current === id ? null : id));
      lift();
    },
    [lift],
  );
  const closeAll = () => {
    setSelectedId(null);
    setReportId(null);
    setNewReport(false);
    setSpot(null);
  };
  const startNewReport = () => {
    closeAll();
    setTab('reports');
    setNewReport(true);
    lift();
  };
  const chooseTab = (next: Tab) => {
    closeAll();
    setTab(next);
  };

  // A short note when something new arrives; clicking it opens it.
  useArrivals(
    incidents.data,
    (i) => String(i.id),
    (fresh) =>
      fresh
        .filter((i) => isCurrent(i))
        .slice(0, 2)
        .forEach((i) =>
          push({
            id: `fire-${i.id}`,
            tone: 'fire',
            title: 'New fire spotted',
            body: capitalise(describePlace(nearestPlace(i.latitude, i.longitude))),
            onOpen: () => openFire(i.id),
          }),
        ),
  );
  useArrivals(
    reports.data,
    (r) => String(r.id),
    (fresh) =>
      fresh
        .filter((r) => !ownReports.current.has(r.id))
        .slice(0, 2)
        .forEach((r) =>
        push({
          id: `report-${r.id}`,
          tone: 'report',
          title: `${REPORT_KIND[r.kind].noun} reported by the public`,
          body: reportPlace(r),
          onOpen: () => toggleReport(r.id),
        }),
      ),
  );

  const unlock = (key: string) => {
    writeKey(key);
    setOperatorKey(key);
  };
  const lock = () => {
    writeKey(null);
    setOperatorKey(null);
  };

  // After a dispatcher action, everything it can touch is fetched again at once.
  const refreshAfterAction = () => {
    incidents.reload();
    resources.reload();
    airspace.reload();
    timeline.reload();
    reports.reload();
  };

  // Esc goes back to the list; P toggles the pixel layer (outside form fields).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        setSelectedId(null);
        setReportId(null);
        setNewReport(false);
        setSpot(null);
      }
      if (e.key === 'p' || e.key === 'P') setShowPixels((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const liveAirspace = airspace.data ?? [];
  const newReports = reportList.filter((r) => r.status === 'new').length;
  const tabs: PanelTab<Tab>[] = [
    { id: 'fires', label: 'Fires', count: currentCount },
    { id: 'reports', label: 'Reports', count: newReports, alert: newReports > 0 },
    { id: 'units', label: 'Units', count: resourceList.filter((r) => r.status === 'available').length },
  ];

  // What the panel shows: a fire, a report, or the chosen tab. The key restarts the entrance animation.
  const view = newReport ? 'new-report' : selectedReport ? `report-${selectedReport.id}` : selected ? `fire-${selected.id}` : tab;
  let body;
  if (newReport) {
    body = (
      <ReportForm
        variant="dispatcher"
        operatorKey={operatorKey}
        spot={spot}
        onSpot={setSpot}
        onClose={closeAll}
        onSent={(id) => {
          if (id != null) ownReports.current.add(id);
          closeAll();
          setTab('reports');
          if (id != null) setReportId(id);
          reports.reload();
        }}
      />
    );
  } else if (selectedReport) {
    body = <ReportDetail report={selectedReport} operatorKey={operatorKey} onOpenFire={openFire} onChanged={refreshAfterAction} onBack={closeAll} />;
  } else if (selected) {
    body = (
      <FireDetail
        incident={selected}
        forecast={selectedForecast}
        resources={resourceList}
        airspace={liveAirspace}
        timeline={timeline.data}
        operatorKey={operatorKey}
        onChanged={refreshAfterAction}
        onBack={closeAll}
      />
    );
  } else if (tab === 'reports') {
    body = <ReportsList reports={reportList} onOpen={toggleReport} onNew={startNewReport} />;
  } else if (tab === 'units') {
    body = <UnitsList resources={resourceList} incidents={list} onOpenFire={openFire} />;
  } else if (incidents.data === undefined) {
    body = incidents.error ? (
      <p className="hint padded">Waiting for the server. A free server can take up to a minute to wake up.</p>
    ) : (
      <Skeleton />
    );
  } else {
    body = <FireList incidents={list} onOpen={openFire} />;
  }

  const insets = isPhone
    ? { top: PHONE_TOPBAR_SPACE, left: 0, bottom: sheet.visible }
    : { top: TOPBAR_SPACE, left: PANEL_SPACE, bottom: 0 };
  // Something burned in the last hours: the logo's flame flickers.
  const live = list.some((i) => i.status === 'active' || (isCurrent(i, now) && hoursSince(i.lastDetectedAt, now) <= LIVE_HOURS));
  const operator = (
    <OperatorControl operatorKey={operatorKey} onUnlock={unlock} onLock={lock} onOpen={() => isPhone && sheet.setSnap('full')} />
  );

  return (
    <div className="app" data-sheet={isPhone ? sheet.snap : undefined} style={{ '--inset-bottom': `${insets.bottom}px` } as CSSProperties}>
      <main className="map-wrap">
        <MapView
          incidents={list}
          detections={showPixels ? (detections.data ?? []) : null}
          selected={selected}
          forecast={selected ? (selectedForecast ?? null) : null}
          resources={resourceList}
          airspace={liveAirspace}
          reports={reportList}
          selectedReport={selectedReport}
          picking={newReport}
          spot={spot}
          onSpot={setSpot}
          theme={theme}
          insets={insets}
          onSelect={toggleFire}
          onSelectReport={toggleReport}
        />
        <div className="map-overlay">
          <Legend
            selected={selected}
            showAirspace={liveAirspace.length > 0}
            showAttention={list.some((i) => attentionLevel(i) != null)}
            showReports={reportList.length > 0}
            showEmbers={list.length > currentCount}
            showPixels={showPixels}
            onTogglePixels={setShowPixels}
            collapsible={isPhone}
          />
        </div>
      </main>

      <TopBar
        home="/"
        live={live}
        busy={isBusy(status.data ?? undefined)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        center={<PanelTabs tabs={tabs} current={tab} onChange={chooseTab} label="What to show" />}
        right={
          !isPhone && (
            <>
              <LiveStatus status={status.data ?? undefined} />
              {operator}
            </>
          )
        }
      />

      <aside className={`panel snap-${sheet.snap}`} ref={sheet.sheetRef} style={sheet.style} aria-label="Fires, reports and units">
        <div className="panel-top" ref={sheet.topRef} onPointerDown={sheet.onPointerDown}>
          {isPhone && (
            <button type="button" className="grip" onClick={sheet.toggle} aria-label={sheet.snap === 'peek' ? 'Show more' : 'Show less'}>
              <span />
            </button>
          )}
          <PanelSummary
            status={status.data ?? undefined}
            offline={incidents.error != null && list.length === 0}
            fires={currentCount}
            earlier={list.length - currentCount}
            showStatus={isPhone}
            extra={isPhone ? operator : undefined}
          />
        </div>

        <div className="panel-body">
          <div key={view} className="view-enter">
            {body}
          </div>
          <footer className="sb-foot">
            Demo project, not an emergency service. In an emergency call 112. <a href="/public">Public page</a>
          </footer>
        </div>
      </aside>

      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}

/** Grey placeholders in the shape of the list while the first answer is on its way. */
function Skeleton() {
  return (
    <div className="skeleton" aria-label="Loading fires" role="status">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="skeleton-row">
          <span className="skeleton-dot" />
          <span className="skeleton-lines">
            <span />
            <span />
          </span>
        </div>
      ))}
    </div>
  );
}
