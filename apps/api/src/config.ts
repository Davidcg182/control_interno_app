import { z } from 'zod';

const loopbackHosts = new Set(['localhost', '127.0.0.1']);
const requiredOr =
  (message: string) =>
  (issue: { input?: unknown }): string =>
    issue.input === undefined ? 'is required' : message;
const required = z.string({ error: 'is required' }).min(1, 'is required');

// Plain http is only tolerated for a service on this machine (Keycloak or Gotenberg in development).
const secureUrl = z
  .url({ error: requiredOr('must be a URL') })
  .transform((value) => new URL(value))
  .refine((url) => url.protocol === 'https:' || loopbackHosts.has(url.hostname), {
    error: 'must use https outside localhost',
  });

const origin = z
  .url({ error: requiredOr('must be a URL') })
  .refine((value) => new URL(value).origin === value, {
    error: 'must be a bare origin such as https://host, without path or trailing slash',
  });

const environmentSchema = z.object({
  DATABASE_URL: required,
  OIDC_ISSUER_URL: secureUrl,
  OIDC_CLIENT_ID: required,
  OIDC_CLIENT_SECRET: required,
  PUBLIC_ORIGIN: origin,
  COOKIE_SECRET: z.string({ error: 'is required' }).min(32, 'must have at least 32 characters'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce
    .number({ error: 'must be a port number' })
    .int('must be a port number')
    .min(1, 'must be a port number')
    .max(65_535, 'must be a port number')
    .default(3100),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'], {
      error: 'must be one of fatal, error, warn, info, debug, trace',
    })
    .default('info'),
  TRUST_PROXY: z
    .enum(['true', 'false'], { error: "must be 'true' or 'false'" })
    .default('false')
    .transform((value) => value === 'true'),
});

const pdfEnvironmentSchema = z.object({
  GOTENBERG_URL: secureUrl,
  GOTENBERG_TIMEOUT_MS: z.coerce
    .number({ error: 'must be a number of milliseconds' })
    .int('must be a number of milliseconds')
    .positive('must be a number of milliseconds')
    .default(60_000),
});

export type Config = ReturnType<typeof loadConfig>;

