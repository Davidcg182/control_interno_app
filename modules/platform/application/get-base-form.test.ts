import { describe, expect, it } from 'vitest';
import { getBaseForm } from './get-base-form.ts';
import { createFormTemplateFixture } from './testing/form-template-fixture.ts';
import { baseDesignOf } from './testing/in-memory-form-templates.ts';

describe('getBaseForm', () => {
  it('gives the base design to who may read the forms', async () => {
    const { deps, head, withoutForms } = await createFormTemplateFixture();

    expect(await getBaseForm(deps, { actor: head, code: 'FO-EM-03' })).toEqual({
      ok: true,
      value: baseDesignOf('FO-EM-03'),
    });
    for (const actor of withoutForms) {
      expect(await getBaseForm(deps, { actor, code: 'FO-EM-03' })).toEqual({
        ok: false,
        error: 'forbidden',
      });
    }
  });

  it('knows only the forms the app fills', async () => {
    const { deps, head } = await createFormTemplateFixture();

    expect(await getBaseForm(deps, { actor: head, code: 'FO-EM-05' })).toEqual({
      ok: false,
      error: 'unknown_form',
    });
  });
});
