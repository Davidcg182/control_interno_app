import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { GenericContainer, Wait } from 'testcontainers';
import type { TestProject } from 'vitest/node';

// Same image and configuration as compose.yaml: tests run against the server development uses.
const image = 'dxflrs/garage:v2.6.0';
const config = resolve(import.meta.dirname, '../../../infra/garage/dev/garage.toml');

declare module 'vitest' {
  export interface ProvidedContext {
    objectStorage: {
      endpoint: string;
      region: string;
      bucket: string;
      accessKeyId: string;
      secretAccessKey: string;
    };
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const accessKeyId = `GK${randomBytes(12).toString('hex')}`;
  const secretAccessKey = randomBytes(32).toString('hex');
  const bucket = 'control-interno-test';
  const container = await new GenericContainer(image)
    .withCommand(['/garage', 'server', '--single-node', '--default-bucket'])
    .withEnvironment({
      GARAGE_RPC_SECRET: randomBytes(32).toString('hex'),
      GARAGE_DEFAULT_ACCESS_KEY: accessKeyId,
      GARAGE_DEFAULT_SECRET_KEY: secretAccessKey,
      GARAGE_DEFAULT_BUCKET: bucket,
    })
    .withCopyFilesToContainer([{ source: config, target: '/etc/garage.toml' }])
    .withExposedPorts(3900, 3903)
    .withWaitStrategy(Wait.forHttp('/health', 3903).forStatusCode(200))
    .start()
    .catch((error: unknown) => {
      throw new Error('Integration tests need a running Docker daemon to start Garage.', {
        cause: error,
      });
    });

  project.provide('objectStorage', {
    endpoint: `http://${container.getHost()}:${String(container.getMappedPort(3900))}`,
    region: 'garage',
    bucket,
    accessKeyId,
    secretAccessKey,
  });

  return async () => {
    await container.stop();
  };
}
