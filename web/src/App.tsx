import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from './account';
import { api, summaries } from './api';
import { AccountControl } from './components/AccountControl';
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
import { PeoplePanel } from './components/PeoplePanel';
import { PanelSummary } from './components/SidebarHeader';
import { SummaryCard, SummaryPanel } from './components/SummaryPanel';
import { Toasts, useArrivals, useToasts } from './components/Toasts';
import { LiveStatus, TopBar, isBusy } from './components/TopBar';
import { UnitsList } from './components/UnitsList';
import { dataStamp, needsAttention } from './freshness';
import { isCurrent } from './incidents';
import { PHONE_QUERY, useMediaQuery } from './motion';
import { describePlace, nearestPlace } from './places';
import { REPORT_KIND, reportPlace } from './reports';
import { type Theme, applyTheme, initialTheme } from './theme';
import { usePolling } from './usePolling';
import { useSheet } from './useSheet';

const REFRESH_MS = 60_000;
const BUSY_REFRESH_MS = 15_000;
const OPS_REFRESH_MS = 15_000;
const SUMMARY_REFRESH_MS = 30 * 60_000;
/** Width of the floating panel on wide screens, plus its margins. */
const PANEL_SPACE = 400 + 2 * 14;
/** Height of the top bar plus its margins: 58 + 14 + 10 on wide screens, 50 + 10 + 8 on phones. */
const TOPBAR_SPACE = 82;
const PHONE_TOPBAR_SPACE = 68;

type Tab = 'fires' | 'reports' | 'units';

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * What the address says to open: /?fire=38, /?report=5, /?summary=3 (or /?summary=latest) or /?tab=units, so a fire
 * or a summary can be shared as a link.
 */
function fromAddress(): { fire: number | null; report: number | null; summary: boolean; summaryId: number | null; tab: Tab } {
  const params = new URLSearchParams(window.location.search);
  const id = (name: string) => {
    const n = Number(params.get(name));
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const tab = params.get('tab');
  return {
    fire: id('fire'),
    report: id('report'),
    summary: params.has('summary'),
    summaryId: id('summary'),
    tab: tab === 'reports' || tab === 'units' ? tab : 'fires',
  };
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
  // Admins: the list of people who can sign in, shown in the panel.
  const [showPeople, setShowPeople] = useState(false);
  // The weekly summaries, shown in the panel; null shows the newest.
  const [showSummary, setShowSummary] = useState(opened.summary && !opened.fire && !opened.report);
  const [summaryId, setSummaryId] = useState<number | null>(opened.summaryId);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const sheet = useSheet(isPhone, PHONE_TOPBAR_SPACE, opened.fire || opened.report || opened.summary ? 'half' : 'peek');
  const { toasts, push, dismiss } = useToasts();
  const { user, setUser } = useSession(() =>
    push({ id: 'session', tone: 'info', title: 'Signed out', body: 'Your session ended. Sign in again to act.' }),
  );
  const canAct = user != null;

  useEffect(() => applyTheme(theme), [theme]);

  // Keep the address in step with what is open (without adding history entries), so it can be copied and shared.
  useEffect(() => {
    const params = new URLSearchParams();
    if (showSummary) params.set('summary', summaryId != null ? String(summaryId) : 'latest');
    else if (selectedId != null) params.set('fire', String(selectedId));
    else if (reportId != null) params.set('report', String(reportId));
    else if (tab !== 'fires') params.set('tab', tab);
    const query = params.toString();
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
  }, [selectedId, reportId, tab, showSummary, summaryId]);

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
  // Signed in, the server includes the reports' notes; signing in or out asks again.
  const reports = usePolling((s) => api.reports(s), OPS_REFRESH_MS, user ? `reports:${user.id}` : 'reports');
  const summaryList = usePolling((s) => summaries.list(s), SUMMARY_REFRESH_MS, 'summaries');
  const canWriteSummary = user?.role === 'admin' && summaryList.data?.enabled === true;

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
      setShowSummary(false);
      setSelectedId(id);
      setTab('fires');
      lift();
    },
    [lift],
  );
  const toggleFire = useCallback(
    (id: number) => {
      setReportId(null);
      setShowSummary(false);
      setTab('fires');
      setSelectedId((current) => (current === id ? null : id));
      lift();
    },
    [lift],
  );
  const toggleReport = useCallback(
    (id: number) => {
      setSelectedId(null);
      setShowSummary(false);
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
    setShowPeople(false);
    setShowSummary(false);
  };
  const openPeople = () => {
    closeAll();
    setShowPeople(true);
    if (isPhone) sheet.setSnap('full');
  };
  const openSummary = () => {
    closeAll();
    setSummaryId(null);
    setShowSummary(true);
    if (isPhone) sheet.setSnap('full');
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
        setShowPeople(false);
        setShowSummary(false);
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
  const peopleOpen = showPeople && user?.role === 'admin';
  const view = peopleOpen
    ? 'people'
    : showSummary
      ? 'summary'
      : newReport
        ? 'new-report'
        : selectedReport
          ? `report-${selectedReport.id}`
          : selected
            ? `fire-${selected.id}`
            : tab;
  let body;
  if (peopleOpen) {
    body = <PeoplePanel me={user} onBack={closeAll} />;
  } else if (showSummary) {
    body = (
      <SummaryPanel
        list={summaryList.data}
        selectedId={summaryId}
        onSelect={setSummaryId}
        canWrite={canWriteSummary}
        openFires={new Set(list.map((i) => i.id))}
        onOpenFire={openFire}
        onWritten={(written) => {
          setSummaryId(written.id);
          summaryList.reload();
        }}
        onBack={closeAll}
      />
    );
  } else if (newReport) {
    body = (
      <ReportForm
        variant="dispatcher"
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
    body = <ReportDetail report={selectedReport} canAct={canAct} onOpenFire={openFire} onChanged={refreshAfterAction} onBack={closeAll} />;
  } else if (selected) {
    body = (
      <FireDetail
        incident={selected}
        forecast={selectedForecast}
        resources={resourceList}
        airspace={liveAirspace}
        timeline={timeline.data}
        canAct={canAct}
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
    body = (
      <FireList
        incidents={list}
        onOpen={openFire}
        top={<SummaryCard latest={summaryList.data?.items[0]} canWrite={canWriteSummary} onOpen={openSummary} />}
      />
    );
  }

  const insets = isPhone
    ? { top: PHONE_TOPBAR_SPACE, left: 0, bottom: sheet.visible }
    : { top: TOPBAR_SPACE, left: PANEL_SPACE, bottom: 0 };
  const account = (
    <AccountControl
      user={user}
      onSignedIn={setUser}
      onSignedOut={() => {
        setUser(null);
        setShowPeople(false);
      }}
      onManagePeople={openPeople}
      onOpen={() => isPhone && sheet.setSnap('full')}
    />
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
        busy={isBusy(status.data ?? undefined)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        center={<PanelTabs tabs={tabs} current={tab} onChange={chooseTab} label="What to show" />}
        right={
          !isPhone && (
            <>
              <LiveStatus status={status.data ?? undefined} />
              {account}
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
            extra={isPhone ? account : undefined}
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
