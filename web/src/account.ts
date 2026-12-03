import { useCallback, useEffect, useRef, useState } from 'react';
import { type Account, type Role, type SessionUser, auth, whenSessionLost } from './api';
import { relativeTime } from './format';

/** Same rules as the server (AccountRules.cs), so a form can say what is wrong before sending. */
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 128;
const USERNAME = /^[a-z0-9._-]{3,32}$/;

export const ROLE_LABEL: Record<Role, string> = { user: 'Dispatcher', admin: 'Admin' };

/** "Nikos Marmaras" → "NM", "admin" → "A". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = Array.from(words[0])[0];
  const last = words.length > 1 ? Array.from(words[words.length - 1])[0] : '';
  return (first + last).toUpperCase();
}

/** The username as the server stores it, or null when it cannot be one. */
export function cleanUsername(text: string): string | null {
  const name = text.trim().toLowerCase();
  return USERNAME.test(name) ? name : null;
}

/** What is wrong with a new password, or null. */
export function passwordProblem(password: string, username: string): string | null {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters. A few words in a row are easy to remember.`;
  if (password.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`;
  if (password.trim().toLowerCase() === username.trim().toLowerCase()) return 'The password cannot be the username.';
  return null;
}

/** "Switched off", "Never signed in" or "Signed in 3 h ago". */
export function accountState(account: Account, now: number = Date.now()): string {
  if (account.disabled) return 'Switched off';
  if (!account.lastLoginAt) return 'Never signed in';
  return `Signed in ${relativeTime(account.lastLoginAt, now)}`;
}

/**
 * Who is signed in: undefined while asking, null when nobody. Asks again when the tab comes back into view, and
 * drops the session when an action is refused with 401 (it expired, or an admin changed the account).
 */
export function useSession(onLost?: () => void) {
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  const lost = useRef(onLost);
  lost.current = onLost;
  const signedIn = useRef(false);
  signedIn.current = user != null;

  const retry = useRef<number | undefined>(undefined);
  const refresh = useCallback(() => {
    window.clearTimeout(retry.current);
    auth
      .me()
      .then(setUser)
      .catch(() => {
        // Server asleep or unreachable: keep what we had (nobody, if we never knew) and ask again shortly,
        // so someone signed in is recognised once the free server has woken up.
        setUser((current) => current ?? null);
        retry.current = window.setTimeout(refresh, 15_000);
      });
  }, []);

  useEffect(() => {
    refresh();
    whenSessionLost(() => {
      if (signedIn.current) lost.current?.();
      setUser(null);
    });
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(retry.current);
      whenSessionLost(null);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  return { user, setUser, refresh };
}