// Fails at startup naming each wrong variable; values are never echoed, they may be secrets.
function parseEnvironment<T extends z.ZodType>(schema: T, env: Record<string, string | undefined>) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`);
    throw new Error(`Invalid configuration (see .env.example):\n${problems.join('\n')}`);
  }
  return parsed.data;
}

export function loadConfig(env: Record<string, string | undefined>) {
  const e = parseEnvironment(environmentSchema, env);
  return {
    databaseUrl: e.DATABASE_URL,
    oidc: {
      issuerUrl: e.OIDC_ISSUER_URL,
      clientId: e.OIDC_CLIENT_ID,
      clientSecret: e.OIDC_CLIENT_SECRET,
    },
    publicOrigin: e.PUBLIC_ORIGIN,
    cookieSecret: e.COOKIE_SECRET,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    trustProxy: e.TRUST_PROXY,
  };
}

// Read by the server only: the documents travel there to become a PDF.
export function loadPdfConfig(env: Record<string, string | undefined>) {
  const e = parseEnvironment(pdfEnvironmentSchema, env);
  return { url: e.GOTENBERG_URL.href, timeoutMs: e.GOTENBERG_TIMEOUT_MS };
}

const objectStorageEnvironmentSchema = z.object({
  DATABASE_URL: required,
  OBJECT_STORAGE_ENDPOINT: z.url({ error: requiredOr('must be a URL') }),
  OBJECT_STORAGE_REGION: required,
  OBJECT_STORAGE_BUCKET: required,
  OBJECT_STORAGE_ACCESS_KEY_ID: required,
  OBJECT_STORAGE_SECRET_ACCESS_KEY: required,
  OBJECT_STORAGE_TIMEOUT_MS: z.coerce
    .number({ error: 'must be a number of milliseconds' })
    .int('must be a number of milliseconds')
    .positive('must be a number of milliseconds')
    .default(10_000),
});

const objectStorageOf = (e: z.infer<typeof objectStorageEnvironmentSchema>) => ({
  endpoint: e.OBJECT_STORAGE_ENDPOINT,
  region: e.OBJECT_STORAGE_REGION,
  bucket: e.OBJECT_STORAGE_BUCKET,
  accessKeyId: e.OBJECT_STORAGE_ACCESS_KEY_ID,
  secretAccessKey: e.OBJECT_STORAGE_SECRET_ACCESS_KEY,
  timeoutMs: e.OBJECT_STORAGE_TIMEOUT_MS,
  // Garage needs path-style URLs; R2 accepts them too.
  forcePathStyle: true,
});

const hostList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((host) => host.trim())
      .filter(Boolean),
  )
  .refine((hosts) => hosts.length > 0 && hosts.every((host) => /^[a-z0-9.-]+$/.test(host)), {
    error: 'must be a comma-separated list of host names',
  });

const regulationsEnvironmentSchema = objectStorageEnvironmentSchema.extend({
  GEMINI_API_KEY: required,
  GEMINI_TIMEOUT_MS: z.coerce
    .number({ error: 'must be a number of milliseconds' })
    .int('must be a number of milliseconds')
    .positive('must be a number of milliseconds')
    .default(20_000),
  CORPUS_SOURCE_HOSTS: hostList.default([
    'cancilleria.gov.co',
    'funcionpublica.gov.co',
    'www.funcionpublica.gov.co',
    'secretariasenado.gov.co',
  ]),
});

// Read by the server and by the pnpm regulations commands. The key is passed on, never printed.
export function loadRegulationsConfig(env: Record<string, string | undefined>) {
  const e = parseEnvironment(regulationsEnvironmentSchema, env);
  return {
    databaseUrl: e.DATABASE_URL,
    objectStorage: objectStorageOf(e),
    gemini: { apiKey: e.GEMINI_API_KEY, timeoutMs: e.GEMINI_TIMEOUT_MS },
    sourceHosts: e.CORPUS_SOURCE_HOSTS,
  };
}

const draftingKeys = {
  'gemini-4-hydrogen': 'GEMINI_API_KEY',
  'claude-sonnet-5-6': 'CLAUDE_API_KEY',
} as const;
export type DraftingModel = keyof typeof draftingKeys;
const freeModel = 'gemini-4-hydrogen' as const satisfies DraftingModel;
const draftingModels = Object.keys(draftingKeys) as [DraftingModel, ...DraftingModel[]];

const assistantEnvironmentSchema = z.object({
  DRAFTING_MODEL: z
    .enum(draftingModels, { error: `must be one of ${draftingModels.join(', ')}` })
    .default(freeModel),
  // With the 10 s of the search, below the 125 s Cloudflare waits for an answer.
  DRAFTING_TIMEOUT_MS: z.coerce
    .number({ error: 'must be a number of milliseconds' })
    .int('must be a number of milliseconds')
    .positive('must be a number of milliseconds')
    .default(90_000),
});

// Read by what asks the model to write: the server and the evaluation of the suggestions.
export function loadAssistantConfig(env: Record<string, string | undefined>) {
  const { DRAFTING_MODEL: model, DRAFTING_TIMEOUT_MS: timeoutMs } = parseEnvironment(
    assistantEnvironmentSchema,
    env,
  );
  const keyName = draftingKeys[model];
  const keys = parseEnvironment(z.object({ [keyName]: required }), env);
  const backupKey = env[draftingKeys[freeModel]];
  return {
    model,
    apiKey: keys[keyName] ?? '',
    timeoutMs,
    ...(model !== freeModel && backupKey
      ? { backup: { model: freeModel, apiKey: backupKey, timeoutMs } }
      : {}),
  };
}

const mailEnvironmentSchema = z
  .object({
    PUBLIC_ORIGIN: origin,
    SMTP_HOST: required,
    SMTP_PORT: z.coerce
      .number({ error: 'must be a port number' })
      .int('must be a port number')
      .min(1, 'must be a port number')
      .max(65_535, 'must be a port number'),
    SMTP_SECURITY: z.enum(['tls', 'starttls', 'none'], {
      error: "must be one of 'tls', 'starttls' or 'none'",
    }),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    MAIL_FROM: z.email({ error: requiredOr('must be an email address') }),
    SMTP_TIMEOUT_MS: z.coerce
      .number({ error: 'must be a number of milliseconds' })
      .int('must be a number of milliseconds')
      .positive('must be a number of milliseconds')
      .default(10_000),
  })
  .superRefine((e, context) => {
    // Plain SMTP would carry the credentials and the messages in clear over the network.
    if (e.SMTP_SECURITY === 'none' && !loopbackHosts.has(e.SMTP_HOST)) {
      context.addIssue({
        code: 'custom',
        path: ['SMTP_SECURITY'],
        message: "may be 'none' only towards localhost",
      });
    }
    if (e.SMTP_SECURITY !== 'none' && e.SMTP_USER === undefined) {
      context.addIssue({ code: 'custom', path: ['SMTP_USER'], message: 'is required with TLS' });
    }
    if ((e.SMTP_USER === undefined) !== (e.SMTP_PASSWORD === undefined)) {
      const path = e.SMTP_USER === undefined ? 'SMTP_USER' : 'SMTP_PASSWORD';
      context.addIssue({ code: 'custom', path: [path], message: 'goes with the other credential' });
    }
  });

// Read by what sends email: the server and the invitation and reminder commands. The password is
// passed on to the SMTP adapter, never printed.
export function loadMailConfig(env: Record<string, string | undefined>) {
  const e = parseEnvironment(mailEnvironmentSchema, env);
  return {
    appUrl: e.PUBLIC_ORIGIN,
    smtp: {
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      security: e.SMTP_SECURITY,
      ...(e.SMTP_USER && e.SMTP_PASSWORD
        ? { auth: { user: e.SMTP_USER, pass: e.SMTP_PASSWORD } }
        : {}),
      from: e.MAIL_FROM,
      timeoutMs: e.SMTP_TIMEOUT_MS,
    },
  };
}

const identityAdminBase = z.object({
  OIDC_ISSUER_URL: secureUrl,
  IDENTITY_ADMIN_CLIENT_ID: required,
  IDENTITY_ADMIN_CLIENT_SECRET: required,
  IDENTITY_ADMIN_TIMEOUT_MS: z.coerce
    .number({ error: 'must be a number of milliseconds' })
    .int('must be a number of milliseconds')
    .positive('must be a number of milliseconds')
    .default(5000),
});

const identityAdminEnvironmentSchema = z.discriminatedUnion(
  'IDENTITY_ADMIN_PROVIDER',
  [
    identityAdminBase.extend({ IDENTITY_ADMIN_PROVIDER: z.literal('keycloak') }),
    identityAdminBase.extend({
      IDENTITY_ADMIN_PROVIDER: z.literal('zitadel'),
      IDENTITY_ADMIN_ORGANIZATION_ID: required,
    }),
  ],
  { error: "must be 'keycloak' or 'zitadel'" },
);

// Read by what creates or closes accounts: the server and the operator command. The issuer goes
// without a trailing slash, exactly as it comes in the tokens the identities are matched against.
export function loadIdentityAdminConfig(env: Record<string, string | undefined>) {
  const e = parseEnvironment(identityAdminEnvironmentSchema, env);
  const common = {
    issuer: e.OIDC_ISSUER_URL.href.replace(/\/$/, ''),
    clientId: e.IDENTITY_ADMIN_CLIENT_ID,
    clientSecret: e.IDENTITY_ADMIN_CLIENT_SECRET,
    timeoutMs: e.IDENTITY_ADMIN_TIMEOUT_MS,
  };
  return e.IDENTITY_ADMIN_PROVIDER === 'zitadel'
    ? { provider: 'zitadel' as const, ...common, organizationId: e.IDENTITY_ADMIN_ORGANIZATION_ID }
    : { provider: 'keycloak' as const, ...common };
}
