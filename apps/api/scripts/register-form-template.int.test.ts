import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { makeDocx } from '@app/documents/testing';
import { testObjectStorage } from '@app/storage/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { composePlatform, noMail } from '../src/composition-root.ts';
import { runRegisterFormTemplate } from './register-form-template.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const objectStorage = testObjectStorage();
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

afterAll(async () => {
  await close();
  await owner.end();
});

const schema = {
  fields: [
    { name: 'auditTitle', kind: 'text', label: 'Título' },
    { name: 'findings', kind: 'list', fields: [{ name: 'title', kind: 'text' }] },
  ],
};

async function prepare(paragraphs: string[]) {
  const entityId = newEntityId();
  const provisioned = await composePlatform(db, noMail).provisionEntity({
    name: 'Alcaldía',
    entityId,
  });
  if (!provisioned.ok) throw new Error(provisioned.error);
  const dir = await mkdtemp(join(tmpdir(), 'form-template-'));
  const design = makeDocx(paragraphs);
  await writeFile(join(dir, 'design.docx'), design);
  await writeFile(join(dir, 'schema.json'), JSON.stringify(schema));
  const argv = [
    ...['--entity', entityId, '--code', 'FO-EM-05', '--form-version', '02'],
    ...['--title', 'Informe de auditoría', '--effective-from', '2024-09-09'],
    ...['--design', join(dir, 'design.docx'), '--schema', join(dir, 'schema.json')],
  ];
  return { entityId, design, argv };
}

const rowsOf = async (entityId: string) => {
  const { rows } = await owner.query<{
    id: string;
    code: string;
    form_version: string;
    title: string;
    effective_from: string;
    schema: unknown;
    design_object_key: string;
    design_sha256: string;
    design_size_bytes: number;
  }>(
    `select id, code, form_version, title, effective_from::text, schema, design_object_key,
            design_sha256, design_size_bytes
       from form_template_versions where entity_id = $1`,
    [entityId],
  );
  return rows;
};

describe('pnpm form-template:register', () => {
  it('registers a matching design: one row and the object, both with the same SHA-256', async () => {
    const { entityId, design, argv } = await prepare([
      'Informe: {auditTitle}',
      '{#findings}{title}{/findings}',
    ]);

    const outcome = await runRegisterFormTemplate(argv, { db, objectStorage });

    expect(outcome.exitCode).toBe(0);
    const [row, ...others] = await rowsOf(entityId);
    expect(others).toEqual([]);
    expect(row).toEqual({
      id: expect.any(String) as unknown,
      code: 'FO-EM-05',
      form_version: '02',
      title: 'Informe de auditoría',
      effective_from: '2024-09-09',
      schema,
      design_object_key: `entities/${entityId}/form-templates/${row?.id ?? ''}.docx`,
      design_sha256: sha256(design),
      design_size_bytes: design.byteLength,
    });
    const stored = await objectStorage.get(row?.design_object_key ?? '');
    expect(sha256(stored ?? new Uint8Array())).toBe(row?.design_sha256);
    expect(outcome.lines).toEqual([
      `Registered FO-EM-05 version 02, effective 2024-09-09: ${row?.id ?? ''}`,
      `SHA-256 ${sha256(design)} (${String(design.byteLength)} bytes)`,
    ]);
  });

  it('rejects a design that does not match the schema, listing every mismatch, with no row', async () => {
    const { entityId, argv } = await prepare(['{@auditTitle}', '{signature}']);

    const outcome = await runRegisterFormTemplate(argv, { db, objectStorage });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.lines).toEqual([
      'Rejected: design_mismatch',
      '  kind_mismatch auditTitle (schema: text, design: raw_xml)',
      '  unknown_tag signature',
      '  unused_field findings',
    ]);
    expect(await rowsOf(entityId)).toEqual([]);
  });

  it('rejects broken template syntax with the docxtemplater ids, with no row', async () => {
    const { entityId, argv } = await prepare(['{auditTitle}', '{#findings}{title}']);

    const outcome = await runRegisterFormTemplate(argv, { db, objectStorage });

    expect(outcome).toEqual({
      exitCode: 1,
      lines: ['Rejected: invalid_template_syntax', '  unclosed_loop findings'],
    });
    expect(await rowsOf(entityId)).toEqual([]);
  });

  it('rejects a schema file that is not a form schema before touching anything', async () => {
    const { entityId, argv } = await prepare(['{auditTitle}']);
    const dir = await mkdtemp(join(tmpdir(), 'form-template-'));
    await writeFile(join(dir, 'schema.json'), JSON.stringify({ fields: [{ name: 'x' }] }));
    const withBadSchema = [...argv.slice(0, -1), join(dir, 'schema.json')];

    const outcome = await runRegisterFormTemplate(withBadSchema, { db, objectStorage });

    expect(outcome.exitCode).toBe(2);
    expect(outcome.lines[0]).toBe('Invalid schema file:');
    expect(outcome.lines.slice(1)).toContain(
      '  fields.0.kind: Invalid option: expected one of "text"|"condition"|"list"|"photos"',
    );
    expect(await rowsOf(entityId)).toEqual([]);
  });
});
