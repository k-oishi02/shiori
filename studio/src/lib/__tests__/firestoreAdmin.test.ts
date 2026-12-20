import { describe, expect, it } from 'vitest';
import {
  computeAdminInviteDocId,
  computeEmailInboxGrantId,
  isValidEmail,
  normalizeEmail,
  randomToken,
} from '../firestoreAdmin';

describe('firestoreAdmin helpers', () => {
  it('generates exact 43-char base64url ledger tokens compatible with participant PWA', () => {
    const t1 = randomToken();
    const t2 = randomToken();
    expect(t1).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(t2).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(t1).not.toBe(t2);
  });

  it('normalizes and validates Gmail addresses properly', () => {
    expect(normalizeEmail('  User@Gmail.COM ')).toBe('user@gmail.com');
    expect(isValidEmail('user@gmail.com')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('')).toBe(false);
  });

  it('computes deterministic SHA-256 doc IDs for email inbox and admin invites', async () => {
    const a = await computeEmailInboxGrantId('User@Gmail.com');
    const b = await computeEmailInboxGrantId('user@gmail.com');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);

    const inv = await computeAdminInviteDocId('user@gmail.com');
    expect(inv).toMatch(/^[0-9a-f]{64}$/);
    expect(inv).not.toBe(a);
  });
});
