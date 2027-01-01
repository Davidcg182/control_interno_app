import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { externalRels, makeDocx, tableXml } from '../test/make-docx.ts';
import { fillDocxTemplate, type FillImages } from './docx-renderer.ts';
import { createGotenbergPdfConverter } from './gotenberg-pdf-converter.ts';
import { readPdfLayout } from './pdf-layout-reader.ts';
import { drawStrokes } from './stroke-image.ts';

let container: StartedTestContainer;

// Runs inside the container, which has no other server at hand: a firewall of the host would keep
// the visits away and make the test pass for the wrong reason.
const listener = `use IO::Socket::INET; $| = 1;
my $s = IO::Socket::INET->new(LocalPort => 9000, Listen => 5) or die;
while (my $c = $s->accept) { print scalar <$c>; print $c "HTTP/1.0 404 x\\r\\n\\r\\n"; close $c }`;

// The image and the settings of compose.yaml.
beforeAll(async () => {
  container = await new GenericContainer('gotenberg/gotenberg:9.12.0')
    .withEnvironment({
      API_TIMEOUT: '60s',
      API_DISABLE_DOWNLOAD_FROM: 'true',
      CHROMIUM_DISABLE_ROUTES: 'true',
      PDF_DISABLE_ROUTES: 'true',
      WEBHOOK_DISABLE: 'true',
      LIBREOFFICE_DENY_PRIVATE_IPS: 'true',
      LIBREOFFICE_DENY_PUBLIC_IPS: 'true',
    })
    .withExposedPorts(3000)
    .withWaitStrategy(Wait.forHttp('/health', 3000).forStatusCode(200))
    .start();
}, 300_000);

afterAll(async () => {
  await container.stop();
});

const converter = () =>
  createGotenbergPdfConverter({
    url: `http://${container.getHost()}:${String(container.getMappedPort(3000))}`,
    timeoutMs: 60_000,
  });

describe('createGotenbergPdfConverter with a real Gotenberg', { timeout: 90_000 }, () => {
  it('turns a filled document into a PDF with its text (CA2)', async () => {
    const filled = await fillDocxTemplate(makeDocx(['Auditor líder: {leadAuditor}']), {
      leadAuditor: 'Ana Ruiz & Cía.',
    });
    if (!filled.ok) throw new Error(filled.error);

    const pdf = await converter().convert(filled.value);

    if (!pdf.ok) throw new Error(pdf.error);
    const layout = await readPdfLayout(pdf.value);
    if (!layout.ok) throw new Error(layout.error);
    expect(layout.value.pages.flatMap((page) => page.lines.map((line) => line.text))).toEqual([
      'Auditor líder: Ana Ruiz & Cía.',
    ]);
  });

  it('shows the signatures without pushing down what comes after them (F1-08, CA4)', async () => {
    const design = makeDocx([], {
      bodyXml: tableXml([
        ['{@lead}', '{@owner}'],
        ['AUDITOR', 'PROCESO'],
      ]),
    });
    const convert = async (images: FillImages) => {
      const filled = await fillDocxTemplate(design, {}, images);
      if (!filled.ok) throw new Error(filled.error);
      const pdf = await converter().convert(filled.value);
      if (!pdf.ok) throw new Error(pdf.error);
      const layout = await readPdfLayout(pdf.value);
      if (!layout.ok) throw new Error(layout.error);
      return {
        pictures:
          Buffer.from(pdf.value)
            .toString('latin1')
            .match(/\/Subtype\s*\/Image/g)?.length ?? 0,
        namesAt: layout.value.pages[0]?.lines[0]?.top ?? Infinity,
      };
    };
    const signature = (x: number) => ({
      png: drawStrokes([
        [
          [x, 20],
          [500, 180],
        ],
      ]),
      widthMm: 30,
      heightMm: 10,
    });

    const unsigned = await convert({});
    const signed = await convert({ lead: signature(20), owner: signature(90) });

    expect(unsigned.pictures).toBe(0);
    expect(signed.pictures).toBeGreaterThanOrEqual(2);
    expect(signed.namesAt).toBeLessThanOrEqual(unsigned.namesAt);
  });

  it('does not visit an image that a document links (CA9)', async () => {
    const url = 'http://127.0.0.1:9000/a.png';
    await container.exec(['sh', '-c', `perl -e '${listener}' >/tmp/visits 2>&1 &`]);
    const visits = async () =>
      (await container.exec(['cat', '/tmp/visits'])).output.match(/GET \/a\.png/g)?.length ?? 0;
    // Proof that a visit would be seen, or seeing none would mean nothing.
    await expect
      .poll(async () => {
        await container.exec(['curl', '--silent', '--max-time', '5', url]);
        return visits();
      })
      .toBeGreaterThan(0);
    const before = await visits();
    const picture = `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="900000" cy="900000"/><wp:docPr id="1" name="a"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="a"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:link="rId9"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="900000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
    const docx = makeDocx(['Texto'], {
      bodyXml: picture,
      extraFiles: { 'word/_rels/document.xml.rels': externalRels('image', url) },
    });

    expect((await converter().convert(docx)).ok).toBe(true);
    expect(await visits()).toBe(before);
  });
});
