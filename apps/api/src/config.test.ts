import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

const valid = {
  DATABASE_URL: 'postgres://app_runtime:secret@127.0.0.1:5432/control_interno',
  OIDC_ISSUER_URL: 'https://idp.example.gov.co/realms/control-interno',
  OIDC_CLIENT_ID: 'control-interno-api',
  OIDC_CLIENT_SECRET: 'client-secret-value',
  PUBLIC_ORIGIN: 'https://control-interno.example.gov.co',
  COOKIE_SECRET: 'x'.repeat(32),
};

describe('loadConfig', () => {
  it('reads a valid environment and fills in the defaults', () => {
    expect(loadConfig(valid)).toEqual({
      databaseUrl: valid.DATABASE_URL,
      oidc: {
        issuerUrl: new URL(valid.OIDC_ISSUER_URL),
        clientId: valid.OIDC_CLIENT_ID,
        clientSecret: valid.OIDC_CLIENT_SECRET,
      },
      publicOrigin: valid.PUBLIC_ORIGIN,
      cookieSecret: valid.COOKIE_SECRET,
      host: '127.0.0.1',
      port: 3000,
      logLevel: 'info',
      trustProxy: false,
    });
  });

  it.each([
    ['localhost', 'http://localhost:8080/realms/control-interno'],
    ['127.0.0.1', 'http://127.0.0.1:8080/realms/control-interno'],
  ])('accepts a plain http issuer on %s', (_host, issuer) => {
    expect(loadConfig({ ...valid, OIDC_ISSUER_URL: issuer }).oidc.issuerUrl.href).toBe(issuer);
  });

  it('reads the optional variables', () => {
    const config = loadConfig({
      ...valid,
      HOST: '0.0.0.0',
      PORT: '8080',
      LOG_LEVEL: 'debug',
      TRUST_PROXY: 'true',
    });

    expect(config).toMatchObject({
      host: '0.0.0.0',
      port: 8080,
      logLevel: 'debug',
      trustProxy: true,
    });
  });

  it.each([
    ['a missing DATABASE_URL', { DATABASE_URL: undefined }, 'DATABASE_URL is required'],
    ['a missing OIDC_CLIENT_ID', { OIDC_CLIENT_ID: undefined }, 'OIDC_CLIENT_ID is required'],
    ['an empty OIDC_CLIENT_SECRET', { OIDC_CLIENT_SECRET: '' }, 'OIDC_CLIENT_SECRET is required'],
    [
      'a short COOKIE_SECRET',
      { COOKIE_SECRET: 'short-secret' },
      'COOKIE_SECRET must have at least 32',
    ],
    [
      'an http issuer outside localhost',
      { OIDC_ISSUER_URL: 'http://idp.example.gov.co/realms/x' },
      'OIDC_ISSUER_URL must use https',
    ],
    [
      'a PUBLIC_ORIGIN with a path',
      { PUBLIC_ORIGIN: 'https://example.gov.co/app' },
      'PUBLIC_ORIGIN must be a bare origin',
    ],
    ['a non-numeric PORT', { PORT: 'eighty' }, 'PORT must be'],
    ['an unknown TRUST_PROXY', { TRUST_PROXY: 'yes' }, 'TRUST_PROXY must be'],
  ])('fails on %s and names the variable and the reason', (_case, override, problem) => {
    expect(() => loadConfig({ ...valid, ...override })).toThrow(problem);
  });

  it('never echoes a secret value in the error', () => {
    const secret = 'too-short-but-secret';

    expect(() => loadConfig({ ...valid, COOKIE_SECRET: secret })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(secret) as string }),
    );
  });
});
