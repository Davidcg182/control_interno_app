import { idempotencyKeyHeader } from '@app/platform/contracts';

// A computer without the program of a file leaves its type empty, and the API refuses that.
export const withType = (file: File, type: string) => new File([file], file.name, { type });

export const withKey = (key: string) => ({ [idempotencyKeyHeader]: key });

// Part of what identifies an attempt: File itself has nothing JSON can tell apart.
export const fileIdentity = ({ name, size, lastModified }: File) => [name, size, lastModified];
