import type Anthropic from '@anthropic-ai/sdk';
import { DrizzleQueryError } from 'drizzle-orm';

import { describeError, type Database } from '../core/db/client';
import { markRunFailed, markRunSucceeded, recordCall, startRun } from './journal/run-journal';
import { findIdentityDirectory } from './masking/identity-directory';
import { createPersonalDataMasker } from './masking/personal-data-masker';
import { FALLBACK_MODEL, TOOL_ERROR_MAX_LENGTH, UNTRUSTED_DATA_NOTE, DEFAULT_LIMITS } from './agent-constants';
import type { ClaudeModel, AgentTool, AgentRunOptions, RunContext } from './agent.types';
import { describeClaudeError } from './claude-gateway';

export class AgentRunError extends Error {
  readonly isRetryable: boolean;

  constructor(message: string, { isRetryable = false }: { isRetryable?: boolean } = {}) {
    super(message);
    this.name = 'AgentRunError';
    this.isRetryable = isRetryable;
  }
}

export async function runAgent<Output>(options: AgentRunOptions<Output>) {
  const { database, workflow, webhookEventId, model, knownIdentities } = options;
  const storedIdentities = await loadStoredIdentities(database);
  const masker = createPersonalDataMasker([...storedIdentities, ...knownIdentities]);
  const runId = await startRun(database, { workflow, webhookEventId, model });

  try {
    const output = await runToolLoop({ ...options, runId, masker });
    await markRunSucceeded(database, runId);

    return { runId, output, restoreText: masker.restoreText };
  } catch (error) {
    const failureReason = masker.maskText(describeError(error));

    await markRunFailed(database, runId, failureReason).catch((recordError: unknown) => {
      console.error(`Run ${runId} failure was not recorded: ${masker.maskText(describeError(recordError))}`);
    });

    throw new AgentRunError(failureReason, { isRetryable: isRetryableError(error) });
  }
}

async function loadStoredIdentities(database: Database) {
  const identities = await findIdentityDirectory(database, 'slack').catch((error: unknown) => {
    throw new AgentRunError(`Identity directory was not read: ${describeError(error)}`, { isRetryable: true });
  });

  if (!identities) {
    throw new AgentRunError('Slack identity directory is not loaded yet', { isRetryable: true });
  }

  return identities;
}

function isRetryableError(error: unknown) {
  if (error instanceof AgentRunError) {
    return error.isRetryable;
  }

  return error instanceof DrizzleQueryError || describeClaudeError(error).isRetryable;
}

async function runToolLoop<Output>(context: RunContext<Output>): Promise<Output> {
  const limits = { ...DEFAULT_LIMITS, ...context.limits };
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: context.masker.maskText(context.task) }];
  let model = context.model;
  let totalTokens = 0;
  let totalCostUsd = 0;

  for (let step = 1; ; step += 1) {
    const { message, costUsd } = await requestModel(context, model, messages, limits.maxOutputTokens);

    totalCostUsd += costUsd;
    totalTokens +=
      message.usage.input_tokens +
      message.usage.output_tokens +
      (message.usage.cache_creation_input_tokens ?? 0) +
      (message.usage.cache_read_input_tokens ?? 0);

    if (message.stop_reason === 'end_turn') {
      return readOutput(context, message);
    }

    const isFallbackNeeded = message.stop_reason === 'refusal' && model !== FALLBACK_MODEL;

    if (message.stop_reason !== 'tool_use' && !isFallbackNeeded) {
      throw new AgentRunError(`Model stopped with ${message.stop_reason}`);
    }

    if (step >= limits.maxSteps) {
      throw new AgentRunError(`Step limit of ${limits.maxSteps} reached`);
    }

    if (totalTokens > limits.maxTotalTokens) {
      throw new AgentRunError(`Token limit of ${limits.maxTotalTokens} exceeded`);
    }

    if (totalCostUsd > limits.maxCostUsd) {
      throw new AgentRunError(`Cost limit of $${limits.maxCostUsd} exceeded`);
    }

    if (isFallbackNeeded) {
      model = FALLBACK_MODEL;
      continue;
    }

    messages.push({ role: 'assistant', content: message.content });
    messages.push({ role: 'user', content: await runToolCalls(context, message) });
  }
}

