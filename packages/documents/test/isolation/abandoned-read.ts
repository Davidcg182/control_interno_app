import { readIsolated } from '../../src/isolated-reader.ts';
import { childrenOf } from './children.ts';

// A server that stops in the middle of a read: says which process it opened and exits.
void readIsolated(
  { behavior: 'never ends' },
  { timeoutMs: 60_000, maxMemoryMb: 512, turnTimeoutMs: 1000 },
  new URL('./hostile-process.ts', import.meta.url),
);
setTimeout(() => {
  console.log(childrenOf(process.pid).join());
  process.exit(0);
}, 300);
