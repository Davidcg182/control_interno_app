import { err, ok, type Result } from '@app/kernel/result';

// The box people sign in, in the units of the points.
export const signatureCanvas = { width: 600, height: 200 } as const;

export type SignatureStroke = readonly (readonly [x: number, y: number])[];

// What the pen drew, as points and not as a picture: nobody can send an image as a signature.
export type DrawnSignature = readonly SignatureStroke[];

export const planSigners = ['lead_auditor', 'process_owner'] as const;
export type PlanSigner = (typeof planSigners)[number];

// A tenth of the box: less is a dot or a brush of the finger.
const minInk = signatureCanvas.width / 10;

const lengthOf = (stroke: SignatureStroke): number =>
  stroke.reduce((total, [x, y], i) => {
    const [fromX, fromY] = stroke[i - 1] ?? [x, y];
    return total + Math.hypot(x - fromX, y - fromY);
  }, 0);

export function checkSignature(drawn: DrawnSignature): Result<undefined, 'signature_empty'> {
  const ink = drawn.reduce((total, stroke) => total + lengthOf(stroke), 0);
  return ink < minInk ? err('signature_empty') : ok(undefined);
}