async function requestModel<Output>(
  { database, claude, runId, masker, instructions, tools, outputSchema }: RunContext<Output>,
  model: ClaudeModel,
  messages: Anthropic.MessageParam[],
  maxTokens: number,
) {
  const startedAt = new Date();
  const call = { runId, kind: 'MODEL' as const, startedAt };

  const response = await claude
    .createMessage({
      model,
      instructions: `${instructions}\n\n${UNTRUSTED_DATA_NOTE}`,
      messages,
      tools,
      outputSchema,
      maxTokens,
    })
    .catch(async (error: unknown) => {
      await recordCall(database, {
        ...call,
        name: model,
        status: 'FAILED',
        requestId: describeClaudeError(error).requestId,
        failureReason: masker.maskText(describeError(error)),
        finishedAt: new Date(),
      });
      throw error;
    });

  const { message, costUsd } = response;
  const isUsable = message.stop_reason === 'end_turn' || message.stop_reason === 'tool_use';

  await recordCall(database, {
    ...call,
    name: message.model,
    status: isUsable ? 'SUCCEEDED' : 'FAILED',
    stopReason: message.stop_reason,
    requestId: message._request_id,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
    cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
    cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
    costUsd,
    failureReason: isUsable ? null : `Model stopped with ${message.stop_reason}`,
    finishedAt: new Date(),
  });

  return response;
}

function readOutput<Output>({ masker, outputSchema }: RunContext<Output>, message: Anthropic.Message) {
  const responseText = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  let responseJson: unknown;

  try {
    responseJson = JSON.parse(responseText);
  } catch {
    throw new AgentRunError('Model response is not valid JSON');
  }

  const parsedOutput = outputSchema.safeParse(responseJson);

  if (!parsedOutput.success) {
    const invalidPaths = parsedOutput.error.issues.map((issue) => issue.path.join('.') || '(root)');
    throw new AgentRunError(`Model response does not match the output schema at: ${invalidPaths.join(', ')}`);
  }

  masker.restoreText(JSON.stringify(parsedOutput.data));

  return parsedOutput.data;
}

async function runToolCalls<Output>(context: RunContext<Output>, message: Anthropic.Message) {
  const toolResults: Anthropic.ToolResultBlockParam[] = [];

  for (const block of message.content) {
    if (block.type === 'tool_use') {
      toolResults.push(await runToolCall(context, block));
    }
  }

  return toolResults;
}

async function runToolCall<Output>(
  { database, runId, masker, tools }: RunContext<Output>,
  { id, name, input }: Anthropic.ToolUseBlock,
): Promise<Anthropic.ToolResultBlockParam> {
  const startedAt = new Date();
  let content: string;
  let failureReason: string | null = null;

  try {
    const result = await executeTool(tools, name, input);
    content = JSON.stringify({ source: name, result: masker.maskValue(JSON.parse(JSON.stringify(result ?? null))) });
  } catch (error) {
    failureReason = masker.maskText(describeError(error)).slice(0, TOOL_ERROR_MAX_LENGTH);
    content = JSON.stringify({ source: name, error: failureReason });
  }

  await recordCall(database, {
    runId,
    kind: 'TOOL',
    name,
    status: failureReason === null ? 'SUCCEEDED' : 'FAILED',
    arguments: input,
    failureReason,
    startedAt,
    finishedAt: new Date(),
  });

  return { type: 'tool_result', tool_use_id: id, content, is_error: failureReason !== null };
}

async function executeTool(tools: AgentTool[], name: string, input: unknown) {
  const tool = tools.find((candidate) => candidate.name === name);

  if (!tool) {
    throw new Error(`Unknown tool: ${name}`);
  }

  const parsedInput = tool.inputSchema.safeParse(input);

  if (!parsedInput.success) {
    const issues = parsedInput.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`);
    throw new Error(`Invalid tool input: ${issues.join('; ')}`);
  }

  return tool.execute(parsedInput.data);
}
