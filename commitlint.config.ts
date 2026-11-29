import { RuleConfigSeverity, type UserConfig } from '@commitlint/types';

const config: UserConfig = {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      RuleConfigSeverity.Error,
      'always',
      [
        'api',
        'web',
        'platform',
        'audits',
        'kernel',
        'database',
        'extractor',
        'evaluation',
        'infra',
        'ci',
        'deps',
        'docs',
        'repo',
      ],
    ],
  },
};

export default config;
