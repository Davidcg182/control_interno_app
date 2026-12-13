import { describe, expect, it } from 'vitest';
import { EmailAddress } from './email-address.ts';

describe('EmailAddress', () => {
  it('trims and lowercases, so one mailbox has one spelling', () => {
    const parsed = EmailAddress.parse('  Ana.Prueba@Itagui.GOV.co ');

    expect(parsed.ok && parsed.value.value).toBe('ana.prueba@itagui.gov.co');
  });

  it.each([
    ['empty', '   '],
    ['without @', 'ana.example.co'],
    ['with two @', 'ana@@example.co'],
    ['with a space inside', 'ana perez@example.co'],
    ['longer than 254 characters', `${'a'.repeat(250)}@x.co`],
  ])('rejects an address %s', (_case, text) => {
    expect(EmailAddress.parse(text)).toEqual({ ok: false, error: 'invalid_email' });
  });
});
