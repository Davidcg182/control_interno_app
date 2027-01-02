import { fillDocxTemplate } from '@app/documents/docx-renderer';
import { inspectDocxTemplate, type InspectedTag } from '@app/documents/docx-template-inspector';
import { documentXmlOf, filesOf, paragraphsOf } from '@app/documents/testing';
import { describe, expect, it } from 'vitest';
import type { AuditFormField } from '../domain/audit-form-field.ts';
import { auditPlanForm } from '../domain/audit-plan-form.ts';
import { checklistForm } from '../domain/checklist-form.ts';
import { auditForms } from './audit-forms.ts';

const kinds = { value: 'text', section: 'list', inverted_section: 'condition', raw_xml: 'photos' };

// A field with a line to write on is there twice: its value, and what is shown without one. So is a
// condition: what it shows, which looks like a list, and what it shows when it is not met.
const inOrder = (paths: string[]) =>
  [...new Set(paths)]
    .filter((path, _index, all) => !all.includes(path.replace(/: list$/, ': condition')))
    .sort();
const pathsOfTags = (tags: readonly InspectedTag[], prefix = ''): string[] =>
  tags.flatMap(({ name, kind, children }) => [
    ...(kind === 'inverted_section' && children.length === 0
      ? []
      : [`${prefix}${name}: ${kinds[kind]}`]),
    ...pathsOfTags(children, `${prefix}${name}.`).map((path) =>
      name === 'startsPhase' ? path.replace('startsPhase.', '') : path,
    ),
  ]);
const pathsOfFields = (fields: readonly AuditFormField[], prefix = ''): string[] =>
  fields.flatMap(({ name, kind, fields: nested = [] }) => [
    `${prefix}${name}: ${kind}`,
    ...pathsOfFields(nested, `${prefix}${name}.`),
  ]);

const designOf = (code: string) => {
  const form = auditForms.find((f) => f.code === code);
  if (!form) throw new Error(`No form ${code}`);
  return form.readBaseDesign();
};
const fill = async (code: string, data: Parameters<typeof fillDocxTemplate>[1]) => {
  const filled = await fillDocxTemplate(await designOf(code), data);
  if (!filled.ok) throw new Error(filled.error);
  return filled.value;
};

describe('the base designs', () => {
  it('are of the two forms audits fills today', () => {
    expect(auditForms.map(({ code, title, fields }) => ({ code, title, fields }))).toEqual([
      auditPlanForm,
      checklistForm,
    ]);
  });

  it.each([auditPlanForm, checklistForm])(
    'have exactly the tags of the catalogue: $code',
    async ({ code, fields }) => {
      const inspected = await inspectDocxTemplate(await designOf(code));

      if (!inspected.ok) throw new Error(inspected.error);
      expect(inOrder(pathsOfTags(inspected.value.tags))).toEqual(inOrder(pathsOfFields(fields)));
    },
  );

  it.each(['FO-EM-03', 'FO-EM-04'])(
    'carry no picture, no author and nothing of an entity: %s',
    async (code) => {
      const files = filesOf(await designOf(code));

      expect(Object.keys(files).filter((name) => name.includes('media/'))).toEqual([]);
      const everything = Object.values(files).join('\n');
      expect(everything).not.toMatch(/<pic:pic|<a:blip|<v:imagedata/);
      expect(everything).not.toMatch(/dc:creator|lastModifiedBy|<Company>|<Manager>/);
      expect(everything).not.toMatch(/itag[uü][ií]|alcald[ií]a|guisao|FO-EM-0|Versi[oó]n:/i);
      expect(files['word/header1.xml']).toContain('Formato provisional');
    },
  );
});

// What nobody filled in the app is filled by hand: nothing of the paper form may go missing.
describe('the audit plan when it is empty', () => {
  it('keeps the lines, rows and boxes of the paper form', async () => {
    const row = Object.fromEntries(
      ['activity', 'auditee', 'auditor', 'date', 'startTime', 'endTime', 'place'].map((f) => [
        f,
        '',
      ]),
    );

    const filled = await fill('FO-EM-03', { agenda: Array.from({ length: 9 }, () => row) });

    const written = paragraphsOf(filled);
    expect(written).toEqual(
      expect.arrayContaining([
        'Fecha de Inicio: _________',
        'Fecha de Finalización: _____________',
        'Auditoría No: ____________',
      ]),
    );
    const xml = documentXmlOf(filled);
    expect(xml.match(/<wps:wsp>/g)).toHaveLength(2);
    // The 30 rows of the paper form and the one for the pictures of the signatures.
    expect(xml.match(/<w:tr[ >]/g)).toHaveLength(31);
    // Eight paragraphs by row, since the activity has two lines, and the one between the tables.
    const agenda = written.slice(written.indexOf('LUGAR', written.indexOf('AUDITADO')) + 1);
    expect(agenda.indexOf('OBSERVACIONES ')).toBe(9 * 8 + 1);
  });
});

describe('the checklist', () => {
  const phase = (questions: string[], length: number) =>
    Array.from({ length }, (_, i) => ({ startsPhase: i === 0, question: questions[i] ?? '' }));
  const empty = {
    planItems: phase([], 9),
    doItems: phase([], 7),
    checkItems: phase([], 7),
    actItems: phase([], 7),
  };
  const rowsOf = (bytes: Uint8Array) =>
    documentXmlOf(bytes).match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) ?? [];
  const textOf = (xml: string) =>
    [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(([, text]) => text).join('');
  // The merged cell of the phase is the first one of its row.
  const startsCell = (row: string) => /^[\s\S]*?<\/w:tcPr>/.exec(row)?.[0].includes('"restart"');

  it('keeps the 36 rows of the paper form when it is empty (CA11)', async () => {
    const rows = rowsOf(await fill('FO-EM-04', empty));

    expect(rows).toHaveLength(36);
    expect(rows.slice(6).map((row) => textOf(row))).toEqual([
      ...['P', ...Array<string>(8).fill('')],
      ...['H', ...Array<string>(6).fill('')],
      ...['V', ...Array<string>(6).fill('')],
      ...['A', ...Array<string>(6).fill('')],
    ]);
  });

  it('grows a phase without splitting its cell, and repeats the titles (CA12)', async () => {
    const questions = Array.from({ length: 25 }, (_, i) => `Pregunta ${String(i + 1)}`);

    const rows = rowsOf(await fill('FO-EM-04', { ...empty, planItems: phase(questions, 25) }));

    expect(rows).toHaveLength(6 + 25 + 21);
    const grown = rows.slice(6, 31);
    expect(grown.map((row) => textOf(row).replace(/^P(?=Preg)/, ''))).toEqual(questions);
    expect(grown.map(startsCell)).toEqual([true, ...Array<boolean>(24).fill(false)]);
    expect(rows.filter((row) => row.includes('<w:tblHeader')).map(textOf)).toEqual([
      'Pregunta o aspecto a evaluarHallazgoClasificación',
      'OBSNC',
    ]);
  });

  it('has a place for a finding and its class in every row (F2-03)', async () => {
    const row = { question: 'Q', finding: 'F', observationMark: 'X', nonconformityMark: 'Y' };
    const planItems = [
      { ...row, startsPhase: true },
      { ...row, startsPhase: false },
    ];

    const rows = rowsOf(await fill('FO-EM-04', { ...empty, planItems }));

    expect(rows.slice(6, 8).map(textOf)).toEqual(['PQFXY', 'QFXY']);
  });
});
