import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ROLE_LABEL, initials, passwordProblem } from '../account';
import { type SessionUser, auth } from '../api';
import { Icon } from './Icon';

interface Props {
  /** undefined while asking the server, null when nobody is signed in. */
  user: SessionUser | null | undefined;
  onSignedIn: (user: SessionUser) => void;
  onSignedOut: () => void;
  /** Admins: open the list of people who can sign in. */
  onManagePeople: () => void;
  /** Called when the card opens, e.g. to raise the phone sheet so the card fits. */
  onOpen?: () => void;
}

/**
 * "Sign in" in the top bar, or the signed-in person's name. Opens a card: the sign-in form with what signing in
 * allows, or the account menu (manage people for admins, change password, sign out).
 */
export function AccountControl({ user, onSignedIn, onSignedOut, onManagePeople, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const box = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!open) setChanging(false);
  }, [open]);

  if (user === undefined) return <span className="op-pill placeholder" aria-hidden="true" />;

  const toggle = () => {
    if (!open) onOpen?.();
    setOpen(!open);
  };

  return (
    <div className="op" ref={box} data-no-drag>
      <button type="button" className={user ? 'op-pill on' : 'op-pill'} onClick={toggle} aria-expanded={open} aria-haspopup="dialog">
        {user ? (
          <>
            <span className="avatar" aria-hidden="true">
              {initials(user.displayName)}
            </span>
            <span className="op-name">{user.displayName}</span>
          </>
        ) : (
          <>
            <Icon name="lock" size={14} /> Sign in
          </>
        )}
      </button>

      {open && (
        <div className="op-card" role="dialog" aria-label={user ? 'Your account' : 'Sign in'}>
          {!user ? (
            <SignInForm
              onSignedIn={(u) => {
                onSignedIn(u);
                setOpen(false);
              }}
            />
          ) : changing ? (
            <PasswordForm user={user} onDone={() => setChanging(false)} />
          ) : (
            <>
              <div className="account-head">
                <span className="avatar big" aria-hidden="true">
                  {initials(user.displayName)}
                </span>
                <div>
                  <p className="op-title">{user.displayName}</p>
                  <p className="hint">
                    {user.username} · {ROLE_LABEL[user.role]}
                  </p>
                </div>
              </div>
              <p>
                You can confirm and close fires, send units, book airspace and review reports.
                {user.role === 'admin' && ' As an admin you also decide who can sign in.'}
              </p>
              <div className="account-actions">
                {user.role === 'admin' && (
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      onManagePeople();
                      setOpen(false);
                    }}
                  >
                    Manage people
                  </button>
                )}
                <button type="button" className="button" onClick={() => setChanging(true)}>
                  Change password
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={async () => {
                    await auth.logout();
                    onSignedOut();
                    setOpen(false);
                  }}
                >
                  Sign out
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function SignInForm({ onSignedIn }: { onSignedIn: (user: SessionUser) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    const result = await auth.login(username.trim(), password);
    setBusy(false);
    if (result.ok) {
      onSignedIn(result.value.user);
    } else {
      setError(result.message);
      setPassword('');
    }
  };

  return (
    <>
      <p className="op-title">Sign in to act</p>
      <p>
        Everyone can look at this board. <strong>Dispatchers</strong> sign in to:
      </p>
      <ul className="op-list">
        <li>confirm a fire, mark it active, contained or closed</li>
        <li>send and release units, book airspace for aircraft</li>
        <li>read and review reports from the public</li>
      </ul>
      <form className="op-form" onSubmit={submit}>
        <label htmlFor="sign-in-name">Username</label>
        <input
          id="sign-in-name"
          className="field"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <label htmlFor="sign-in-password">Password</label>
        <input
          id="sign-in-password"
          className="field"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && (
          <p className="op-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="button primary" disabled={busy || !username.trim() || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="hint">No account? An admin of this board makes one for you.</p>
      </form>
    </>
  );
}

function PasswordForm({ user, onDone }: { user: SessionUser; onDone: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = next ? passwordProblem(next, user.username) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!current || !next || problem) return;
    setBusy(true);
    const result = await auth.changePassword(current, next);
    setBusy(false);
    if (result.ok) {
      setCurrent('');
      setNext('');
      setMessage({ ok: true, text: 'Password changed. You stay signed in here; other devices are signed out.' });
    } else {
      setMessage({ ok: false, text: result.message });
    }
  };

  return (
    <form className="op-form" onSubmit={submit}>
      <p className="op-title">Change your password</p>
      {/* Lets password managers know whose password this is. */}
      <input type="text" autoComplete="username" value={user.username} readOnly hidden />
      <label htmlFor="password-current">Current password</label>
      <input
        id="password-current"
        className="field"
        type="password"
        autoComplete="current-password"
        autoFocus
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
      />
      <label htmlFor="password-new">New password</label>
      <input
        id="password-new"
        className="field"
        type="password"
        autoComplete="new-password"
        value={next}
        onChange={(e) => setNext(e.target.value)}
        aria-describedby="password-rule"
      />
      <p id="password-rule" className={problem ? 'op-error' : 'hint'}>
        {problem ?? 'At least 10 characters. A few words in a row are easy to remember.'}
      </p>
      {message && (
        <p className={message.ok ? 'message ok' : 'message problem'} role={message.ok ? 'status' : 'alert'}>
          {message.text}
        </p>
      )}
      <div className="row">
        <button type="submit" className="button primary" disabled={busy || !current || !next || problem != null}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="button" onClick={onDone}>
          Back
        </button>
      </div>
    </form>
  );
}
