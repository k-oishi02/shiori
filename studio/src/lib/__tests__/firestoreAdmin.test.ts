// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  buildAccessSecret,
  computeAdminInviteDocId,
  computeEmailInboxGrantId,
  generateRandomPasscode,
  isValidEmail,
  isValidPasscode,
  normalizeEmail,
  normalizePasscode,
  participantJoinUrl,
  randomToken,
  splitAccessSecret,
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

  it('normalizes, validates, and randomly generates passcodes', () => {
    expect(normalizePasscode('  48 29:abc ')).toBe('4829abc');
    expect(normalizePasscode('12345678901234567890')).toHaveLength(16);
    expect(isValidPasscode('123')).toBe(false);
    expect(isValidPasscode('4829')).toBe(true);
    expect(isValidPasscode('tabi-2026')).toBe(true);
    expect(isValidPasscode('12:3')).toBe(false);

    const pin = generateRandomPasscode(4);
    expect(pin).toMatch(/^\d{4}$/);
    const longPin = generateRandomPasscode(8);
    expect(longPin).toMatch(/^\d{8}$/);
  });

  it('builds and splits accessId:passcode secrets cleanly', () => {
    expect(buildAccessSecret('abcd-2345-efgh', '4829')).toBe('ABCD2345EFGH:4829');
    expect(buildAccessSecret('abcd-2345-efgh', '')).toBe('ABCD2345EFGH');

    expect(splitAccessSecret('ABCD2345EFGH:4829')).toEqual({
      accessId: 'ABCD2345EFGH',
      passcode: '4829',
    });
    expect(splitAccessSecret('abcd-2345-efgh')).toEqual({
      accessId: 'ABCD2345EFGH',
      passcode: '',
    });
  });

  it('never leaks passcodes inside participantJoinUrl and marks locked links with &lock=1', () => {
    const unlocked = participantJoinUrl('ABCD2345EFGH', false);
    expect(unlocked).toContain('#join=ABCD2345EFGH');
    expect(unlocked).not.toContain('lock=1');

    const locked = participantJoinUrl('ABCD2345EFGH:4829', true);
    expect(locked).toContain('#join=ABCD2345EFGH&lock=1');
    expect(locked).not.toContain('4829');
  });
});
