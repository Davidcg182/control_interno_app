import { crc32, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { drawStrokes, strokeCanvas } from './stroke-image.ts';

// Reads a PNG back by the specification, so the test does not trust who wrote it.
function readPng(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks: { type: string; data: Uint8Array }[] = [];
  for (let at = 8; at < png.byteLength;) {
    const length = view.getUint32(at);
    const typed = png.subarray(at + 4, at + 8 + length);
    expect(view.getUint32(at + 8 + length)).toBe(crc32(typed));
    chunks.push({
      type: new TextDecoder().decode(typed.subarray(0, 4)),
      data: typed.subarray(4),
    });
    at += 12 + length;
  }
  expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
  const header = chunks[0]?.data ?? new Uint8Array();
  const size = new DataView(header.buffer, header.byteOffset);
  const [width, height] = [size.getUint32(0), size.getUint32(4)];
  // 8 bits, gray with transparency.
  expect([...header.subarray(8)]).toEqual([8, 4, 0, 0, 0]);
  const rows = inflateSync(chunks[1]?.data ?? new Uint8Array());
  expect(rows.byteLength).toBe(height * (1 + width * 2));
  return {
    // How much ink there is at a point of the canvas, from 0 to 255.
    inkAt: (x: number, y: number) => {
      const scale = width / strokeCanvas.width;
      const row = Math.round(y * scale) * (1 + width * 2);
      return rows[row + 1 + Math.round(x * scale) * 2 + 1];
    },
  };
}

describe('drawStrokes', () => {
  it('puts ink where it was drawn, and leaves the rest transparent', () => {
    const { inkAt } = readPng(
      drawStrokes([
        [
          [100, 100],
          [300, 100],
          [300, 150],
        ],
        [
          [500, 20],
          [550, 70],
        ],
      ]),
    );

    for (const [x, y] of [
      [100, 100],
      [200, 100],
      [300, 125],
      [525, 45],
    ] as const) {
      expect(inkAt(x, y)).toBe(255);
    }
    // Between two strokes the pen was up.
    for (const [x, y] of [
      [200, 110],
      [400, 85],
      [0, 0],
      [525, 60],
    ] as const) {
      expect(inkAt(x, y)).toBe(0);
    }
  });

  it('draws the dot of an i, and a line on the edge of the canvas', () => {
    const { inkAt } = readPng(
      drawStrokes([
        [[50, 50]],
        [
          [0, 0],
          [0, strokeCanvas.height],
        ],
      ]),
    );

    expect(inkAt(50, 50)).toBe(255);
    expect(inkAt(0, 100)).toBe(255);
  });

  it('takes the longest drawing somebody can send without stopping the server', () => {
    const across = Array.from({ length: 3000 }, (_, i) => [i % 2 ? 600 : 0, i % 200] as const);

    const started = performance.now();
    readPng(drawStrokes([across]));

    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
