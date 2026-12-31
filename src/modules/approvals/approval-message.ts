import type { SlackBlock } from '../../services/slack/slack.types';

import {
  APPROVE_ACTION_ID,
  REJECT_ACTION_ID,
  RESEND_ACTION_ID,
  MAX_DISPLAY_LENGTH,
  MAX_HEADER_LENGTH,
  MAX_TEXT_BLOCK_LENGTH,
  MAX_BLOCKS,
  STATE_BLOCKS,
  EMPTY_VALUE,
  INVISIBLE_CHARACTER,
  EXPIRED_TEXT,
  OUTCOME_TEXTS,
} from './approval-constants';
import type { ApprovalDisplay, PendingPeriod, Decision } from './approval.types';

export function buildApprovalContent({ title, fields }: ApprovalDisplay) {
  const header = escapeInvisibleCharacters(title);
  const escapedFields = fields.map(({ label, value }) => ({
    label: escapeInvisibleCharacters(label),
    value: escapeInvisibleCharacters(value) || EMPTY_VALUE,
  }));
  const displayLength = escapedFields.reduce(
    (length, { label, value }) => length + label.length + value.length,
    header.length,
  );
  const blocks: SlackBlock[] = [
    { type: 'header', text: createPlainText(header) },
    ...escapedFields.flatMap(({ label, value }) => [
      { type: 'context', elements: [createPlainText(label)] },
      ...splitText(value).map((chunk) => ({ type: 'section', text: createPlainText(chunk), expand: true })),
    ]),
  ];

  if (
    header.length > MAX_HEADER_LENGTH ||
    displayLength > MAX_DISPLAY_LENGTH ||
    blocks.length > MAX_BLOCKS - STATE_BLOCKS
  ) {
    throw new Error('Change is too large to show in full for approval');
  }

  return blocks;
}

export function buildPendingMessage(
  content: SlackBlock[],
  token: string,
  { createdAt, expiresAt }: PendingPeriod,
) {
  const period = `Created ${formatDate(createdAt)}\nValid until ${formatDate(expiresAt)}`;

  return {
    text: 'A change needs approval',
    blocks: [
      ...content,
      { type: 'context', elements: [{ type: 'mrkdwn', text: period }] },
      {
        type: 'actions',
        elements: [
          createButton('Approve', APPROVE_ACTION_ID, token, 'primary'),
          createButton('Reject', REJECT_ACTION_ID, token, 'danger'),
        ],
      },
    ],
  };
}

export function buildExpiredMessage(content: SlackBlock[], approvalId: number) {
  return {
    text: EXPIRED_TEXT,
    blocks: [
      ...content,
      { type: 'section', text: { type: 'mrkdwn', text: EXPIRED_TEXT } },
      { type: 'actions', elements: [createButton('Send again', RESEND_ACTION_ID, String(approvalId))] },
    ],
  };
}

export function buildDecidedMessage(content: SlackBlock[], { outcome, decidedBy, resultUrl }: Decision) {
  const lines = [
    OUTCOME_TEXTS[outcome],
    decidedBy && `Decision by: <@${decidedBy}>`,
    resultUrl && formatResultUrl(resultUrl),
  ].filter(Boolean);

  return {
    text: OUTCOME_TEXTS[outcome],
    blocks: [...content, { type: 'section', text: { type: 'mrkdwn', text: lines.join('\n') } }],
  };
}

function formatDate(date: Date) {
  const seconds = Math.floor(date.getTime() / 1000);

  return `<!date^${seconds}^{date_short_pretty} {time}|${date.toISOString()}>`;
}

function formatResultUrl(resultUrl: string) {
  const url = URL.parse(resultUrl);

  return url?.protocol === 'https:' ? `<${url.href.replaceAll('&', '&amp;').replaceAll('|', '%7C')}>` : null;
}

function escapeInvisibleCharacters(text: string) {
  return text.replace(INVISIBLE_CHARACTER, (character) => {
    const codePoint = character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');

    return `\\u{${codePoint}}`;
  });
}

function splitText(text: string) {
  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = start + MAX_TEXT_BLOCK_LENGTH;

    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) {
      end -= 1;
    }

    chunks.push(text.slice(start, end));
    start = end;
  }

  return chunks;
}

function createPlainText(text: string) {
  return { type: 'plain_text', text, emoji: false };
}

function createButton(label: string, actionId: string, value: string, style?: 'primary' | 'danger') {
  return { type: 'button', text: createPlainText(label), action_id: actionId, style, value };
}
