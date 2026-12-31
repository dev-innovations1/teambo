import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { describeError, toStoredText, type Database } from '../../core/db/client';
import { approvals, webhookEvents } from '../../core/db/schema';
import type { WebhookEvent } from '../webhooks/webhook.types';
import {
  APPROVE_ACTION_ID,
  REJECT_ACTION_ID,
  RESEND_ACTION_ID,
  REFUSED_APPROVER_TEXT,
  USED_APPROVAL_TEXT,
  INTERRUPTED_EXECUTION_REASON,
} from './approval-constants';
import { createApprovalDelivery } from './approval-delivery';
import { buildApprovalContent, buildDecidedMessage, buildExpiredMessage } from './approval-message';
import { readApprovalTokenHash } from './approval-token';
import type { ApprovalAction, ApprovalRequest, ApprovalsOptions, Approval, ClickContext } from './approval.types';

export class ActionNotAppliedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionNotAppliedError';
  }
}

const clickSchema = z.object({
  type: z.literal('block_actions'),
  user: z.object({ id: z.string().min(1) }),
  channel: z.object({ id: z.string().min(1) }),
  message: z.object({ ts: z.string().min(1) }),
  actions: z.tuple(
    [
      z.object({
        action_id: z.enum([APPROVE_ACTION_ID, REJECT_ACTION_ID, RESEND_ACTION_ID]),
        value: z.string(),
      }),
    ],
    z.unknown(),
  ),
});

export async function requestApproval(
  database: Database,
  actions: ApprovalAction[],
  { action: actionName, arguments: proposedArguments, runId, webhookEventId }: ApprovalRequest,
) {
  const action = actions.find((candidate) => candidate.name === actionName);

  if (!action) {
    throw new Error(`Unknown action ${actionName}`);
  }

  const storedArguments: unknown = JSON.parse(JSON.stringify(action.argumentsSchema.parse(proposedArguments)));
  buildApprovalContent(action.describe(action.argumentsSchema.parse(storedArguments)));

  const [createdApproval] = await database
    .insert(approvals)
    .values({ runId, webhookEventId, action: action.name, arguments: storedArguments })
    .onConflictDoNothing({ target: [approvals.webhookEventId, approvals.action] })
    .returning({ id: approvals.id });

  if (createdApproval) {
    return { approvalId: createdApproval.id };
  }

  const [storedApproval] = await database
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.webhookEventId, webhookEventId!), eq(approvals.action, action.name)));

  return { approvalId: storedApproval.id };
}

