import { DrizzleQueryError, eq, sql } from 'drizzle-orm';

import { toStoredText, type Database } from '../../core/db/client';
import { calls, runs } from '../../core/db/schema';
import { INTERRUPTED_RUN_REASON } from './journal-constants';
import type { NewRun, NewCall } from './journal.types';

export async function startRun(database: Database, newRun: NewRun) {
  const [startedRun] = await database.insert(runs).values(newRun).returning({ id: runs.id });

  return startedRun.id;
}

export async function recordCall(database: Database, newCall: NewCall) {
  await writeCall(database, newCall).catch((error: Error) => {
    throw error instanceof DrizzleQueryError ? error : new DrizzleQueryError('record call', [], error);
  });
}

async function writeCall(database: Database, newCall: NewCall) {
  await database.transaction(async (transaction) => {
    await transaction.insert(calls).values({
      ...newCall,
      name: toStoredText(newCall.name),
      arguments: removeNullCharacters(newCall.arguments),
      failureReason: newCall.failureReason ? toStoredText(newCall.failureReason) : null,
    });

    if (newCall.kind === 'MODEL') {
      await transaction
        .update(runs)
        .set({
          inputTokens: sql`${runs.inputTokens} + ${newCall.inputTokens ?? 0}`,
          outputTokens: sql`${runs.outputTokens} + ${newCall.outputTokens ?? 0}`,
          cacheCreationInputTokens: sql`${runs.cacheCreationInputTokens} + ${newCall.cacheCreationInputTokens ?? 0}`,
          cacheReadInputTokens: sql`${runs.cacheReadInputTokens} + ${newCall.cacheReadInputTokens ?? 0}`,
          costUsd: sql`${runs.costUsd} + ${newCall.costUsd ?? 0}`,
        })
        .where(eq(runs.id, newCall.runId));
    }
  });
}

export async function markRunSucceeded(database: Database, runId: number) {
  await database
    .update(runs)
    .set({ status: 'SUCCEEDED', finishedAt: sql`now()` })
    .where(eq(runs.id, runId));
}

export async function markRunFailed(database: Database, runId: number, failureReason: string) {
  await database
    .update(runs)
    .set({ status: 'FAILED', failureReason: toStoredText(failureReason), finishedAt: sql`now()` })
    .where(eq(runs.id, runId));
}

export async function markInterruptedRunsFailed(database: Database) {
  await database
    .update(runs)
    .set({ status: 'FAILED', failureReason: INTERRUPTED_RUN_REASON, finishedAt: sql`now()` })
    .where(eq(runs.status, 'RUNNING'));
}

function removeNullCharacters(toolArguments: unknown) {
  if (toolArguments === undefined || toolArguments === null) {
    return null;
  }

  return JSON.parse(
    JSON.stringify(toolArguments, (_key, nested) =>
      typeof nested === 'string' ? nested.replaceAll('\u0000', '') : nested,
    ),
  );
}
