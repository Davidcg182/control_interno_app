import { randomUUID } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testObjectStorage } from '../test/harness.ts';
import { createS3ObjectStorage } from './s3-object-storage.ts';

const storage = testObjectStorage();
const newKey = () => `test/${randomUUID()}.bin`;
const bytes = (text: string) => new TextEncoder().encode(text);

describe('S3 object storage (Garage)', () => {
  it('puts an object, reports it as existing and reads the same bytes back', async () => {
    const key = newKey();

    await storage.put(key, bytes('design v1'));

    expect(await storage.exists(key)).toBe(true);
    expect(await storage.get(key)).toEqual(bytes('design v1'));
  });

  it('reports a missing object as absent and reads it as null', async () => {
    const key = newKey();

    expect(await storage.exists(key)).toBe(false);
    expect(await storage.get(key)).toBeNull();
  });

  it('treats a second put with the same bytes as done (a retry)', async () => {
    const key = newKey();
    await storage.put(key, bytes('design v1'));

    await expect(storage.put(key, bytes('design v1'))).resolves.toBeUndefined();
  });

  it('never overwrites an object with other bytes', async () => {
    const key = newKey();
    await storage.put(key, bytes('design v1'));

    await expect(storage.put(key, bytes('design v2'))).rejects.toThrow(
      `Object ${key} already exists with other content`,
    );
    expect(await storage.get(key)).toEqual(bytes('design v1'));
  });

  describe('against a server that accepts connections and never answers', () => {
    const sockets: Socket[] = [];
    let server: Server;
    let endpoint: string;

    beforeAll(async () => {
      server = createServer((socket) => sockets.push(socket));
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('No TCP address');
      endpoint = `http://127.0.0.1:${String(address.port)}`;
    });

    afterAll(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((done) => server.close(done));
    });

    it.each(['put', 'get', 'exists'] as const)('fails %s within the timeout', async (method) => {
      const silent = createS3ObjectStorage({
        endpoint,
        region: 'garage',
        bucket: 'silent',
        accessKeyId: 'GK0000',
        secretAccessKey: 'secret',
        timeoutMs: 300,
        forcePathStyle: true,
      });
      const started = performance.now();

      const call = method === 'put' ? silent.put('k', bytes('x')) : silent[method]('k');

      await expect(call).rejects.toThrow();
      expect(performance.now() - started).toBeLessThan(2_000);
    });
  });
});
