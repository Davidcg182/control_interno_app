// Write-once object storage: put never replaces different bytes. Every call has a timeout and
// throws when the server does not answer in time (fail closed).
export interface ObjectStorage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  exists(key: string): Promise<boolean>;
}
