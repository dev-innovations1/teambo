import type { z } from 'zod';

import type { Database } from '../../core/db/client';
import type { approvals } from '../../core/db/schema';
import type { SlackClient } from '../../services/slack/slack-client';
import type { SlackBlock } from '../../services/slack/slack.types';
import type { OUTCOME_TEXTS } from './approval-constants';

export interface ApprovalDisplay {
  title: string;
  fields: { label: string; value: string }[];
}

export type ApprovalOutcome = keyof typeof OUTCOME_TEXTS;

export interface PendingPeriod {
  createdAt: Date;
  expiresAt: Date;
}

export interface Decision {
  outcome: ApprovalOutcome;
  decidedBy: string | null;
  resultUrl: string | null;
}

export interface ApprovalAction<Arguments = unknown> {
  name: string;
  argumentsSchema: z.ZodType<Arguments>;
  describe(actionArguments: Arguments): ApprovalDisplay;
}

export type ApprovalExecution<Arguments = never> = (
  actionArguments: Arguments,
) => Promise<{ resultUrl?: string }>;

export interface ApprovalRequest {
  action: string;
  arguments: unknown;
  runId?: number;
  webhookEventId?: number;
}

export interface ApprovalsOptions {
  database: Database;
  slack: SlackClient;
  channelId: string;
  approverUserIds: string[];
  actions: ApprovalAction[];
  executions: Record<string, ApprovalExecution>;
}

export type Approval = typeof approvals.$inferSelect;

export interface ClickContext {
  channelId: string;
  messageTs: string;
  userId: string;
  eventId: number;
}

export interface ApprovalDeliveryOptions {
  database: Database;
  slack: SlackClient;
  channelId: string;
  buildRequestedContent: (approval: Approval) => SlackBlock[];
  showDecision: (location: Pick<ClickContext, 'channelId' | 'messageTs'>, approval: Approval) => Promise<void>;
}