export function createApprovals({
  database,
  slack,
  channelId,
  approverUserIds,
  actions,
  executions,
}: ApprovalsOptions) {
  for (const { name } of actions) {
    if (!Object.hasOwn(executions, name)) {
      throw new Error(`Action ${name} has no execution`);
    }
  }

  const { checkDueApprovals, startApprovalCheck } = createApprovalDelivery({
    database,
    slack,
    channelId,
    buildRequestedContent,
    showDecision,
  });

  async function handleApprovalClick(webhookEvent: WebhookEvent) {
    const click = clickSchema.safeParse(webhookEvent.payload);

    if (!click.success) {
      return;
    }

    const { user, channel, message, actions: clickedButtons } = click.data;
    const [{ action_id: buttonId, value }] = clickedButtons;
    const context = { channelId: channel.id, messageTs: message.ts, userId: user.id, eventId: webhookEvent.id };
    const isResend = buttonId === RESEND_ACTION_ID;
    const tokenHash = isResend ? undefined : readApprovalTokenHash(value);
    const approvalId = isResend ? Number(value) : undefined;

    if (!tokenHash && !(Number.isSafeInteger(approvalId) && approvalId! > 0)) {
      return;
    }

    if (!approverUserIds.includes(user.id)) {
      await notifyUser(context, REFUSED_APPROVER_TEXT);
      return;
    }

    if (!tokenHash) {
      await resendApproval(context, approvalId!);
      return;
    }

    const isApproved = buttonId === APPROVE_ACTION_ID;
    const claimedApproval = await claimApproval(context, tokenHash, isApproved);

    if (!claimedApproval) {
      await handleUnclaimedClick(context, tokenHash);
      return;
    }

    if (!isApproved) {
      await showDecision(context, claimedApproval);
      return;
    }

    const executionResult = await executeApproval(claimedApproval);
    await recordExecutionResult(claimedApproval.id, executionResult);
    await showDecision(context, { ...claimedApproval, ...executionResult });
  }

  async function claimApproval(
    { messageTs, userId, eventId }: ClickContext,
    tokenHash: string,
    isApproved: boolean,
  ) {
    const receivedAt = sql`(
      select ${webhookEvents.receivedAt} from ${webhookEvents} where ${webhookEvents.id} = ${eventId}
    )`;

    const [claimedApproval] = await database
      .update(approvals)
      .set({
        status: isApproved ? 'EXECUTING' : 'REJECTED',
        slackMessageTs: messageTs,
        decidedBy: userId,
        decidedAt: sql`now()`,
        decisionEventId: eventId,
        finishedAt: isApproved ? null : sql`now()`,
      })
      .where(
        and(
          eq(approvals.tokenHash, tokenHash),
          inArray(approvals.status, ['CREATED', 'PENDING', 'EXPIRED']),
          gt(approvals.expiresAt, receivedAt),
        ),
      )
      .returning();

    return claimedApproval;
  }

  async function handleUnclaimedClick(context: ClickContext, tokenHash: string) {
    const approval = await findApprovalByToken(tokenHash);
    const isRepeatedEvent = approval?.decisionEventId === context.eventId;
    const isOverdue = approval?.status === 'CREATED' || approval?.status === 'PENDING';

    if (!approval || (!isRepeatedEvent && !isOverdue && approval.status !== 'EXPIRED')) {
      await notifyUser(context, USED_APPROVAL_TEXT);
      return;
    }

    if (approval.status === 'EXECUTING') {
      await database
        .update(approvals)
        .set({ status: 'UNKNOWN', failureReason: INTERRUPTED_EXECUTION_REASON, finishedAt: sql`now()` })
        .where(and(eq(approvals.id, approval.id), eq(approvals.status, 'EXECUTING')));
    } else if (isOverdue) {
      await database
        .update(approvals)
        .set({ status: 'EXPIRED', slackMessageTs: context.messageTs, finishedAt: sql`now()` })
        .where(
          and(eq(approvals.id, approval.id), eq(approvals.tokenHash, tokenHash), eq(approvals.status, approval.status)),
        );
    }

    await showDecision(context, await findApprovalByToken(tokenHash));
  }

  async function resendApproval(context: ClickContext, approvalId: number) {
    const [resentApproval] = await database
      .update(approvals)
      .set({
        status: 'CREATED',
        tokenHash: null,
        expiresAt: null,
        failureReason: null,
        finishedAt: null,
        deliveryAttempts: 0,
        nextDeliveryAt: sql`now()`,
        slackMessageTs: context.messageTs,
      })
      .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'EXPIRED')))
      .returning({ id: approvals.id });

    if (resentApproval) {
      return;
    }

    const [approval] = await database
      .select({ status: approvals.status })
      .from(approvals)
      .where(eq(approvals.id, approvalId));

    if (approval?.status !== 'CREATED') {
      await notifyUser(context, USED_APPROVAL_TEXT);
    }
  }

  async function markInterruptedApprovalsUnknown() {
    await database
      .update(approvals)
      .set({ status: 'UNKNOWN', failureReason: INTERRUPTED_EXECUTION_REASON, finishedAt: sql`now()` })
      .where(eq(approvals.status, 'EXECUTING'));
  }

  async function findApprovalByToken(tokenHash: string) {
    const [approval] = await database.select().from(approvals).where(eq(approvals.tokenHash, tokenHash));

    return approval;
  }

  async function executeApproval(approval: Approval) {
    const action = actions.find((candidate) => candidate.name === approval.action);
    const parsedArguments = action?.argumentsSchema.safeParse(approval.arguments);

    if (!action || !parsedArguments?.success) {
      const failureReason = action ? 'Stored arguments do not match the action' : 'Unknown action';

      return { status: 'FAILED' as const, resultUrl: null, failureReason };
    }

    try {
      const { resultUrl = null } = await executions[action.name](parsedArguments.data as never);

      return { status: 'SUCCEEDED' as const, resultUrl, failureReason: null };
    } catch (error) {
      const status = error instanceof ActionNotAppliedError ? ('FAILED' as const) : ('UNKNOWN' as const);

      return { status, resultUrl: null, failureReason: toStoredText(describeError(error)) };
    }
  }

  async function recordExecutionResult(
    approvalId: number,
    executionResult: Awaited<ReturnType<typeof executeApproval>>,
  ) {
    await database
      .update(approvals)
      .set({ ...executionResult, finishedAt: sql`now()` })
      .where(and(eq(approvals.id, approvalId), inArray(approvals.status, ['EXECUTING', 'UNKNOWN'])));
  }

  function buildRequestedContent(approval: Approval) {
    const action = actions.find((candidate) => candidate.name === approval.action);

    if (!action) {
      throw new Error('Unknown action');
    }

    return buildApprovalContent(action.describe(action.argumentsSchema.parse(approval.arguments)));
  }

  function buildStoredContent(approval: Approval) {
    try {
      return buildRequestedContent(approval);
    } catch {
      return buildApprovalContent({ title: 'Change', fields: [{ label: 'Action', value: approval.action }] });
    }
  }

  async function showDecision(
    { channelId: messageChannelId, messageTs }: Pick<ClickContext, 'channelId' | 'messageTs'>,
    approval: Approval,
  ) {
    const { id, status, decidedBy, resultUrl } = approval;

    if (status === 'CREATED' || status === 'PENDING' || status === 'EXECUTING') {
      return;
    }

    try {
      const content = buildStoredContent(approval);
      const message =
        status === 'EXPIRED'
          ? buildExpiredMessage(content, id)
          : buildDecidedMessage(content, { outcome: status, decidedBy, resultUrl });

      await slack.updateMessage({ channelId: messageChannelId, messageTs, ...message });
    } catch (error) {
      console.error(`Approval ${id} message was not updated: ${describeError(error)}`);
    }
  }

  async function notifyUser({ channelId: clickChannelId, userId }: ClickContext, text: string) {
    try {
      await slack.postEphemeral({ channelId: clickChannelId, userId, text });
    } catch (error) {
      console.error(`Approval notice was not sent: ${describeError(error)}`);
    }
  }

  return {
    requestApproval: (request: ApprovalRequest) => requestApproval(database, actions, request),
    handleApprovalClick,
    checkDueApprovals,
    startApprovalCheck,
    markInterruptedApprovalsUnknown,
  };
}
