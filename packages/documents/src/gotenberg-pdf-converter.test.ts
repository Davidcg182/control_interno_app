import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createGotenbergPdfConverter } from './gotenberg-pdf-converter.ts';

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close();
    server.closeAllConnections();
  }
});

async function gotenbergThat(answers: RequestListener, timeoutMs = 2000) {
  const server = createServer(answers);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return createGotenbergPdfConverter({ url: `http://127.0.0.1:${String(port)}`, timeoutMs });
}

const docx = new TextEncoder().encode('docx bytes');
const unavailable = { ok: false, error: 'unavailable' };

describe('createGotenbergPdfConverter', () => {
  it('sends the document under a fixed name and gives the PDF back', async () => {
    let received:
      { method?: string | undefined; url?: string | undefined; form: FormData } | undefined;
    const converter = await gotenbergThat((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const type = request.headers['content-type'] ?? '';
        void new Response(Buffer.concat(chunks), { headers: { 'content-type': type } })
          .formData()
          .then((form) => {
            received = { method: request.method, url: request.url, form };
            response.end('%PDF-1.7 converted');
          });
      });
    });

    const converted = await converter.convert(docx);

    expect(converted.ok && new TextDecoder().decode(converted.value)).toBe('%PDF-1.7 converted');
    expect(received).toMatchObject({ method: 'POST', url: '/forms/libreoffice/convert' });
    const file = received?.form.get('files') as File;
    expect(file.name).toBe('document.docx');
    expect(await file.text()).toBe('docx bytes');
    expect(received?.form.get('nativeQuality')).toBe('75');
    expect(received?.form.get('nativeReduceImageResolution')).toBe('true');
    expect(received?.form.get('nativeMaxImageResolution')).toBe('150');
  });

  it.each([400, 503])('answers unavailable to a %i', async (status) => {
    const converter = await gotenbergThat((_request, response) => {
      response.writeHead(status).end('%PDF-1.7 not really');
    });

    expect(await converter.convert(docx)).toEqual(unavailable);
  });

  it('answers unavailable to a body that is not a PDF', async () => {
    const converter = await gotenbergThat((_request, response) => response.end('<html>'));

    expect(await converter.convert(docx)).toEqual(unavailable);
  });

  it('answers unavailable to a redirect, without following it', async () => {
    const visited: (string | undefined)[] = [];
    const converter = await gotenbergThat((request, response) => {
      visited.push(request.url);
      response.writeHead(307, { location: '/elsewhere' }).end();
    });

    expect(await converter.convert(docx)).toEqual(unavailable);
    expect(visited).toEqual(['/forms/libreoffice/convert']);
  });

  it.each([
    ['answers nothing', () => undefined],
    [
      'stops halfway through the PDF',
      (_request, response) => {
        response.write('%PDF-1.7');
      },
    ],
  ] satisfies [string, RequestListener][])(
    'answers unavailable when the server %s in time',
    async (_case, answers) => {
      const converter = await gotenbergThat(answers, 100);

      expect(await converter.convert(docx)).toEqual(unavailable);
    },
  );

  it('answers unavailable when nobody listens', async () => {
    const converter = createGotenbergPdfConverter({ url: 'http://127.0.0.1:1', timeoutMs: 1000 });

    expect(await converter.convert(docx)).toEqual(unavailable);
  });
});
