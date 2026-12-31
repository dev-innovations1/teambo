import type Anthropic from '@anthropic-ai/sdk';
import type { ClientOptions } from '@anthropic-ai/sdk';
import type { z } from 'zod';

import type { Database } from '../core/db/client';
import type { KnownIdentity } from './masking/masking.types';
import type { PersonalDataMasker } from './masking/personal-data-masker';
import type { DEFAULT_LIMITS } from './agent-constants';
import type { ClaudeGateway } from './claude-gateway';

export type ClaudeModel = 'claude-sonnet-5-6' | 'claude-haiku-5-5';

export interface TokenPrices {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

export interface ClaudeToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodType;
}

export interface ClaudeRequest {
  model: ClaudeModel;
  instructions: string;
  messages: Anthropic.MessageParam[];
  tools: ClaudeToolDefinition[];
  outputSchema: z.ZodType;
  maxTokens: number;
}

export interface ClaudeGatewayOptions {
  apiKey: string;
  fetch?: ClientOptions['fetch'];
}

export interface AgentTool<Input = unknown> extends ClaudeToolDefinition {
  inputSchema: z.ZodType<Input>;
  execute(input: Input): Promise<unknown>;
}

export interface AgentRunOptions<Output> {
  database: Database;
  claude: ClaudeGateway;
  workflow: string;
  webhookEventId?: number;
  model: ClaudeModel;
  instructions: string;
  task: string;
  tools: AgentTool[];
  outputSchema: z.ZodType<Output>;
  knownIdentities: KnownIdentity[];
  limits?: Partial<typeof DEFAULT_LIMITS>;
}

export interface RunContext<Output> extends AgentRunOptions<Output> {
  runId: number;
  masker: PersonalDataMasker;
}
