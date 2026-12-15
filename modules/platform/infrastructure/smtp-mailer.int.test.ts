import { createServer, type Server } from 'node:net';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSmtpMailer, type SmtpMailerOptions } from './smtp-mailer.ts';

// Same image as compose.yaml.
const image = 'axllent/mailpit:v1.35.1';
let mailpit: StartedTestContainer;
const servers: Server[] = [];

beforeAll(async () => {
  mailpit = await new GenericContainer(image)
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp('/livez', 8025))
    .start();
}, 120_000);

afterAll(async () => {
  for (const server of servers) server.close();
  await mailpit.stop();
});

const options = (overrides: Partial<SmtpMailerOptions> = {}): SmtpMailerOptions => ({
  host: '127.0.0.1',
  port: mailpit.getMappedPort(1025),
  security: 'none',
  from: 'no-reply@control-interno.test',
  timeoutMs: 1000,
  ...overrides,
});

const mailpitApi = (path: string) =>
  `http://${mailpit.getHost()}:${String(mailpit.getMappedPort(8025))}/api/v1${path}`;

// A local SMTP server that follows a script: each received line gets the next answer.
async function scriptedServer(greeting: string | null, answers: Record<string, string>) {
  const server = createServer((socket) => {
    if (greeting !== null) socket.write(`${greeting}\r\n`);
    socket.on('data', (data) => {
      for (const line of data.toString().split('\r\n').filter(Boolean)) {
        const verb = line.split(/[ :]/)[0]?.toUpperCase() ?? '';
        socket.write(`${answers[verb] ?? '250 OK'}\r\n`);
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

describe('SmtpMailer', () => {
  it('delivers a plain text email with its subject, accents included', async () => {
    const mailer = createSmtpMailer(options());
    const to = `luis-${String(Date.now())}@itagui.gov.co`;

    const sent = await mailer.send({
      to,
      subject: 'Invitación a Control Interno',
      text: 'Regístrate con este mismo correo.',
    });

    expect(sent).toEqual({ ok: true, value: undefined });
    const search = (await (
      await fetch(mailpitApi(`/search?query=${encodeURIComponent(`to:${to}`)}`))
    ).json()) as { messages: { ID: string; Subject: string }[] };
    expect(search.messages.map((m) => m.Subject)).toEqual(['Invitación a Control Interno']);
    const message = (await (
      await fetch(mailpitApi(`/message/${search.messages[0]?.ID ?? ''}`))
    ).json()) as { Text: string; HTML: string; From: { Address: string } };
    expect(message.Text.trim()).toBe('Regístrate con este mismo correo.');
    expect(message.HTML).toBe('');
    expect(message.From.Address).toBe('no-reply@control-interno.test');
  });

  it('answers mail_unavailable when nothing listens', async () => {
    const closedPort = await scriptedServer(null, {});
    servers.pop()?.close();

    const sent = await createSmtpMailer(options({ port: closedPort })).send({
      to: 'luis@itagui.gov.co',
      subject: 's',
      text: 't',
    });

    expect(sent).toEqual({ ok: false, error: 'mail_unavailable' });
  });

  it('gives up on a server that never answers within the timeout', async () => {
    const mute = await scriptedServer(null, {});
    const started = Date.now();

    const sent = await createSmtpMailer(options({ port: mute, timeoutMs: 300 })).send({
      to: 'luis@itagui.gov.co',
      subject: 's',
      text: 't',
    });

    expect(sent).toEqual({ ok: false, error: 'mail_unavailable' });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('answers mail_rejected when the server refuses the recipient', async () => {
    const refusing = await scriptedServer('220 test ESMTP', {
      EHLO: '250 test',
      RCPT: '550 5.1.1 No such user',
    });

    const sent = await createSmtpMailer(options({ port: refusing })).send({
      to: 'nadie@itagui.gov.co',
      subject: 's',
      text: 't',
    });

    expect(sent).toEqual({ ok: false, error: 'mail_rejected' });
  });
});
