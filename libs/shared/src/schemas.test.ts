import { describe, expect, it } from 'vitest';
import {
  addPasskeySchema, changePasswordSchema, contactInputSchema, deletePasskeySchema, invoiceInputSchema, passkeyNameSchema,
  passkeyProofOptionsSchema, passkeyProofSchema, passkeyResponseSchema, registerSchema, renamePasskeySchema, sendEmailSchema,
} from './schemas';

describe('registerSchema', () => {
  it('accepts valid, rejects short password and short username', () => {
    expect(registerSchema.safeParse({ username: 'jozef', password: '12345678' }).success).toBe(true);
    expect(registerSchema.safeParse({ username: 'jozef', password: '1234' }).success).toBe(false);
    expect(registerSchema.safeParse({ username: 'a', password: '12345678' }).success).toBe(false);
  });
});

describe('contactInputSchema', () => {
  it('requires companyName, defaults country and ccEmails', () => {
    const r = contactInputSchema.parse({ companyName: 'Test s.r.o.' });
    expect(r.country).toBe('Slovensko');
    expect(r.ccEmails).toEqual([]);
    expect(contactInputSchema.safeParse({}).success).toBe(false);
  });
  it('rejects invalid email in ccEmails', () => {
    expect(
      contactInputSchema.safeParse({ companyName: 'X', ccEmails: ['not-an-email'] }).success,
    ).toBe(false);
  });
});

describe('invoiceInputSchema', () => {
  const valid = {
    number: '20260001',
    customerName: 'Test s.r.o.',
    issueDate: '2026-01-10',
    dueDate: '2026-01-24',
    deliveryDate: '2026-01-10',
    items: [{ description: 'Práce', quantity: 1, unitPrice: 100, vatRate: 0 }],
  };
  it('accepts minimal valid invoice, fills defaults', () => {
    const r = invoiceInputSchema.parse(valid);
    expect(r.currency).toBe('EUR');
    expect(r.items[0].unit).toBe('ks');
  });
  it('rejects empty items and bad date format', () => {
    expect(invoiceInputSchema.safeParse({ ...valid, items: [] }).success).toBe(false);
    expect(invoiceInputSchema.safeParse({ ...valid, issueDate: '10.1.2026' }).success).toBe(false);
  });
});

describe('sendEmailSchema', () => {
  it('requires uuid id, subject, body', () => {
    expect(
      sendEmailSchema.safeParse({ id: 'not-uuid', subject: 'x', body: 'y' }).success,
    ).toBe(false);
  });
});

describe('changePasswordSchema', () => {
  it('accepts valid current + new password', () => {
    expect(
      changePasswordSchema.safeParse({ currentPassword: 'old-password', newPassword: 'new-password123' }).success,
    ).toBe(true);
  });
  it('rejects short newPassword', () => {
    expect(
      changePasswordSchema.safeParse({ currentPassword: 'old-password', newPassword: 'short' }).success,
    ).toBe(false);
  });
  it('rejects empty currentPassword', () => {
    expect(
      changePasswordSchema.safeParse({ currentPassword: '', newPassword: 'new-password123' }).success,
    ).toBe(false);
  });
});

describe('passkey schemas', () => {
  const id = '3f0c1d52-8f0e-4b5f-9d55-0f5b0c3c2a11';
  const response = { id: 'abc', rawId: 'abc', type: 'public-key', response: { clientDataJSON: 'e30' } };

  it('trims a name and refuses an empty one and one over 60 characters', () => {
    expect(passkeyNameSchema.parse('  Laptop ')).toBe('Laptop');
    expect(passkeyNameSchema.safeParse('   ').error?.issues[0].message).toBe('Zadajte názov passkey');
    expect(passkeyNameSchema.safeParse('x'.repeat(60)).success).toBe(true);
    expect(passkeyNameSchema.safeParse('x'.repeat(61)).error?.issues[0].message).toBe('Názov môže mať najviac 60 znakov');
    expect(passkeyNameSchema.safeParse(`a${String.fromCharCode(0)}b`).success).toBe(false);
    expect(addPasskeySchema.safeParse({ name: '   ', response }).success).toBe(false);
    expect(renamePasskeySchema.safeParse({ id, name: '   ' }).success).toBe(false);
  });

  it('keeps unknown fields of a browser response and refuses a malformed one', () => {
    expect(passkeyResponseSchema.parse({ ...response, authenticatorAttachment: 'platform' })).toEqual({
      ...response, authenticatorAttachment: 'platform', clientExtensionResults: {},
    });
    expect(passkeyResponseSchema.safeParse({ ...response, type: 'password' }).success).toBe(false);
    expect(passkeyResponseSchema.safeParse({ ...response, id: '' }).success).toBe(false);
    // Not base64url; the database would fail on a NUL character.
    expect(passkeyResponseSchema.safeParse({ ...response, id: `a${String.fromCharCode(0)}` }).success).toBe(false);
    expect(passkeyResponseSchema.safeParse({ ...response, rawId: 'a+b/c=' }).success).toBe(false);
    expect(passkeyResponseSchema.safeParse({ ...response, rawId: 'x'.repeat(1025) }).success).toBe(false);
  });

  it('a proof is a password or a passkey response and names its type', () => {
    expect(passkeyProofSchema.safeParse({ type: 'password', password: 'password123' }).success).toBe(true);
    expect(passkeyProofSchema.safeParse({ type: 'passkey', response }).success).toBe(true);
    expect(passkeyProofSchema.safeParse({ password: 'password123' }).success).toBe(false);
    expect(passkeyProofSchema.safeParse({ type: 'password', password: '' }).success).toBe(false);
    expect(deletePasskeySchema.safeParse({ id }).success).toBe(false);
  });

  it('proof options for a delete name the passkey', () => {
    expect(passkeyProofOptionsSchema.safeParse({ action: 'add' }).success).toBe(true);
    expect(passkeyProofOptionsSchema.safeParse({ action: 'delete', id }).success).toBe(true);
    expect(passkeyProofOptionsSchema.safeParse({ action: 'delete' }).success).toBe(false);
    expect(passkeyProofOptionsSchema.safeParse({ action: 'delete', id: 'nope' }).success).toBe(false);
  });
});
