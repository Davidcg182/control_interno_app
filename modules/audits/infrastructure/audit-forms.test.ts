import { fillDocxTemplate } from '@app/documents/docx-renderer';
import { inspectDocxTemplate, type InspectedTag } from '@app/documents/docx-template-inspector';
import { documentXmlOf, filesOf, paragraphsOf } from '@app/documents/testing';
import { describe, expect, it } from 'vitest';
import { type AuditFormField, auditPlanForm } from '../domain/audit-plan-form.ts';
import { auditForms } from './audit-forms.ts';

const kinds = { value: 'text', section: 'list', inverted_section: 'condition', raw_xml: 'photos' };

// A field with a line to write on is there twice: its value, and what is shown without one.
const inOrder = (paths: string[]) => [...new Set(paths)].sort();
const pathsOfTags = (tags: readonly InspectedTag[], prefix = ''): string[] =>
  tags.flatMap(({ name, kind, children }) => [
    ...(kind === 'inverted_section' && children.length === 0
      ? []
      : [`${prefix}${name}: ${kinds[kind]}`]),
    ...pathsOfTags(children, `${prefix}${name}.`),
  ]);
const pathsOfFields = (fields: readonly AuditFormField[], prefix = ''): string[] =>
  fields.flatMap(({ name, kind, fields: nested = [] }) => [
    `${prefix}${name}: ${kind}`,
    ...pathsOfFields(nested, `${prefix}${name}.`),
  ]);

describe('the base design of the audit plan', () => {
  it('is the only form audits fills today', () => {
    expect(auditForms.map(({ code, title, fields }) => ({ code, title, fields }))).toEqual([
      auditPlanForm,
    ]);
  });

  it('has exactly the tags of the catalogue', async () => {
    const [plan] = auditForms;
    const inspected = await inspectDocxTemplate(await plan.readBaseDesign());

    if (!inspected.ok) throw new Error(inspected.error);
    expect(inOrder(pathsOfTags(inspected.value.tags))).toEqual(
      inOrder(pathsOfFields(auditPlanForm.fields)),
    );
  });

  it('carries no picture, no author and nothing of an entity', async () => {
    const [plan] = auditForms;
    const files = filesOf(await plan.readBaseDesign());

    expect(Object.keys(files).filter((name) => name.includes('media/'))).toEqual([]);
    const everything = Object.values(files).join('\n');
    expect(everything).not.toMatch(/<pic:pic|<a:blip|<v:imagedata/);
    expect(everything).not.toMatch(/dc:creator|lastModifiedBy|<Company>|<Manager>/);
    expect(everything).not.toMatch(/itag[uü][ií]|alcald[ií]a|FO-EM-03|Versi[oó]n:/i);
    expect(files['word/header1.xml']).toContain('Formato provisional');
  });

  // What nobody filled in the app is filled by hand: nothing of the paper form may go missing.
  it('keeps the lines, rows and boxes of the paper form when it is empty', async () => {
    const [plan] = auditForms;
    const row = Object.fromEntries(
      ['activity', 'auditee', 'auditor', 'date', 'startTime', 'endTime', 'place'].map((f) => [
        f,
        '',
      ]),
    );

    const filled = await fillDocxTemplate(await plan.readBaseDesign(), {
      agenda: Array.from({ length: 9 }, () => row),
    });

    if (!filled.ok) throw new Error(filled.error);
    const written = paragraphsOf(filled.value);
    expect(written).toEqual(
      expect.arrayContaining([
        'Fecha de Inicio: _________',
        'Fecha de Finalización: _____________',
        'Auditoría No: ____________',
      ]),
    );
    const xml = documentXmlOf(filled.value);
    expect(xml.match(/<wps:wsp>/g)).toHaveLength(2);
    // The 30 rows of the paper form and the one for the pictures of the signatures.
    expect(xml.match(/<w:tr[ >]/g)).toHaveLength(31);
    // Eight paragraphs by row, since the activity has two lines, and the one between the tables.
    const agenda = written.slice(written.indexOf('LUGAR', written.indexOf('AUDITADO')) + 1);
    expect(agenda.indexOf('OBSERVACIONES ')).toBe(9 * 8 + 1);
  });
});
