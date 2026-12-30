import Anthropic, { APIConnectionError, APIError } from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';

import {
  REQUEST_TIMEOUT_MS,
  MAX_RETRIES,
  RETRYABLE_STATUSES,
  HAIKU_LONG_PROMPT_THRESHOLD,
  TOKENS_PER_PRICE_UNIT,
  SONNET_PRICES,
  HAIKU_PRICES,
  HAIKU_LONG_PROMPT_PRICES,
} from './agent-constants';
import type { ClaudeModel, ClaudeRequest, ClaudeGatewayOptions } from './agent.types';

export type ClaudeGateway = ReturnType<typeof createClaudeGateway>;

export function createClaudeGateway({ apiKey, fetch }: ClaudeGatewayOptions) {
  const client = new Anthropic({ apiKey, fetch, timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES });

  async function createMessage({ model, instructions, messages, tools, outputSchema, maxTokens }: ClaudeRequest) {
    const { type, schema } = zodOutputFormat(outputSchema);
    const message = await client.messages.create({
      model,
      max_tokens: maxTokens,
      system: instructions,
      messages,
      tools: tools.map(({ name, description, inputSchema }) => ({
        name,
        description,
        strict: true,
        input_schema: zodOutputFormat(inputSchema).schema as Anthropic.Tool.InputSchema,
      })),
      output_config: { effort: 'medium', format: { type, schema } },
      cache_control: { type: 'ephemeral' },
    });

    return { message, costUsd: calculateCostUsd(model, message.usage) };
  }

  return { createMessage };
}

export function describeClaudeError(error: unknown) {
  return {
    isRetryable:
      error instanceof APIConnectionError ||
      (error instanceof APIError &&
        error.status !== undefined &&
        (RETRYABLE_STATUSES.includes(error.status) || error.status >= 500)),
    requestId: error instanceof APIError ? (error.requestID ?? null) : null,
  };
}

function calculateCostUsd(model: ClaudeModel, usage: Anthropic.Usage) {
  const cacheWriteTokens = usage.cache_creation_input_tokens ?? 0;
  const cacheReadTokens = usage.cache_read_input_tokens ?? 0;
  const prices = getPrices(model, usage.input_tokens + cacheWriteTokens + cacheReadTokens);

  return (
    (usage.input_tokens * prices.input +
      usage.output_tokens * prices.output +
      cacheWriteTokens * prices.cacheWrite +
      cacheReadTokens * prices.cacheRead) /
    TOKENS_PER_PRICE_UNIT
  );
}

function getPrices(model: ClaudeModel, promptTokens: number) {
  if (model === 'claude-sonnet-5-6') {
    return SONNET_PRICES;
  }

  return promptTokens > HAIKU_LONG_PROMPT_THRESHOLD ? HAIKU_LONG_PROMPT_PRICES : HAIKU_PRICES;
}
