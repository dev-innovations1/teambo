import { z } from 'zod';

const databaseUrlSchema = z.url({ protocol: /^postgres(ql)?$/ });
const redisUrlSchema = z.url({ protocol: /^rediss?$/ });
const webhookSecretSchema = z.string().min(16);
const slackUserIdListSchema = z
  .string()
  .regex(/^\s*[UW][A-Z0-9]+\s*(?:,\s*[UW][A-Z0-9]+\s*)*$/)
  .transform((userIdList) => userIdList.split(',').map((userId) => userId.trim()));

const webEnvSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
  REDIS_URL: redisUrlSchema,
  SLACK_SIGNING_SECRET: webhookSecretSchema,
  GITHUB_WEBHOOK_SECRET: webhookSecretSchema,
  JIRA_WEBHOOK_SECRET: webhookSecretSchema,
});

const workerEnvSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
  REDIS_URL: redisUrlSchema,
  ANTHROPIC_API_KEY: z.string().min(1),
  SLACK_BOT_TOKEN: z.string().min(1),
  SLACK_APPROVAL_CHANNEL_ID: z.string().min(1),
  SLACK_APPROVER_USER_IDS: slackUserIdListSchema,
});

const migrationEnvSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
});

function parseEnv<Schema extends z.ZodType>(schema: Schema, source: NodeJS.ProcessEnv): z.infer<Schema> {
  const parsedEnv = schema.safeParse(source);

  if (!parsedEnv.success) {
    const variableNames = [...new Set(parsedEnv.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`Invalid environment variables: ${variableNames.join(', ')}`);
  }

  return parsedEnv.data;
}

export function parseWebEnv(source: NodeJS.ProcessEnv = process.env) {
  return parseEnv(webEnvSchema, source);
}

export function parseWorkerEnv(source: NodeJS.ProcessEnv = process.env) {
  return parseEnv(workerEnvSchema, source);
}

export function parseMigrationEnv(source: NodeJS.ProcessEnv = process.env) {
  return parseEnv(migrationEnvSchema, source);
}
