import { describe, expect, it } from 'vitest';
import { accountState, cleanUsername, initials, passwordProblem } from './account';
import type { Account } from './api';

describe('initials', () => {
  it('takes the first and last word', () => {
    expect(initials('Maria Kosta')).toBe('MK');
    expect(initials('  maria   de la kosta ')).toBe('MK');
  });
  it('works with one word and with Greek', () => {
    expect(initials('Administrator')).toBe('A');
    expect(initials('Νίκος Μ.')).toBe('ΝΜ');
    expect(initials('   ')).toBe('?');
  });
});

describe('cleanUsername', () => {
  it('lower-cases and trims like the server', () => {
    expect(cleanUsername('  Maria.K ')).toBe('maria.k');
  });
  it('refuses what the server refuses', () => {
    expect(cleanUsername('ab')).toBeNull();
    expect(cleanUsername('maria k')).toBeNull();
    expect(cleanUsername('μαρία')).toBeNull();
    expect(cleanUsername('a'.repeat(33))).toBeNull();
  });
});

describe('passwordProblem', () => {
  it('asks for length, not symbols', () => {
    expect(passwordProblem('correct horse battery', 'maria.k')).toBeNull();
    expect(passwordProblem('short', 'maria.k')).toMatch(/at least 10/);
  });
  it('refuses the username as the password', () => {
    expect(passwordProblem(' MARIA.KOSTA ', 'maria.kosta')).toMatch(/cannot be the username/);
  });
});

describe('accountState', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const account: Account = {
    id: 1,
    username: 'maria.k',
    displayName: 'Maria K.',
    role: 'user',
    createdAt: '2026-12-01T09:00:00Z',
    lastLoginAt: '2026-12-03T09:00:00Z',
    disabled: false,
  };
  it('says when they last signed in', () => {
    expect(accountState(account, now)).toBe('Signed in 3 h ago');
    expect(accountState({ ...account, lastLoginAt: null }, now)).toBe('Never signed in');
  });
  it('says when the account is off, first', () => {
    expect(accountState({ ...account, disabled: true }, now)).toBe('Switched off');
  });
});
