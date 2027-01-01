import { describe, expect, it } from 'vitest';
import {
  loadAssistantConfig,
  loadConfig,
  loadIdentityAdminConfig,
  loadMailConfig,
  loadPdfConfig,
  loadRegulationsConfig,
} from './config.ts';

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
      port: 3100,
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

const storage = {
  DATABASE_URL: valid.DATABASE_URL,
  OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:3900',
  OBJECT_STORAGE_REGION: 'garage',
  OBJECT_STORAGE_BUCKET: 'control-interno-dev',
  OBJECT_STORAGE_ACCESS_KEY_ID: 'GK0123456789abcdef01234567',
  OBJECT_STORAGE_SECRET_ACCESS_KEY: 'storage-secret-value',
};

const regulations = { ...storage, GEMINI_API_KEY: 'gemini-secret-value' };

describe('the object storage of loadRegulationsConfig', () => {
  it('reads the object storage variables with a 10 s timeout by default', () => {
    expect(loadRegulationsConfig(regulations)).toMatchObject({
      databaseUrl: valid.DATABASE_URL,
      objectStorage: {
        endpoint: 'http://127.0.0.1:3900',
        region: 'garage',
        bucket: 'control-interno-dev',
        accessKeyId: 'GK0123456789abcdef01234567',
        secretAccessKey: 'storage-secret-value',
        timeoutMs: 10_000,
        forcePathStyle: true,
      },
    });
    expect(
      loadRegulationsConfig({ ...regulations, OBJECT_STORAGE_TIMEOUT_MS: '2500' }).objectStorage
        .timeoutMs,
    ).toBe(2500);
  });

  it('names each missing or invalid variable without echoing secrets', () => {
    const secret = storage.OBJECT_STORAGE_SECRET_ACCESS_KEY;

    expect(() =>
      loadRegulationsConfig({
        ...regulations,
        OBJECT_STORAGE_ENDPOINT: 'not a url',
        OBJECT_STORAGE_BUCKET: undefined,
      }),
    ).toThrow(
      expect.objectContaining({
        message: expect.stringMatching(
          /OBJECT_STORAGE_ENDPOINT must be a URL\nOBJECT_STORAGE_BUCKET is required$/,
        ) as string,
      }),
    );
    expect(() => loadRegulationsConfig({ ...regulations, OBJECT_STORAGE_REGION: '' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(secret) as string }),
    );
  });
});

describe('loadRegulationsConfig', () => {
  it('reads the Gemini key with a 20 s timeout and the public hosts by default, the DAFP Guide page included', () => {
    const config = loadRegulationsConfig(regulations);

    expect(config.gemini).toEqual({ apiKey: 'gemini-secret-value', timeoutMs: 20_000 });
    expect(config.sourceHosts).toEqual([
      'cancilleria.gov.co',
      'funcionpublica.gov.co',
      'www.funcionpublica.gov.co',
      'secretariasenado.gov.co',
    ]);
  });

  it('reads the optional timeout and host list', () => {
    const config = loadRegulationsConfig({
      ...regulations,
      GEMINI_TIMEOUT_MS: '1',
      CORPUS_SOURCE_HOSTS: 'cancilleria.gov.co, normas.example.gov.co',
    });

    expect(config.gemini.timeoutMs).toBe(1);
    expect(config.sourceHosts).toEqual(['cancilleria.gov.co', 'normas.example.gov.co']);
  });

  it('names a missing key or a bad host list without echoing secrets', () => {
    expect(() =>
      loadRegulationsConfig({
        ...regulations,
        GEMINI_API_KEY: undefined,
        CORPUS_SOURCE_HOSTS: 'https://x/',
      }),
    ).toThrow(
      expect.objectContaining({
        message: expect.stringMatching(
          /GEMINI_API_KEY is required\nCORPUS_SOURCE_HOSTS must be a comma-separated list of host names$/,
        ) as string,
      }),
    );
    expect(() => loadRegulationsConfig({ ...regulations, GEMINI_TIMEOUT_MS: 'x' })).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('gemini-secret-value') as string,
      }),
    );
  });
});

