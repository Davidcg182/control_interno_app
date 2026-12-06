import {
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { ObjectStorage } from './object-storage.ts';

export interface S3ObjectStorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  timeoutMs: number;
  forcePathStyle: boolean;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.byteLength === b.byteLength && a.every((byte, i) => byte === b[i]);

export function createS3ObjectStorage(config: S3ObjectStorageConfig): ObjectStorage {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const Bucket = config.bucket;
  const deadline = () => ({ abortSignal: AbortSignal.timeout(config.timeoutMs) });

  const get = async (key: string): Promise<Uint8Array | null> => {
    try {
      const object = await client.send(new GetObjectCommand({ Bucket, Key: key }), deadline());
      return (await object.Body?.transformToByteArray()) ?? new Uint8Array();
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  };

  const exists = async (key: string): Promise<boolean> => {
    try {
      await client.send(new HeadObjectCommand({ Bucket, Key: key }), deadline());
      return true;
    } catch (error) {
      if (error instanceof NotFound) return false;
      throw error;
    }
  };

  const assertSameContent = async (key: string, bytes: Uint8Array) => {
    const stored = await get(key);
    if (stored && !sameBytes(stored, bytes)) {
      throw new Error(`Object ${key} already exists with other content`);
    }
  };

  // Garage ignores If-None-Match and would overwrite, so the existing object is checked first. On
  // R2 the header still closes the race: a concurrent writer gets 412 and fails closed.
  // Why: docs/diseno/010-F0-08-plantillas-versionadas.md.
  const put = async (key: string, bytes: Uint8Array): Promise<void> => {
    if (await exists(key)) {
      await assertSameContent(key, bytes);
      return;
    }
    await client.send(
      new PutObjectCommand({ Bucket, Key: key, Body: bytes, IfNoneMatch: '*' }),
      deadline(),
    );
  };

  return { put, get, exists };
}
