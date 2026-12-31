import { eq, sql } from 'drizzle-orm';

import { describeError, type Database } from '../../core/db/client';
import { identityDirectories } from '../../core/db/schema';
import type { SlackClient, SlackUser } from '../../services/slack/slack-client';
import type { WebhookProvider } from '../../modules/webhooks/webhook.types';
import { REFRESH_INTERVAL_MS, SLACKBOT_USER_ID, MIN_NAME_LENGTH } from './masking-constants';
import type { KnownIdentity } from './masking.types';

export async function findIdentityDirectory(database: Database, source: WebhookProvider) {
  const [identityDirectory] = await database
    .select({ identities: identityDirectories.identities })
    .from(identityDirectories)
    .where(eq(identityDirectories.source, source));

  return identityDirectory?.identities;
}

async function saveIdentityDirectory(database: Database, source: WebhookProvider, identities: KnownIdentity[]) {
  await database
    .insert(identityDirectories)
    .values({ source, identities })
    .onConflictDoUpdate({ target: identityDirectories.source, set: { identities, refreshedAt: sql`now()` } });
}

function toKnownIdentity({ id, name, real_name: realName, profile }: SlackUser): KnownIdentity {
  const [displayName = id] = compactNames([profile?.real_name, realName, profile?.display_name, name]);
  const otherNames = compactNames([
    profile?.display_name,
    profile?.first_name,
    profile?.last_name,
    profile?.real_name,
    realName,
  ]);

  return { displayName, otherNames, identifiers: compactNames([id, name]) };
}

function compactNames(names: (string | undefined)[]) {
  return [...new Set(names.map((name) => name?.trim() ?? '').filter(isMaskableName))];
}

function isMaskableName(name: string) {
  return [...name].length >= MIN_NAME_LENGTH && /[\p{L}\p{N}]/u.test(name);
}

export async function refreshSlackIdentityDirectory(database: Database, slack: SlackClient) {
  const users = await slack.listUsers();
  const people = users.filter((user) => !user.is_bot && user.id !== SLACKBOT_USER_ID);

  await saveIdentityDirectory(database, 'slack', people.map(toKnownIdentity));
}

export function startIdentityRefresh(database: Database, slack: SlackClient) {
  let activeRefresh: Promise<void> | undefined;

  function refresh() {
    activeRefresh ??= refreshSlackIdentityDirectory(database, slack)
      .catch((error: unknown) => {
        console.error(`Slack identity refresh failed: ${describeError(error)}`);
      })
      .finally(() => {
        activeRefresh = undefined;
      });
  }

  refresh();
  const refreshTimer = setInterval(refresh, REFRESH_INTERVAL_MS);

  return async function stopIdentityRefresh() {
    clearInterval(refreshTimer);
    await activeRefresh;
  };
}
