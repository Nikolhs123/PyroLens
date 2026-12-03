import { useState } from 'react';
import { type SummaryList, type SummaryListItem, type WeeklySummary, summaries } from '../api';
import { relativeTime } from '../format';
import { STATUS } from '../operations';
import { authorNote, costLine, factTiles, summaryKindLabel } from '../summaries';
import { useNow, usePolling } from '../usePolling';
import { Icon } from './Icon';

/** At the top of the Fires tab: the latest summary's headline, opening the summary. */
export function SummaryCard({ latest, canWrite, onOpen }: { latest: SummaryListItem | undefined; canWrite: boolean; onOpen: () => void }) {
  if (!latest && !canWrite) return null;
  return (
    <button type="button" className="summary-card" onClick={onOpen}>
      <span className="summary-card-icon" aria-hidden="true">
        <Icon name="notes" size={18} />
      </span>
      <span className="summary-card-main">
        <span className="summary-card-eyebrow">{latest ? `${summaryKindLabel(latest.kind)} · ${latest.period}` : 'Weekly summary'}</span>
        <span className="summary-card-title">{latest ? latest.headline : 'No summary yet. Write the first one.'}</span>
      </span>
      <span className="summary-card-arrow" aria-hidden="true">
        <Icon name="forward" size={16} />
      </span>
    </button>
  );
}

interface Props {
  list: SummaryList | undefined;
  /** The summary to show; the newest when null. */
  selectedId: number | null;
  onSelect: (id: number) => void;
  /** An admin, and the server has a key for the model. */
  canWrite: boolean;
  /** Fires on the board now, which can be opened from the text. */
  openFires: Set<number>;
  onOpenFire: (id: number) => void;
  onWritten: (summary: WeeklySummary) => void;
  onBack: () => void;
}

type Message = { ok: boolean; text: string } | null;

/** One summary: the model's text, the numbers it was written from, and the earlier ones. */
export function SummaryPanel({ list, selectedId, onSelect, canWrite, openFires, onOpenFire, onWritten, onBack }: Props) {
  const now = useNow(60_000);
  const items = list?.items ?? [];
  const id = selectedId ?? items[0]?.id ?? null;
  const summary = usePolling((s) => summaries.get(id!, s), 10 * 60_000, id, id != null);
  const [writing, setWriting] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const write = async () => {
    setWriting(true);
    setMessage(null);
    const result = await summaries.write();
    setWriting(false);
    if (result.ok) {
      onWritten(result.value);
      setMessage({ ok: true, text: 'Written. It covers the 7 days up to now.' });
    } else {
      setMessage({ ok: false, text: result.message });
    }
  };

  const shown = summary.data && summary.data.id === id ? summary.data : null;

  return (
    <article className="detail summary-view" aria-labelledby="summary-title" aria-busy={id != null && !shown}>
      <button type="button" className="back" onClick={onBack}>
        <Icon name="back" size={16} /> Back to the board
      </button>

      {shown ? (
        <SummaryBody summary={shown} now={now} openFires={openFires} onOpenFire={onOpenFire} />
      ) : id == null ? (
        <header className="detail-head">
          <p className="eyebrow">Weekly summary</p>
          <h2 id="summary-title">No summary yet</h2>
          <p className="meta">
            {list && !list.enabled
              ? 'Summaries are off on this server: it has no key for the AI model.'
              : 'The first one is written once the first full week is over (Monday, Greek time).'}
          </p>
        </header>
      ) : summary.error || summary.data === null ? (
        <p className="message problem" role="alert">
          This summary could not be loaded. Try again in a moment.
        </p>
      ) : (
        <p className="hint" role="status">
          Loading the summary…
        </p>
      )}

      {canWrite && (
        <section className="stack summary-write">
          <h3>Write one now</h3>
          <p className="hint">For the 7 days up to this moment. The weekly ones are written by themselves every Monday.</p>
          <div className="actions-row">
            <button type="button" className="button" onClick={write} disabled={writing}>
              {writing ? 'Writing… (up to a minute)' : 'Write a summary of the last 7 days'}
            </button>
          </div>
          {message && (
            <p className={message.ok ? 'message ok' : 'message problem'} role={message.ok ? 'status' : 'alert'}>
              {message.text}
            </p>
          )}
        </section>
      )}

      {items.length > 1 && (
        <section className="stack">
          <h3>Earlier summaries</h3>
          <ul className="summary-history">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={item.id === id ? 'summary-history-row current' : 'summary-history-row'}
                  aria-current={item.id === id ? 'true' : undefined}
                  onClick={() => onSelect(item.id)}
                >
                  <span className="summary-history-period">
                    {item.period}
                    {item.kind === 'onDemand' && <span className="faint"> · on request</span>}
                  </span>
                  <span className="summary-history-title">{item.headline}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

function SummaryBody({
  summary,
  now,
  openFires,
  onOpenFire,
}: {
  summary: WeeklySummary;
  now: number;
  openFires: Set<number>;
  onOpenFire: (id: number) => void;
}) {
  const { facts, summary: text } = summary;
  const cost = costLine(summary);

  return (
    <>
      <header className="detail-head">
        <p className="eyebrow">
          <span className="status-word">{summaryKindLabel(summary.kind)}</span> · {summary.period}
        </p>
        <h2 id="summary-title">{text.headline}</h2>
        <p className="meta">Written {relativeTime(summary.createdAt, now)}{summary.kind === 'onDemand' ? ` for ${summary.createdBy}` : ''}.</p>
      </header>

      <p className="ai-note">
        <span className="ai-badge">AI</span>
        {authorNote(summary)}
      </p>

      <p className="summary">{text.overview}</p>

      {text.fires.length > 0 && (
        <section className="stack">
          <h3>Fires</h3>
          <ul className="summary-fires">
            {text.fires.map((note) => {
              const fire = facts.topFires.find((f) => f.id === note.fireId);
              const place = fire ? fire.place.charAt(0).toUpperCase() + fire.place.slice(1) : `Fire #${note.fireId}`;
              return (
                <li key={note.fireId} className="summary-fire">
                  <p className="summary-fire-head">
                    {openFires.has(note.fireId) ? (
                      <button type="button" className="link-button" onClick={() => onOpenFire(note.fireId)}>
                        {place}
                      </button>
                    ) : (
                      <strong>{place}</strong>
                    )}
                    <span className="faint">
                      {' '}
                      · #{note.fireId}
                      {fire && ` · ${STATUS[fire.status].label} now`}
                    </span>
                  </p>
                  <p>{note.summary}</p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="stack">
        <h3>Response</h3>
        <p>{text.response}</p>
      </section>

      {text.watch.length > 0 && (
        <section className="stack">
          <h3>To watch</h3>
          <ul className="summary-watch">
            {text.watch.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="stack">
        <h3>The numbers</h3>
        <dl className="stats summary-stats">
          {factTiles(facts).map((tile) => (
            <div key={tile.label}>
              <dt>{tile.label}</dt>
              <dd>{tile.value}</dd>
              {tile.note && <dd className="stat-note">{tile.note}</dd>}
            </div>
          ))}
        </dl>
        <p className="hint">
          {facts.from} to {facts.to}, Greek time. Counted {facts.writtenAt}.
          {text.dataNote && ` ${text.dataNote}`}
        </p>
        {cost && <p className="cost-line">{cost}</p>}
      </section>
    </>
  );
}
