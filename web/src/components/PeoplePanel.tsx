import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ROLE_LABEL, accountState, cleanUsername, initials, passwordProblem } from '../account';
import { type Account, type AccountChanges, type Role, type SessionUser, people } from '../api';
import { useNow } from '../usePolling';
import { Icon } from './Icon';

interface Props {
  me: SessionUser;
  onBack: () => void;
}

type Message = { ok: boolean; text: string } | null;

/** Admins: who can sign in, adding people, and changing or switching off accounts. */
export function PeoplePanel({ me, onBack }: Props) {
  const now = useNow(60_000);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [message, setMessage] = useState<Message>(null);

  const load = useCallback(async () => {
    const result = await people.list();
    if (result.ok) {
      setAccounts(result.value);
      setProblem(null);
    } else {
      setProblem(result.message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const replace = (updated: Account) => setAccounts((list) => list?.map((a) => (a.id === updated.id ? updated : a)) ?? null);
  const active = accounts?.filter((a) => !a.disabled).length ?? 0;

  return (
    <article className="detail people" aria-labelledby="people-title">
      <button type="button" className="back" onClick={onBack}>
        <Icon name="back" size={16} /> Back to the board
      </button>

      <header className="detail-head">
        <p className="eyebrow">
          <span className="status-word">Admin</span>
          {accounts && <span> · {active === 1 ? '1 active account' : `${active} active accounts`}</span>}
        </p>
        <h2 id="people-title">People</h2>
        <p className="meta">
          Who can sign in. <strong>Dispatchers</strong> act on fires, units, airspace and reports; <strong>admins</strong> also
          manage this list. Anyone can look at the board without an account.
        </p>
      </header>

      {adding ? (
        <NewPersonForm
          onCancel={() => setAdding(false)}
          onAdded={(account) => {
            setAdding(false);
            setAccounts((list) => [account, ...(list ?? [])]);
            setMessage({ ok: true, text: `${account.displayName} can sign in now as “${account.username}”. Give them the password in person.` });
          }}
        />
      ) : (
        <div className="actions-row">
          <button
            type="button"
            className="button primary"
            onClick={() => {
              setAdding(true);
              setEditing(null);
              setMessage(null);
            }}
          >
            Add a person
          </button>
        </div>
      )}

      {message && (
        <p className={message.ok ? 'message ok' : 'message problem'} role={message.ok ? 'status' : 'alert'}>
          {message.text}
        </p>
      )}
      {problem && (
        <p className="message problem" role="alert">
          {problem}
        </p>
      )}
      {accounts === null && !problem && <p className="hint">Loading…</p>}

      {accounts && (
        <ul className="people-list">
          {accounts.map((a) => (
            <PersonRow
              key={a.id}
              account={a}
              isMe={a.id === me.id}
              now={now}
              open={editing === a.id}
              onToggle={() => {
                setEditing(editing === a.id ? null : a.id);
                setAdding(false);
                setMessage(null);
              }}
              onChanged={replace}
            />
          ))}
        </ul>
      )}
    </article>
  );
}

function PersonRow({
  account: a,
  isMe,
  now,
  open,
  onToggle,
  onChanged,
}: {
  account: Account;
  isMe: boolean;
  now: number;
  open: boolean;
  onToggle: () => void;
  onChanged: (account: Account) => void;
}) {
  return (
    <li className={a.disabled ? 'person off' : 'person'}>
      <div className="person-row">
        <span className={a.role === 'admin' ? 'avatar admin' : 'avatar'} aria-hidden="true">
          {initials(a.displayName)}
        </span>
        <div className="person-main">
          <span className="person-name">
            {a.displayName}
            {isMe && <span className="person-you"> (you)</span>}
          </span>
          <span className="person-meta">
            {a.username} · {ROLE_LABEL[a.role]} · {accountState(a, now)}
          </span>
        </div>
        <button type="button" className="button small" onClick={onToggle} aria-expanded={open}>
          {open ? 'Close' : 'Edit'}
        </button>
      </div>
      {open && <PersonEditor account={a} isMe={isMe} onChanged={onChanged} />}
    </li>
  );
}

function PersonEditor({ account: a, isMe, onChanged }: { account: Account; isMe: boolean; onChanged: (account: Account) => void }) {
  const [name, setName] = useState(a.displayName);
  const [role, setRole] = useState<Role>(a.role);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const passwordIssue = password ? passwordProblem(password, a.username) : null;

  const apply = async (changes: AccountChanges, done: string) => {
    setBusy(true);
    const result = await people.change(a.id, changes);
    setBusy(false);
    if (result.ok) {
      onChanged(result.value);
      setMessage({ ok: true, text: done });
    } else {
      setMessage({ ok: false, text: result.message });
    }
  };

  const saveDetails = (e: FormEvent) => {
    e.preventDefault();
    const changes: AccountChanges = {};
    if (name.trim() !== a.displayName) changes.displayName = name.trim();
    if (role !== a.role) changes.role = role;
    if (Object.keys(changes).length === 0) return;
    void apply(changes, changes.role ? `Saved. ${a.displayName} signs in again to use the new role.` : 'Saved.');
  };

  const setNewPassword = (e: FormEvent) => {
    e.preventDefault();
    if (!password || passwordIssue) return;
    void apply({ newPassword: password }, 'Password set. Their other sessions have ended; give them the new password in person.').then(
      () => setPassword(''),
    );
  };

  const unchanged = name.trim() === a.displayName && role === a.role;

  return (
    <div className="person-edit">
      <form className="op-form" onSubmit={saveDetails}>
        <label htmlFor={`name-${a.id}`}>Name shown in the log</label>
        <input id={`name-${a.id}`} className="field" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <label htmlFor={`role-${a.id}`}>Role</label>
        <select id={`role-${a.id}`} className="field" value={role} disabled={isMe} onChange={(e) => setRole(e.target.value as Role)}>
          <option value="user">Dispatcher</option>
          <option value="admin">Admin</option>
        </select>
        {isMe && <p className="hint">You cannot take away your own admin role; another admin can.</p>}
        <div className="row">
          <button type="submit" className="button" disabled={busy || unchanged || !name.trim()}>
            Save
          </button>
        </div>
      </form>

      {!isMe && (
        <form className="op-form" onSubmit={setNewPassword}>
          <label htmlFor={`password-${a.id}`}>New password</label>
          <input type="text" autoComplete="username" value={a.username} readOnly hidden />
          <div className="op-input">
            <input
              id={`password-${a.id}`}
              className="field"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="submit" className="button" disabled={busy || !password || passwordIssue != null}>
              Set
            </button>
          </div>
          <p className={passwordIssue ? 'op-error' : 'hint'}>{passwordIssue ?? 'For someone who forgot theirs. At least 10 characters.'}</p>
        </form>
      )}

      {!isMe && (
        <div className="person-switch">
          <p className="hint">
            {a.disabled
              ? 'Switched off: cannot sign in. Their name stays in the fire logs.'
              : 'Switching off signs them out within two minutes. Their name stays in the fire logs.'}
          </p>
          <button
            type="button"
            className={a.disabled ? 'button' : 'button danger'}
            disabled={busy}
            onClick={() => apply({ disabled: !a.disabled }, a.disabled ? 'Switched on. They can sign in again.' : 'Switched off.')}
          >
            {a.disabled ? 'Switch on' : 'Switch off'}
          </button>
        </div>
      )}

      {message && (
        <p className={message.ok ? 'message ok' : 'message problem'} role={message.ok ? 'status' : 'alert'}>
          {message.text}
        </p>
      )}
    </div>
  );
}

function NewPersonForm({ onAdded, onCancel }: { onAdded: (account: Account) => void; onCancel: () => void }) {
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const name = cleanUsername(username);
  const usernameIssue = username && !name ? '3 to 32 characters: letters a–z, digits, dot, underscore or hyphen.' : null;
  const passwordIssue = password ? passwordProblem(password, username) : null;
  const ready = displayName.trim() && name && password && !passwordIssue;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    const result = await people.add({ username: name!, displayName: displayName.trim(), role, password });
    setBusy(false);
    if (result.ok) onAdded(result.value);
    else setProblem(result.message);
  };

  return (
    <form className="op-form person-new" onSubmit={submit} aria-label="Add a person">
      <p className="op-title">Add a person</p>
      <label htmlFor="new-name">Name shown in the log</label>
      <input
        id="new-name"
        className="field"
        autoFocus
        maxLength={40}
        placeholder="For example: Maria K."
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
      />
      <label htmlFor="new-username">Username</label>
      <input
        id="new-username"
        className="field"
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        placeholder="maria.k"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
      />
      {usernameIssue && <p className="op-error">{usernameIssue}</p>}
      <label htmlFor="new-role">Role</label>
      <select id="new-role" className="field" value={role} onChange={(e) => setRole(e.target.value as Role)}>
        <option value="user">Dispatcher</option>
        <option value="admin">Admin (also manages people)</option>
      </select>
      <label htmlFor="new-password">First password</label>
      <input
        id="new-password"
        className="field"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <p className={passwordIssue ? 'op-error' : 'hint'}>
        {passwordIssue ?? 'At least 10 characters. They can change it from their account menu.'}
      </p>
      {problem && (
        <p className="message problem" role="alert">
          {problem}
        </p>
      )}
      <div className="row">
        <button type="submit" className="button primary" disabled={busy || !ready}>
          {busy ? 'Adding…' : 'Add'}
        </button>
        <button type="button" className="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
