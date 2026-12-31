import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Database } from '../../core/db/client';
import { createSlackClient } from '../../services/slack/slack-client';
import { findIdentityDirectory, refreshSlackIdentityDirectory } from './identity-directory';

const client = new PGlite();
const testDatabase = drizzle({ client });
const database = testDatabase as unknown as Database;

const firstPage = {
  ok: true,
  members: [
    { id: 'U1', name: 'ada', profile: { real_name: 'Ada Lovelace', first_name: 'Ada', last_name: 'Lovelace' } },
    { id: 'B1', name: 'deploy-bot', is_bot: true },
  ],
  response_metadata: { next_cursor: 'page-2' },
};
const secondPage = {
  ok: true,
  members: [{ id: 'U2', name: 'grace', deleted: true, real_name: 'Grace Hopper', profile: { last_name: '.' } }],
};

function createFakeSlack(...pages: object[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  pages.forEach((page) => fetch.mockResolvedValueOnce(Response.json(page)));

  return createSlackClient({ botToken: 'test-token', fetch });
}

const expectedIdentities = [
  { displayName: 'Ada Lovelace', otherNames: ['Ada', 'Lovelace', 'Ada Lovelace'], identifiers: ['U1', 'ada'] },
  { displayName: 'Grace Hopper', otherNames: ['Grace Hopper'], identifiers: ['U2', 'grace'] },
];

describe('refreshSlackIdentityDirectory', () => {
  beforeAll(async () => {
    await migrate(testDatabase, { migrationsFolder: 'drizzle' });
  }, 30_000);

  afterAll(async () => {
    await client.close();
  });

  it('stores the people from every page', async () => {
    await refreshSlackIdentityDirectory(database, createFakeSlack(firstPage, secondPage));

    expect(await findIdentityDirectory(database, 'slack')).toEqual(expectedIdentities);
  });

  it('keeps the previous list when a page fails', async () => {
    const slack = createFakeSlack(firstPage, { ok: false, error: 'ratelimited' });

    await expect(refreshSlackIdentityDirectory(database, slack)).rejects.toThrow(
      'Slack users.list failed: ratelimited',
    );
    expect(await findIdentityDirectory(database, 'slack')).toEqual(expectedIdentities);
  });
});
