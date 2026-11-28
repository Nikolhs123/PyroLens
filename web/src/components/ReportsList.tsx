import type { CSSProperties } from 'react';
import type { Report } from '../api';
import { REPORT_COLOR, describeReport, reportPlace, sortReports } from '../reports';
import { useNow } from '../usePolling';

interface Props {
  reports: Report[];
  onOpen: (id: number) => void;
}

/** Reports from the public in the last 24 hours: new ones first, each with the fire it is near (if any). */
export function ReportsList({ reports, onOpen }: Props) {
  const now = useNow(30_000);

  if (reports.length === 0) {
    return (
      <div className="empty">
        <p className="empty-title">No reports in the last 24 hours</p>
        <p className="hint">
          People can report smoke or flames from the public page. Their reports appear here, and as blue dots on the map.
        </p>
        <a className="button" href="/public">
          Open the public page
        </a>
      </div>
    );
  }

  const sorted = sortReports(reports);
  const fresh = sorted.filter((r) => r.status === 'new');
  const seen = sorted.filter((r) => r.status !== 'new');

  return (
    <div className="fire-list">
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
