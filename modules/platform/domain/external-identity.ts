import { err, ok, type Result } from '@app/kernel/result';

export class ExternalIdentity {
  readonly issuer: string;
  readonly subject: string;

  private constructor(issuer: string, subject: string) {
    this.issuer = issuer;
    this.subject = subject;
  }

  static create(input: {
    issuer: string;
    subject: string;
  }): Result<ExternalIdentity, 'malformed_identity'> {
    if (input.issuer.trim() === '' || input.subject.trim() === '') return err('malformed_identity');
    return ok(new ExternalIdentity(input.issuer, input.subject));
  }
}
