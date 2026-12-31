import { and, asc, eq, lte, sql } from 'drizzle-orm';

import { describeError, toStoredText } from '../../core/db/client';
import { approvals } from '../../core/db/schema';
import {
  APPROVAL_TTL_HOURS,
  CHECK_INTERVAL_MS,
  MAX_DELIVERY_ATTEMPTS,
  DELIVERY_BACKOFF_SECONDS,
  EXHAUSTED_DELIVERY_REASON,
} from './approval-constants';
import { buildPendingMessage } from './approval-message';
import { createApprovalToken, hashApprovalToken } from './approval-token';
import type { Approval, ApprovalDeliveryOptions } from './approval.types';

export function createApprovalDelivery({
  database,
  slack,
  channelId,
  buildRequestedContent,
  showDecision,
}: ApprovalDeliveryOptions) {
  async function checkDueApprovals(signal?: AbortSignal) {
    await deliverDueApprovals(signal);
    await expireOverdueApprovals(signal);
  }

  async function deliverDueApprovals(signal?: AbortSignal) {
    const dueApprovals = await database
      .select()
      .from(approvals)
      .where(and(eq(approvals.status, 'CREATED'), lte(approvals.nextDeliveryAt, sql`now()`)))
      .orderBy(asc(approvals.id));

    for (const approval of dueApprovals) {
      if (signal?.aborted) {
        return;
      }

      try {
        await deliverApproval(approval);
      } catch (error) {
        console.error(`Approval ${approval.id} was not delivered: ${describeError(error)}`);
      }
    }
  }

  async function deliverApproval(approval: Approval) {
    if (approval.deliveryAttempts >= MAX_DELIVERY_ATTEMPTS) {
      await abandonDelivery(approval, EXHAUSTED_DELIVERY_REASON);
      return;
    }

    const token = createApprovalToken();
    const tokenHash = hashApprovalToken(token);
    const [attempt] = await database
      .update(approvals)
      .set({
        tokenHash,
        expiresAt: sql`now() + make_interval(hours => ${APPROVAL_TTL_HOURS})`,
        deliveryAttempts: sql`${approvals.deliveryAttempts} + 1`,
        nextDeliveryAt: sql`now() + make_interval(
          secs => ${DELIVERY_BACKOFF_SECONDS} * power(2, ${approvals.deliveryAttempts})
        )`,
      })
      .where(
        and(eq(approvals.id, approval.id), eq(approvals.status, 'CREATED'), lte(approvals.nextDeliveryAt, sql`now()`)),
      )
      .returning();

    if (!attempt) {
      return;
    }

    try {
      const messageTs = await sendPendingMessage(attempt, token);

      await database
        .update(approvals)
        .set({ status: 'PENDING', slackMessageTs: messageTs })
        .where(and(eq(approvals.id, attempt.id), eq(approvals.status, 'CREATED'), eq(approvals.tokenHash, tokenHash)));
    } catch (error) {
      if (attempt.deliveryAttempts >= MAX_DELIVERY_ATTEMPTS) {
        await abandonDelivery(attempt, describeError(error));
      }

      throw error;
    }
  }

  async function sendPendingMessage(approval: Approval, token: string) {
    const content = buildRequestedContent(approval);
    const { createdAt, expiresAt, slackMessageTs } = approval;
    const message = buildPendingMessage(content, token, { createdAt, expiresAt: expiresAt! });

    if (!slackMessageTs) {
      const { messageTs } = await slack.postMessage({ channelId, ...message });

      return messageTs;
    }

    await slack.updateMessage({ channelId, messageTs: slackMessageTs, ...message });

    return slackMessageTs;
  }

  async function abandonDelivery({ id, tokenHash, slackMessageTs }: Approval, failureReason: string) {
    await database
      .update(approvals)
      .set({
        status: slackMessageTs ? 'EXPIRED' : 'CANCELLED',
        tokenHash: slackMessageTs ? tokenHash : null,
        failureReason: toStoredText(failureReason),
        finishedAt: sql`now()`,
      })
      .where(and(eq(approvals.id, id), eq(approvals.status, 'CREATED'), eq(approvals.tokenHash, tokenHash!)));
  }

  async function expireOverdueApprovals(signal?: AbortSignal) {
    const overdueCondition = and(eq(approvals.status, 'PENDING'), lte(approvals.expiresAt, sql`now()`));
    const overdueApprovals = await database
      .select({ id: approvals.id })
      .from(approvals)
      .where(overdueCondition)
      .orderBy(asc(approvals.id));

    for (const { id } of overdueApprovals) {
      if (signal?.aborted) {
        return;
      }

      try {
        const [expiredApproval] = await database
          .update(approvals)
          .set({ status: 'EXPIRED', finishedAt: sql`now()` })
          .where(and(eq(approvals.id, id), overdueCondition))
          .returning();

        if (expiredApproval?.slackMessageTs) {
          const messageLocation = { channelId, messageTs: expiredApproval.slackMessageTs };
          await showDecision(messageLocation, expiredApproval);
          const [currentApproval] = await database.select().from(approvals).where(eq(approvals.id, id));

          if (currentApproval.status !== 'EXPIRED') {
            await showDecision(messageLocation, currentApproval);
          }
        }
      } catch (error) {
        console.error(`Approval ${id} was not expired: ${describeError(error)}`);
      }
    }
  }

  function startApprovalCheck() {
    const stopController = new AbortController();
    let activeCheck: Promise<void> | undefined;

    function check() {
      activeCheck ??= checkDueApprovals(stopController.signal)
        .catch((error: unknown) => {
          console.error(`Approval check failed: ${describeError(error)}`);
        })
        .finally(() => {
          activeCheck = undefined;
        });
    }

    check();
    const checkTimer = setInterval(check, CHECK_INTERVAL_MS);

    return async function stopApprovalCheck() {
      clearInterval(checkTimer);
      stopController.abort();
      await activeCheck;
    };
  }

  return { checkDueApprovals, startApprovalCheck };
}
