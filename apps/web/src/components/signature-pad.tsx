import { type DrawnSignatureDto, signatureLimits } from '@app/audits/contracts';
import { type PointerEvent, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

type Stroke = DrawnSignatureDto[number];
type Point = Stroke[number];

// Closer points add nothing that is seen.
const minStep = 2;

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, Math.round(value)));

function pointOf({ clientX, clientY, currentTarget }: PointerEvent<HTMLCanvasElement>): Point {
  const box = currentTarget.getBoundingClientRect();
  return [
    clamp(((clientX - box.left) / box.width) * signatureLimits.width, signatureLimits.width),
    clamp(((clientY - box.top) / box.height) * signatureLimits.height, signatureLimits.height),
  ];
}

const isFull = (strokes: Stroke[]) =>
  strokes.reduce((total, stroke) => total + stroke.length, 0) >= signatureLimits.points;

// Every other point, with the ends of each stroke: the drawing keeps its shape.
const thinned = (strokes: Stroke[]) =>
  strokes.map((stroke) => stroke.filter((_, i) => i % 2 === 0 || i === stroke.length - 1));

function drawLine(canvas: HTMLCanvasElement, from: Point, to: Point) {
  const context = canvas.getContext('2d');
  if (!context) return;
  context.lineWidth = 3;
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(...from);
  context.lineTo(...to);
  context.stroke();
}

interface SignaturePadProps {
  // «del auditor líder»: completes «Firma…» and «Borrar firma…».
  signer: string;
  // Who signs; null when nobody is known yet.
  name: string | null;
  onChange: (drawn: DrawnSignatureDto) => void;
}

/** A box to sign in with the mouse, a pen or a finger. */
export function SignaturePad({ signer, name, onChange }: SignaturePadProps) {
  const nameId = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  // Not state: several moves arrive before React paints once.
  const strokes = useRef<Stroke[]>([]);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  const start = (event: PointerEvent<HTMLCanvasElement>) => {
    // The palm or a second finger is not the one signing.
    if (!event.isPrimary || event.button !== 0) return;
    if (strokes.current.length >= signatureLimits.strokes) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    strokes.current.push([pointOf(event)]);
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const stroke = strokes.current.at(-1);
    const last = stroke?.at(-1);
    if (!drawing.current || !event.isPrimary || !stroke || !last) return;
    const next = pointOf(event);
    if (Math.hypot(next[0] - last[0], next[1] - last[1]) < minStep) return;
    drawLine(event.currentTarget, last, next);
    stroke.push(next);
    if (isFull(strokes.current)) strokes.current = thinned(strokes.current);
  };
  const end = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !event.isPrimary) return;
    drawing.current = false;
    // A touch without a line is not ink.
    strokes.current = strokes.current.filter((stroke) => stroke.length > 1);
    setEmpty(strokes.current.length === 0);
    onChange([...strokes.current]);
  };
  const erase = () => {
    strokes.current = [];
    canvas.current
      ?.getContext('2d')
      ?.clearRect(0, 0, signatureLimits.width, signatureLimits.height);
    setEmpty(true);
    onChange([]);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="font-medium">Firma {signer}</p>
          <p id={nameId} className="text-muted-foreground">
            {name ?? 'Sin nombre'}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Borrar firma ${signer}`}
          disabled={empty}
          onClick={erase}
        >
          Borrar firma
        </Button>
      </div>
      {/* Always white, as the paper: the ink is black in both themes. */}
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Firma ${signer}`}
        aria-describedby={nameId}
        width={signatureLimits.width}
        height={signatureLimits.height}
        className="aspect-3/1 w-full cursor-crosshair touch-none rounded-lg border bg-white"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
    </div>
  );
}
