import { readFileSync } from 'node:fs';

// Stands in for reader-process.ts: each input is a way a file can hurt the process that reads it.
const behaviors: Record<string, (input: { path?: string }) => unknown> = {
  answers: () => 'read',
  fails: () => {
    throw new Error('secret text of the file');
  },
  'fills buffers': () => {
    const kept: Buffer[] = [];
    for (;;) kept.push(Buffer.alloc(8 * 1024 * 1024, 1));
  },
  'fills the heap': () => {
    const kept: string[][] = [];
    for (;;) kept.push(Array.from({ length: 100_000 }, (_, i) => `${String(i)}-text`));
  },
  'never ends': () => {
    for (;;);
  },
  crashes: () => process.kill(process.pid, 'SIGSEGV'),
  'reads its environment': () => Object.keys(process.env),
  'reads a file': ({ path = '' }) => readFileSync(path, 'utf8'),
  'reports its options': () => process.execArgv,
};

process.once('message', (input: { behavior: string; path?: string }) => {
  process.send?.(behaviors[input.behavior]?.(input));
});
