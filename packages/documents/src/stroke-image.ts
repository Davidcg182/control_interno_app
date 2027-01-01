import { crc32, deflateSync } from 'node:zlib';

// The paper the strokes are drawn on, in the units of their points.
export const strokeCanvas = { width: 600, height: 200 } as const;

export type Stroke = readonly (readonly [x: number, y: number])[];

// Two pixels by unit: about 600 dots per inch at the size of a signature.
const scale = 2;
const width = strokeCanvas.width * scale;
const height = strokeCanvas.height * scale;
const penRadius = 3;
const bytesPerRow = 1 + width * 2;

function chunk(type: string, data: Uint8Array): Buffer {
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const framed = Buffer.alloc(typed.byteLength + 8);
  framed.writeUInt32BE(data.byteLength, 0);
  framed.set(typed, 4);
  framed.writeUInt32BE(crc32(typed), typed.byteLength + 4);
  return framed;
}

const header = () => {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  // 8 bits by channel, gray with transparency.
  data.set([8, 4], 8);
  return data;
};

// Walks the longer axis and touches only the pixels next to the line: the cost depends on its
// length, not on the area around it, which would let a few strokes stop the server.
function drawSegment(
  rows: Uint8Array,
  [x0, y0]: readonly [number, number],
  [x1, y1]: readonly [number, number],
): void {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const lengthSquared = dx * dx + dy * dy;
  const steep = Math.abs(dy) > Math.abs(dx);
  const [start, end, side] = steep ? [y0, y1, width] : [x0, x1, height];
  const length = steep ? height : width;
  const slope = lengthSquared === 0 ? 0 : steep ? dx / dy : dy / dx;
  const reach = penRadius + 1;
  const last = Math.min(length - 1, Math.ceil(Math.max(start, end) + reach));
  for (let along = Math.max(0, Math.floor(Math.min(start, end) - reach)); along <= last; along++) {
    const centre = (steep ? x0 : y0) + (along - start) * slope;
    const spread = reach * Math.SQRT2 + 1;
    const to = Math.min(side - 1, Math.ceil(centre + spread));
    for (let across = Math.max(0, Math.floor(centre - spread)); across <= to; across++) {
      const x = steep ? across : along;
      const y = steep ? along : across;
      const at = y * bytesPerRow + 1 + x * 2 + 1;
      const kept = rows[at] ?? 255;
      // Drawing over what is already black costs nothing, or scribbling would stop the server.
      if (kept === 255) continue;
      const projected = lengthSquared === 0 ? 0 : ((x - x0) * dx + (y - y0) * dy) / lengthSquared;
      const t = Math.min(1, Math.max(0, projected));
      const [awayX, awayY] = [x - (x0 + t * dx), y - (y0 + t * dy)];
      const distance = Math.sqrt(awayX * awayX + awayY * awayY);
      const ink = Math.round(255 * Math.min(1, Math.max(0, penRadius + 0.5 - distance)));
      if (ink > kept) rows[at] = ink;
    }
  }
}

// A PNG of our own instead of one that somebody sent: nobody can pass a picture as a signature.
export function drawStrokes(strokes: readonly Stroke[]): Uint8Array {
  // Every row opens with its filter, and black without ink is transparent: zeros are blank paper.
  const rows = new Uint8Array(height * bytesPerRow);
  for (const stroke of strokes) {
    const points = stroke.map(([x, y]) => [x * scale, y * scale] as const);
    points.forEach((point, i) => {
      drawSegment(rows, points[i - 1] ?? point, point);
    });
  }
  const png = Buffer.concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', header()),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', new Uint8Array()),
  ]);
  return new Uint8Array(png);
}
