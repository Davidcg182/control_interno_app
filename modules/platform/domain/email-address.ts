import { err, ok, type Result } from '@app/kernel/result';

const maxLength = 254;
const shape = /^[^\s@]+@[^\s@]+$/;

// Normalized because an email is registered once on the whole platform.
export class EmailAddress {
  readonly value: string;

  private constructor(value: string) {
    this.value = value;
  }

  static parse(text: string): Result<EmailAddress, 'invalid_email'> {
    const value = text.trim().toLowerCase();
    if (value.length > maxLength || !shape.test(value)) return err('invalid_email');
    return ok(new EmailAddress(value));
  }
}
