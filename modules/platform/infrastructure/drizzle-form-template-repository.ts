import { type Database, withEntityContext } from '@app/database/client';
import { err, ok } from '@app/kernel/result';
import { and, desc, eq, lte } from 'drizzle-orm';
import type { FormTemplateRepository } from '../application/index.ts';
import { formTemplateVersions } from './platform.schema.ts';
import { isUniqueViolation } from './postgres-errors.ts';

export function createDrizzleFormTemplateRepository(db: Database): FormTemplateRepository {
  return {
    save: async (version) => {
      try {
        await withEntityContext(db, version.entityId, (tx) =>
          tx
            .insert(formTemplateVersions)
            .values({
              id: version.id,
              entityId: version.entityId,
              code: version.code,
              formVersion: version.formVersion,
              title: version.title,
              effectiveFrom: version.effectiveFrom,
              schema: { fields: version.schema.fields },
              designObjectKey: version.design.objectKey,
              designSha256: version.design.sha256,
              designSizeBytes: version.design.sizeBytes,
            })
            .onConflictDoNothing({ target: formTemplateVersions.id }),
        );
        return ok(undefined);
      } catch (error) {
        if (isUniqueViolation(error, 'form_template_versions_code_version_unique')) {
          return err('duplicate_version');
        }
        if (isUniqueViolation(error, 'form_template_versions_code_effective_unique')) {
          return err('duplicate_effective_date');
        }
        throw error;
      }
    },
    findEffective: async (entityId, code, on) => {
      const [row] = await withEntityContext(db, entityId, (tx) =>
        tx
          .select()
          .from(formTemplateVersions)
          .where(
            and(
              eq(formTemplateVersions.entityId, entityId),
              eq(formTemplateVersions.code, code),
              lte(formTemplateVersions.effectiveFrom, on),
            ),
          )
          .orderBy(desc(formTemplateVersions.effectiveFrom))
          .limit(1),
      );
      if (!row) return null;
      return {
        id: row.id,
        entityId: row.entityId,
        code: row.code,
        formVersion: row.formVersion,
        title: row.title,
        effectiveFrom: row.effectiveFrom,
        schema: row.schema,
        design: {
          objectKey: row.designObjectKey,
          sha256: row.designSha256,
          sizeBytes: row.designSizeBytes,
        },
      };
    },
  };
}
