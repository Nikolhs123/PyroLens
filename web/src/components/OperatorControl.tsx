import { type FormEvent, useEffect, useRef, useState } from 'react';
import { actions, api } from '../api';
import { Icon } from './Icon';

interface Props {
  operatorKey: string | null;
  onUnlock: (key: string) => void;
  onLock: () => void;
  /** Called when the card opens, e.g. to raise the phone sheet so the card fits. */
  onOpen?: () => void;
}

/** Whether this server accepts an operator key at all (GET /api/operator/status). */
type ServerKey = 'unknown' | 'set' | 'none';

/**
 * A small pill ("View only" or "Operator") that opens a card explaining what operator mode is, with the key field.
 * Everyone can look; the key unlocks the actions a dispatcher takes.
 */
export function OperatorControl({ operatorKey, onUnlock, onLock, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [server, setServer] = useState<ServerKey>('unknown');
  const box = useRef<HTMLDivElement>(null);

  // Ask once whether the server has a key, so the card can say so instead of failing later.
  useEffect(() => {
    if (!open || server !== 'unknown') return;
    api
      .operatorStatus()
      .then((s) => setServer(s?.configured === false ? 'none' : 'set'))
      .catch(() => setServer('set'));
  }, [open, server]);

  // Close on a click elsewhere or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const key = value.trim();
    if (!key) return;
    setChecking(true);
    const result = await actions.checkKey(key);
    setChecking(false);
    if (result.ok) {
      onUnlock(key);
      setValue('');
      setError(null);
      setOpen(false);
    } else {
      setError(result.status === 401 ? 'That key is not right.' : result.status === 403 ? 'This server has no operator key set up.' : result.message);
    }
  };

  return (
    <div className="op" ref={box} data-no-drag>
      <button
        type="button"
        className={operatorKey ? 'op-pill on' : 'op-pill'}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <Icon name={operatorKey ? 'unlock' : 'lock'} size={14} />
        {operatorKey ? 'Operator' : 'View only'}
      </button>

      {open && (
        <div className="op-card" role="dialog" aria-label="Operator mode">
          {operatorKey ? (
            <>
              <p className="op-title">You are in operator mode</p>
              <p>You can confirm and close fires, send units, book airspace and review reports. Anyone else still only sees the board.</p>
              <button type="button" className="button" onClick={() => { onLock(); setOpen(false); }}>
                Lock again
              </button>
            </>
          ) : (
            <>
              <p className="op-title">What is operator mode?</p>
              <p>
                Everyone can look at this board. <strong>Dispatchers</strong> unlock it with the <strong>operator key</strong> to act:
              </p>
              <ul className="op-list">
                <li>confirm a fire, mark it active, contained or closed</li>
                <li>send and release units, book airspace for aircraft</li>
                <li>read and review reports from the public</li>
              </ul>
              {server === 'none' ? (
                <p className="message problem">
                  This server has no key yet, so it stays view-only for everyone. Its owner adds one as{' '}
                  <code>Operator__Key</code> in the server's settings.
                </p>
              ) : (
                <form className="op-form" onSubmit={submit}>
                  <label htmlFor="operator-key">Operator key</label>
                  <div className="op-input">
                    <input id="operator-key" type="password" autoComplete="off" autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
                    <button type="submit" className="button primary" disabled={checking || !value.trim()}>
                      {checking ? 'Checking…' : 'Unlock'}
                    </button>
                  </div>
                  {error && (
                    <p className="op-error" role="alert">
                      {error}
                    </p>
                  )}
                  <p className="hint">Kept in this browser tab only; closing the tab locks it again.</p>
                </form>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
