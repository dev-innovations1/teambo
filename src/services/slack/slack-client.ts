import { z } from 'zod';

import {
  SLACK_API_URL,
  REQUEST_TIMEOUT_MS,
  USERS_PAGE_SIZE,
  MAX_USERS_PAGES,
  SLACK_ERROR_CODE,
} from './slack-constants';
import type { SlackClientOptions, SlackMessage } from './slack.types';

const statusSchema = z.object({ ok: z.boolean(), error: z.string().optional() });
const usersPageSchema = z.object({
  members: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().optional(),
      real_name: z.string().optional(),
      is_bot: z.boolean().optional(),
      profile: z
        .object({
          real_name: z.string().optional(),
          display_name: z.string().optional(),
          first_name: z.string().optional(),
          last_name: z.string().optional(),
        })
        .optional(),
    }),
  ),
  response_metadata: z.object({ next_cursor: z.string().optional() }).optional(),
});
const postedMessageSchema = z.object({ ts: z.string().min(1) });

export type SlackUser = z.infer<typeof usersPageSchema>['members'][number];

export type SlackClient = ReturnType<typeof createSlackClient>;

export function createSlackClient({
  botToken,
  fetch: sendRequest = fetch,
  baseUrl = SLACK_API_URL,
}: SlackClientOptions) {
  async function callSlack<Response>(
    method: string,
    body: URLSearchParams | Record<string, unknown>,
    responseSchema: z.ZodType<Response>,
  ) {
    const isForm = body instanceof URLSearchParams;
    let status: number;
    let responseJson: unknown;

    try {
      const response = await sendRequest(`${baseUrl}/${method}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${botToken}`,
          'content-type': isForm ? 'application/x-www-form-urlencoded' : 'application/json; charset=utf-8',
        },
        body: isForm ? body.toString() : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      status = response.status;
      responseJson = await response.json().catch(() => undefined);
    } catch {
      throw createSlackError(method, 'request_failed');
    }

    const slackStatus = statusSchema.safeParse(responseJson);

    if (slackStatus.data?.ok === false) {
      const errorCode = slackStatus.data.error ?? '';
      throw createSlackError(method, SLACK_ERROR_CODE.test(errorCode) ? errorCode : 'unknown_error');
    }

    const parsedResponse = responseSchema.safeParse(responseJson);

    if (status !== 200 || !slackStatus.success || !parsedResponse.success) {
      throw createSlackError(method, status === 200 ? 'invalid_response' : `http_${status}`);
    }

    return parsedResponse.data;
  }

  async function listUsers() {
    const users: SlackUser[] = [];
    const seenCursors = new Set<string>();
    let cursor = '';

    do {
      const query = new URLSearchParams({ limit: String(USERS_PAGE_SIZE), ...(cursor && { cursor }) });
      const usersPage = await callSlack('users.list', query, usersPageSchema);

      users.push(...usersPage.members);
      cursor = usersPage.response_metadata?.next_cursor ?? '';

      if (seenCursors.has(cursor) || seenCursors.size >= MAX_USERS_PAGES) {
        throw createSlackError('users.list', 'pagination_loop');
      }

      seenCursors.add(cursor);
    } while (cursor);

    return users;
  }

  async function postMessage({ channelId, text, blocks }: SlackMessage) {
    const { ts } = await callSlack(
      'chat.postMessage',
      { channel: channelId, text, blocks, unfurl_links: false, unfurl_media: false },
      postedMessageSchema,
    );

    return { messageTs: ts };
  }

  async function updateMessage({ channelId, messageTs, text, blocks }: SlackMessage & { messageTs: string }) {
    await callSlack('chat.update', { channel: channelId, ts: messageTs, text, blocks }, statusSchema);
  }

  async function postEphemeral({ channelId, userId, text }: { channelId: string; userId: string; text: string }) {
    await callSlack('chat.postEphemeral', { channel: channelId, user: userId, text }, statusSchema);
  }

  return { listUsers, postMessage, updateMessage, postEphemeral };
}

function createSlackError(method: string, errorCode: string) {
  return new Error(`Slack ${method} failed: ${errorCode}`);
}
