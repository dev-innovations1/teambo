import { describe, expect, it } from 'vitest';

import { parseWebEnv } from './env';

const webhookSecrets = {
  SLACK_SIGNING_SECRET: 'slack-test-secret-value',
  GITHUB_WEBHOOK_SECRET: 'github-test-secret-value',
  JIRA_WEBHOOK_SECRET: 'jira-test-secret-value',
};

describe('parseWebEnv', () => {
  it('accepts valid variables', () => {
    const source = {
      NODE_ENV: 'test' as const,
      DATABASE_URL: 'postgres://app:password@127.0.0.1:5432/app',
      REDIS_URL: 'redis://127.0.0.1:6379',
      ...webhookSecrets,
    };

    expect(parseWebEnv(source)).toEqual({
      DATABASE_URL: source.DATABASE_URL,
      REDIS_URL: source.REDIS_URL,
      ...webhookSecrets,
    });
  });

  it('rejects invalid variables without revealing their values', () => {
    const source = {
      NODE_ENV: 'test' as const,
      DATABASE_URL: 'mysql://app:leaked-password@127.0.0.1/app',
      REDIS_URL: 'redis://127.0.0.1:6379',
      ...webhookSecrets,
    };

    expect(() => parseWebEnv(source)).toThrow(/^Invalid environment variables: DATABASE_URL$/);
  });
});
