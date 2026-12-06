import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createDatabase, type Database } from '@app/database/client';
import type { RegisterFormTemplateVersionResult } from '@app/platform/application';
import { formSchemaInputSchema } from '@app/platform/contracts';
import type { ObjectStorage } from '@app/storage/object-storage';
import { createS3ObjectStorage } from '@app/storage/s3';
import { composeFormTemplates } from '../src/composition-root.ts';
import { loadObjectStorageConfig } from '../src/config.ts';

const usage =
  'pnpm form-template:register --entity <uuid> --code FO-EM-05 --form-version 02 ' +
  '--title "<title>" --effective-from YYYY-MM-DD --design <file.docx> --schema <file.json>';

const options = {
  entity: { type: 'string' },
  code: { type: 'string' },
  'form-version': { type: 'string' },
  title: { type: 'string' },
  'effective-from': { type: 'string' },
  design: { type: 'string' },
  schema: { type: 'string' },
} as const;

function required(
  values: Partial<Record<keyof typeof options, string>>,
  name: keyof typeof options,
) {
  const value = values[name];
  if (value === undefined) throw new Error(`Missing --${name}. Usage: ${usage}`);
  return value;
}

const describeFailure = (result: Exclude<RegisterFormTemplateVersionResult, { ok: true }>) => {
  if (result.error === 'design_mismatch') {
    return result.mismatches.map((m) =>
      m.type === 'kind_mismatch'
        ? `  ${m.type} ${m.path} (schema: ${m.expected}, design: ${m.found})`
        : `  ${m.type} ${m.path}`,
    );
  }
  if (result.error === 'invalid_template_syntax') {
    return result.issues.map((issue) => `  ${issue.id}${issue.tag ? ` ${issue.tag}` : ''}`);
  }
  return [];
};

// Exit codes: 0 registered, 1 rejected by a rule (the operator fixes the design or the data),
// 2 the schema file is not a form schema.
export async function runRegisterFormTemplate(
  argv: readonly string[],
  deps: { db: Database; objectStorage: ObjectStorage },
): Promise<{ exitCode: number; lines: string[] }> {
  const { values } = parseArgs({ args: [...argv], options, strict: true });
  const schema = formSchemaInputSchema.safeParse(
    JSON.parse(await readFile(required(values, 'schema'), 'utf8')),
  );
  if (!schema.success) {
    return {
      exitCode: 2,
      lines: [
        'Invalid schema file:',
        ...schema.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`),
      ],
    };
  }
  const code = required(values, 'code');
  const formVersion = required(values, 'form-version');
  const effectiveFrom = required(values, 'effective-from');
  const result = await composeFormTemplates(
    deps.db,
    deps.objectStorage,
  ).registerFormTemplateVersion({
    entityId: required(values, 'entity'),
    code,
    formVersion,
    title: required(values, 'title'),
    effectiveFrom,
    schema: schema.data,
    design: new Uint8Array(await readFile(required(values, 'design'))),
  });
  if (!result.ok) {
    return { exitCode: 1, lines: [`Rejected: ${result.error}`, ...describeFailure(result)] };
  }
  const { versionId, sha256, sizeBytes } = result.value;
  return {
    exitCode: 0,
    lines: [
      `Registered ${code} version ${formVersion}, effective ${effectiveFrom}: ${versionId}`,
      `SHA-256 ${sha256} (${String(sizeBytes)} bytes)`,
    ],
  };
}

if (import.meta.main) {
  const config = loadObjectStorageConfig(process.env);
  const { db, close } = createDatabase(config.databaseUrl, { maxConnections: 1 });
  try {
    const outcome = await runRegisterFormTemplate(process.argv.slice(2), {
      db,
      objectStorage: createS3ObjectStorage(config.objectStorage),
    });
    for (const line of outcome.lines) console.log(line);
    process.exitCode = outcome.exitCode;
  } finally {
    await close();
  }
}
