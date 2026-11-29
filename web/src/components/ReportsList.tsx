import type { CSSProperties } from 'react';
import type { Report } from '../api';
import { REPORT_COLOR, describeReport, reportPlace, sortReports } from '../reports';
import { useNow } from '../usePolling';

interface Props {
  reports: Report[];
  onOpen: (id: number) => void;
  /** Log a report here (a call, a message), without leaving the page. */
  onNew: () => void;
}

/** Reports from the public in the last 24 hours: new ones first, each with the fire it is near (if any). */
export function ReportsList({ reports, onOpen, onNew }: Props) {
  const now = useNow(30_000);

  if (reports.length === 0) {
    return (
      <div className="empty">
        <p className="empty-title">No reports in the last 24 hours</p>
        <p className="hint">
          Reports from the public page appear here and as blue dots on the map. A call or a message can be added here too.
        </p>
        <button type="button" className="button primary" onClick={onNew}>
          Add a report
        </button>
      </div>
    );
  }

  const sorted = sortReports(reports);
  const fresh = sorted.filter((r) => r.status === 'new');
  const seen = sorted.filter((r) => r.status !== 'new');

  return (
    <div className="fire-list">
      <div className="list-actions">
        <button type="button" className="button small" onClick={onNew}>
          + Add a report
        </button>
      </div>
      {[
        { id: 'new', title: 'Not looked at yet', list: fresh },
        { id: 'seen', title: 'Seen', list: seen },
      ].map(
        (g) =>
          g.list.length > 0 && (
            <section key={g.id} className="group" aria-labelledby={`reports-${g.id}`}>
              <h2 id={`reports-${g.id}`}>
                <span className="group-mark" style={{ background: REPORT_COLOR, opacity: g.id === 'seen' ? 0.45 : 1 }} aria-hidden="true" />
                {g.title}
                <span className="group-count">{g.list.length}</span>
              </h2>
              <ul>
                {g.list.map((r, n) => (
                  <li key={r.id} className="appear" style={{ '--i': Math.min(n, 14) } as CSSProperties}>
                    <button type="button" className={`fire-row report-row ${r.status}`} onClick={() => onOpen(r.id)}>
                      <span className="fire-dot report-dot" aria-hidden="true" />
                      <span className="fire-main">
                        <span className="fire-title">{reportPlace(r)}</span>
                        <span className="fire-sub">
                          {describeReport(r, now)} · {r.nearestIncidentId != null ? `near fire #${r.nearestIncidentId}` : 'no fire near'}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </div>
  );
}
