import { describe, expect, it } from 'vitest';
import { Capability } from './capability.ts';

describe('Capability.parse', () => {
  it.each([
    ['audits:access', { module: 'audits', resource: undefined, action: 'access' }],
    ['audits:audit:create', { module: 'audits', resource: 'audit', action: 'create' }],
    ['audits:finding:draft', { module: 'audits', resource: 'finding', action: 'draft' }],
    [
      'procurement:purchase_order:read',
      { module: 'procurement', resource: 'purchase_order', action: 'read' },
    ],
  ])('accepts %s', (text, parts) => {
    const parsed = Capability.parse(text);

    if (!parsed.ok) throw new Error(`expected ${text} to parse`);
    const { module, resource, action } = parsed.value;
    expect({ module, resource, action }).toEqual(parts);
    expect(parsed.value.toString()).toBe(text);
  });

  it.each([
    ['uppercase', 'Audits:access'],
    ['uppercase action', 'audits:audit:Create'],
    ['empty text', ''],
    ['empty module', ':access'],
    ['empty resource', 'audits::create'],
    ['empty action', 'audits:audit:'],
    ['more than three segments', 'audits:audit:create:now'],
    ['a single segment', 'audits'],
    ['an action without resource other than access', 'audits:create'],
    ['the CASL wildcard manage', 'audits:audit:manage'],
    ['the CASL wildcard all', 'audits:all:read'],
    ['all as module', 'all:access'],
    ['spaces', 'audits: access'],
  ])('rejects %s (%s)', (_case, text) => {
    expect(Capability.parse(text)).toEqual({ ok: false, error: 'malformed_capability' });
  });

  it('tells module access apart from the other capabilities', () => {
    const access = Capability.parse('audits:access');
    const create = Capability.parse('audits:audit:create');

    expect(access.ok && access.value.isModuleAccess).toBe(true);
    expect(create.ok && create.value.isModuleAccess).toBe(false);
  });
});
