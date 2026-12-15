import { err, ok } from '@app/kernel/result';
import { createTransport } from 'nodemailer';
import type { Mailer } from '../application/index.ts';

export type SmtpSecurity = 'tls' | 'starttls' | 'none';

export interface SmtpMailerOptions {
  host: string;
  port: number;
  security: SmtpSecurity;
  auth?: { user: string; pass: string };
  from: string;
  timeoutMs: number;
}

// One adapter for Mailpit and Brevo: switching providers is configuration. The library defaults
// (2 min to connect, 10 min idle) would hold a request far too long, so every wait is bounded.
export function createSmtpMailer(options: SmtpMailerOptions): Mailer {
  const { host, port, security, auth, from, timeoutMs } = options;
  const transport = createTransport({
    host,
    port,
    secure: security === 'tls',
    requireTLS: security === 'starttls',
    ignoreTLS: security === 'none',
    ...(auth ? { auth } : {}),
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    logger: false,
  });
  return {
    send: async ({ to, subject, text }) => {
      try {
        await transport.sendMail({ from, to, subject, text });
        return ok(undefined);
      } catch (error) {
        // Only the reply code: the error text may echo the address or the server's banner.
        const code = (error as { responseCode?: unknown }).responseCode;
        return err(typeof code === 'number' && code >= 500 ? 'mail_rejected' : 'mail_unavailable');
      }
    },
  };
}