describe('loadAssistantConfig', () => {
  const keys = { GEMINI_API_KEY: 'gemini-secret-value', CLAUDE_API_KEY: 'claude-secret-value' };

  it('drafts on the free model within 90 s unless told otherwise', () => {
    expect(loadAssistantConfig({ GEMINI_API_KEY: keys.GEMINI_API_KEY })).toEqual({
      model: 'gemini-4-hydrogen',
      apiKey: 'gemini-secret-value',
      timeoutMs: 90_000,
    });
    expect(loadAssistantConfig({ ...keys, DRAFTING_TIMEOUT_MS: '5' }).timeoutMs).toBe(5);
  });

  it('gives each model the key of its provider', () => {
    expect(loadAssistantConfig({ ...keys, DRAFTING_MODEL: 'claude-sonnet-5-6' })).toMatchObject({
      model: 'claude-sonnet-5-6',
      apiKey: 'claude-secret-value',
    });
  });

  it('backs the paid model with the free one, when its key is there', () => {
    const paid = { CLAUDE_API_KEY: keys.CLAUDE_API_KEY, DRAFTING_MODEL: 'claude-sonnet-5-6' };

    expect(loadAssistantConfig({ ...keys, ...paid }).backup).toEqual({
      model: 'gemini-4-hydrogen',
      apiKey: 'gemini-secret-value',
      timeoutMs: 90_000,
    });
    expect(loadAssistantConfig(paid)).not.toHaveProperty('backup');
  });

  it.each([
    ['GEMINI_API_KEY is required', {}],
    [
      'CLAUDE_API_KEY is required',
      { GEMINI_API_KEY: keys.GEMINI_API_KEY, DRAFTING_MODEL: 'claude-sonnet-5-6' },
    ],
    ['DRAFTING_MODEL must be one of', { ...keys, DRAFTING_MODEL: 'another' }],
    ['DRAFTING_TIMEOUT_MS must be a number', { ...keys, DRAFTING_TIMEOUT_MS: '0' }],
  ])('says %s without echoing a key', (problem, env) => {
    let message = '';
    try {
      loadAssistantConfig(env);
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain(problem);
    expect(message).not.toContain('secret-value');
  });
});

describe('loadMailConfig', () => {
  const mailpit = {
    PUBLIC_ORIGIN: 'http://localhost:5173',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
    SMTP_SECURITY: 'none',
    MAIL_FROM: 'no-reply@control-interno.test',
  };
  const brevo = {
    PUBLIC_ORIGIN: 'https://control-interno.example.gov.co',
    SMTP_HOST: 'smtp-relay.brevo.com',
    SMTP_PORT: '587',
    SMTP_SECURITY: 'starttls',
    SMTP_USER: 'login@smtp-brevo.com',
    SMTP_PASSWORD: 'smtp-key-value',
    MAIL_FROM: 'remitente@correo.test',
  };

  it('reads a local server without TLS nor credentials, with a 10 s timeout by default', () => {
    expect(loadMailConfig(mailpit)).toEqual({
      appUrl: 'http://localhost:5173',
      smtp: {
        host: '127.0.0.1',
        port: 1025,
        security: 'none',
        from: 'no-reply@control-interno.test',
        timeoutMs: 10_000,
      },
    });
  });

  it('reads a provider with STARTTLS, its credentials and the optional timeout', () => {
    expect(loadMailConfig({ ...brevo, SMTP_TIMEOUT_MS: '5000' }).smtp).toEqual({
      host: 'smtp-relay.brevo.com',
      port: 587,
      security: 'starttls',
      auth: { user: 'login@smtp-brevo.com', pass: 'smtp-key-value' },
      from: 'remitente@correo.test',
      timeoutMs: 5000,
    });
  });

  it.each([
    ['plain SMTP outside this machine', { ...brevo, SMTP_SECURITY: 'none' }, 'SMTP_SECURITY'],
    ['a provider without credentials', { ...mailpit, SMTP_SECURITY: 'tls' }, 'SMTP_USER'],
    ['a user without password', { ...mailpit, SMTP_USER: 'login' }, 'SMTP_PASSWORD'],
    ['an unknown security mode', { ...mailpit, SMTP_SECURITY: 'ssl' }, 'SMTP_SECURITY'],
    ['a sender that is not an email', { ...mailpit, MAIL_FROM: 'Control Interno' }, 'MAIL_FROM'],
    ['no host', { ...mailpit, SMTP_HOST: undefined }, 'SMTP_HOST'],
  ])('rejects %s, naming the variable', (_case, env, variable) => {
    expect(() => loadMailConfig(env)).toThrow(variable);
  });

  it('never echoes the SMTP password', () => {
    let message = '';
    try {
      loadMailConfig({ ...brevo, SMTP_USER: undefined });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain('SMTP_USER');
    expect(message).not.toContain('smtp-key-value');
  });
});

describe('loadIdentityAdminConfig', () => {
  const keycloak = {
    OIDC_ISSUER_URL: 'http://localhost:8080/realms/control-interno',
    IDENTITY_ADMIN_PROVIDER: 'keycloak',
    IDENTITY_ADMIN_CLIENT_ID: 'control-interno-accounts',
    IDENTITY_ADMIN_CLIENT_SECRET: 'service-secret-value',
  };
  const zitadel = {
    ...keycloak,
    OIDC_ISSUER_URL: 'https://control.example.zitadel.cloud',
    IDENTITY_ADMIN_PROVIDER: 'zitadel',
    IDENTITY_ADMIN_ORGANIZATION_ID: '69629026806489455',
  };

  it('reads the service account of Keycloak with a 5 s timeout by default', () => {
    expect(loadIdentityAdminConfig(keycloak)).toEqual({
      provider: 'keycloak',
      issuer: 'http://localhost:8080/realms/control-interno',
      clientId: 'control-interno-accounts',
      clientSecret: 'service-secret-value',
      timeoutMs: 5000,
    });
  });

  it.each(['https://control.example.zitadel.cloud', 'https://control.example.zitadel.cloud/'])(
    'reads ZITADEL with its organization, and %s as the exact issuer of its tokens',
    (url) => {
      const env = { ...zitadel, OIDC_ISSUER_URL: url, IDENTITY_ADMIN_TIMEOUT_MS: '2500' };

      expect(loadIdentityAdminConfig(env)).toEqual({
        provider: 'zitadel',
        issuer: 'https://control.example.zitadel.cloud',
        clientId: 'control-interno-accounts',
        clientSecret: 'service-secret-value',
        organizationId: '69629026806489455',
        timeoutMs: 2500,
      });
    },
  );

  it.each([
    [
      'no provider',
      { ...keycloak, IDENTITY_ADMIN_PROVIDER: undefined },
      "IDENTITY_ADMIN_PROVIDER must be 'keycloak' or 'zitadel'",
    ],
    [
      'an unknown provider',
      { ...keycloak, IDENTITY_ADMIN_PROVIDER: 'auth0' },
      "IDENTITY_ADMIN_PROVIDER must be 'keycloak' or 'zitadel'",
    ],
    [
      'no client',
      { ...keycloak, IDENTITY_ADMIN_CLIENT_ID: undefined },
      'IDENTITY_ADMIN_CLIENT_ID is required',
    ],
    [
      'no secret',
      { ...keycloak, IDENTITY_ADMIN_CLIENT_SECRET: '' },
      'IDENTITY_ADMIN_CLIENT_SECRET is required',
    ],
    [
      'ZITADEL without its organization',
      { ...zitadel, IDENTITY_ADMIN_ORGANIZATION_ID: undefined },
      'IDENTITY_ADMIN_ORGANIZATION_ID is required',
    ],
    [
      'an http provider outside this machine',
      { ...zitadel, OIDC_ISSUER_URL: 'http://control.example.zitadel.cloud' },
      'OIDC_ISSUER_URL must use https',
    ],
  ])('rejects %s without echoing the secret', (_case, env, problem) => {
    expect(() => loadIdentityAdminConfig(env)).toThrow(problem);
    expect(() => loadIdentityAdminConfig(env)).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('service-secret-value') as string,
      }),
    );
  });
});

describe('loadPdfConfig', () => {
  it('reads where Gotenberg answers, with 60 s by default', () => {
    expect(loadPdfConfig({ GOTENBERG_URL: 'http://127.0.0.1:3001' })).toEqual({
      url: 'http://127.0.0.1:3001/',
      timeoutMs: 60_000,
    });
    expect(
      loadPdfConfig({ GOTENBERG_URL: 'https://pdf.example.gov.co', GOTENBERG_TIMEOUT_MS: '5000' }),
    ).toEqual({ url: 'https://pdf.example.gov.co/', timeoutMs: 5000 });
  });

  it.each([
    [undefined, 'GOTENBERG_URL is required'],
    ['http://pdf.example.gov.co', 'GOTENBERG_URL must use https outside localhost'],
  ])('refuses %s: the documents of an audit travel there', (url, message) => {
    expect(() => loadPdfConfig({ GOTENBERG_URL: url })).toThrow(message);
  });
});
