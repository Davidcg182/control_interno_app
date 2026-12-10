// Tests sit next to the code they test, so the inner layers may still import the test runner.
const testRunner = '(^|/)node_modules/vitest/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-cross-module',
      comment: 'A module never imports another; the composition root wires their ports.',
      severity: 'error',
      from: { path: '^modules/([^/]+)/' },
      to: { path: '^modules/', pathNot: '^modules/$1/' },
    },
    {
      name: 'domain-only-kernel',
      severity: 'error',
      from: { path: '^modules/([^/]+)/domain/' },
      to: { pathNot: ['^(modules/$1/domain/|packages/kernel/)', testRunner] },
    },
    {
      name: 'application-inward',
      severity: 'error',
      from: { path: '^modules/([^/]+)/application/' },
      to: { path: '^(modules/$1/(infrastructure|contracts)/|packages/(?!kernel/))' },
    },
    {
      name: 'application-no-npm',
      comment: 'Use cases depend on ports only; libraries live in adapters (infrastructure).',
      severity: 'error',
      from: { path: '^modules/[^/]+/application/' },
      to: { path: '(^|/)node_modules/', pathNot: testRunner },
    },
    {
      name: 'web-only-contracts',
      severity: 'error',
      from: { path: '^apps/web/' },
      to: { path: '^(modules/[^/]+/(?!contracts/)|packages/)' },
    },
    {
      name: 'api-no-domain',
      severity: 'error',
      from: { path: '^apps/api/' },
      to: { path: '^modules/[^/]+/domain/' },
    },
    {
      name: 'api-infrastructure-only-root',
      comment: 'Only the composition root may build infrastructure adapters.',
      severity: 'error',
      from: { path: '^apps/api/', pathNot: '^apps/api/src/composition-root\\.ts$' },
      to: { path: '^modules/[^/]+/infrastructure/' },
    },
    {
      name: 'kernel-no-external',
      severity: 'error',
      from: { path: '^packages/kernel/' },
      to: { pathNot: ['^packages/kernel/', testRunner], dependencyTypesNot: ['core'] },
    },
    {
      name: 'packages-no-inward',
      comment: 'Technical packages sit below modules and apps; they never depend on them.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^(modules|apps)/' },
    },
    {
      name: 'evaluation-public-entries',
      comment: 'The eval runner sees modules as the API does: application and contracts only.',
      severity: 'error',
      from: { path: '^evaluation/' },
      to: { path: '^(apps/|modules/[^/]+/(domain|infrastructure)/)' },
    },
    {
      name: 'no-evaluation-inward',
      comment: 'Product code never depends on the eval runner.',
      severity: 'error',
      from: { path: '^(modules|packages)/' },
      to: { path: '^evaluation/' },
    },
    {
      name: 'no-unresolvable',
      comment: 'An undeclared workspace package does not resolve, so path rules cannot see it.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '((^|/)tooling/boundaries/fixtures/|^apps/web/dist/)' },
    tsPreCompilationDeps: true,
    // Resolves the web's "@/" alias; only apps/web uses tsconfig paths.
    tsConfig: { fileName: 'apps/web/tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'types', 'node', 'default'],
      extensions: ['.ts', '.tsx', '.js'],
    },
  },
};
