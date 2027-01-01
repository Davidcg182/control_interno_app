import { describe, expect, it } from 'vitest';
import { checkSignature } from './drawn-signature.ts';

describe('checkSignature', () => {
  it.each([
    ['nothing', []],
    ['a stroke without points', [[]]],
    ['a dot', [[[300, 100]]]],
    [
      'a brush of the finger',
      [
        [
          [300, 100],
          [310, 105],
        ],
      ],
    ],
    // The pen was up between them: what separates them is not ink.
    ['dots far from each other', [[[0, 0]], [[600, 200]]]],
  ] as const)('refuses %s', (_case, drawn) => {
    expect(checkSignature(drawn)).toEqual({ ok: false, error: 'signature_empty' });
  });

  it('takes what was drawn in one stroke or in several short ones', () => {
    const line = [
      [0, 0],
      [60, 0],
    ] as const;
    const short = [
      [0, 0],
      [20, 0],
    ] as const;

    expect(checkSignature([line]).ok).toBe(true);
    expect(checkSignature([short, short, short]).ok).toBe(true);
  });
});
