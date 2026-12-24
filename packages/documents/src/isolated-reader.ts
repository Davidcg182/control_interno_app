import { type ChildProcess, fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export interface IsolationLimits {
  readonly timeoutMs: number;
  // Resident memory of the reading process.
  readonly maxMemoryMb: number;
  // How long to wait for the read in progress to end.
  readonly turnTimeoutMs: number;
}

export const isolationLimits: IsolationLimits = {
  timeoutMs: 60_000,
  maxMemoryMb: 512,
  turnTimeoutMs: 20_000,
};

export type IsolationFailure = 'busy' | 'timeout' | 'unreadable';
export type IsolatedAnswer<T> = { ok: true; value: T } | { ok: false; error: IsolationFailure };

const readerProcess = new URL('./reader-process.ts', import.meta.url);
const memoryCheckMs = 50;
const maxHeapMb = 384;

const packageFolder = fileURLToPath(new URL('../', import.meta.url));
const installedFolder = (() => {
  const path = createRequire(import.meta.url).resolve('docxtemplater');
  const folder = '/node_modules/';
  return path.slice(0, path.indexOf(folder) + folder.length);
})();

// Only its own code: neither .env nor any other file of the machine. --permission does not cover
// the network. Explicit, or the child would inherit --watch and --env-file from the server.
const processOptions = [
  `--max-old-space-size=${String(maxHeapMb)}`,
  '--permission',
  `--allow-fs-read=${packageFolder}*`,
  `--allow-fs-read=${installedFolder}*`,
];

let reading = false;
const waiting: (() => void)[] = [];

function takeTurn(timeoutMs: number): Promise<boolean> {
  if (!reading) {
    reading = true;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const enter = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(enter), 1);
      resolve(false);
    }, timeoutMs);
    waiting.push(enter);
  });
}

function endTurn(): void {
  const next = waiting.shift();
  if (next) next();
  else reading = false;
}

// Parses a file that may be hostile in a process of its own, without secrets, one at a time.
// Why not a worker thread: docs/diseno/023-F0-21-formatos-documentos-entidad.md.
export async function readIsolated<T>(
  request: object,
  limits: IsolationLimits,
  processModule: URL = readerProcess,
): Promise<IsolatedAnswer<T>> {
  if (!(await takeTurn(limits.turnTimeoutMs))) return { ok: false, error: 'busy' };
  try {
    return await runProcess<T>(request, limits, processModule);
  } finally {
    endTurn();
  }
}

// Settles when the process is gone, so its memory is free before the next turn.
function runProcess<T>(
  request: object,
  limits: IsolationLimits,
  processModule: URL,
): Promise<IsolatedAnswer<T>> {
  return new Promise((resolve) => {
    const child = fork(processModule, [], {
      env: {},
      execArgv: processOptions,
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    const kill = () => child.kill('SIGKILL');
    let answer: IsolatedAnswer<T> | undefined;
    const stop = (reason: IsolatedAnswer<T>) => {
      answer ??= reason;
      kill();
    };
    const timer = setTimeout(() => {
      stop({ ok: false, error: 'timeout' });
    }, limits.timeoutMs);
    const memoryWatch = setInterval(() => {
      if (residentMb(child) > limits.maxMemoryMb) stop({ ok: false, error: 'unreadable' });
    }, memoryCheckMs);
    const finish = () => {
      clearTimeout(timer);
      clearInterval(memoryWatch);
      process.off('exit', kill);
      resolve(answer ?? { ok: false, error: 'unreadable' });
    };
    process.once('exit', kill);
    child.once('message', (value) => {
      stop({ ok: true, value: value as T });
    });
    child.once('exit', finish);
    child.once('error', finish);
    // With a callback, a process that dies before reading the request does not throw here.
    child.send(request, () => undefined);
  });
}

// Neither the heap limit nor a worker's resourceLimits count buffers: only the kernel knows the
// real size. If it cannot be read, the limit counts as passed.
function residentMb({ pid }: ChildProcess): number {
  try {
    const status = readFileSync(`/proc/${String(pid)}/status`, 'utf8');
    return Number(/^VmRSS:\s+(\d+) kB$/m.exec(status)?.[1] ?? Infinity) / 1024;
  } catch {
    return Infinity;
  }
}
