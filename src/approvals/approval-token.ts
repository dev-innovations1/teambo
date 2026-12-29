import { createHash, randomBytes } from 'node:crypto';

import {
  APPROVAL_TOKEN_PREFIX,
  APPROVAL_TOKEN_BYTES,
  APPROVAL_TOKEN_PATTERN,
  APPROVAL_TOKEN_HASH_PREFIX,
  FORGED_TOKEN_HASH_PREFIX,
  APPROVAL_TOKEN_HASH_VALUE,
} from './approval-constants';

export function createApprovalToken() {
  return `${APPROVAL_TOKEN_PREFIX}${randomBytes(APPROVAL_TOKEN_BYTES).toString('base64url')}`;
}

export function hashApprovalToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function replaceApprovalTokens(text: string) {
  return text
    .replaceAll(APPROVAL_TOKEN_HASH_PREFIX, FORGED_TOKEN_HASH_PREFIX)
    .replace(APPROVAL_TOKEN_PATTERN, (token) => `${APPROVAL_TOKEN_HASH_PREFIX}${hashApprovalToken(token)}`);
}

export function readApprovalTokenHash(replacedValue: string) {
  return APPROVAL_TOKEN_HASH_VALUE.exec(replacedValue)?.[1];
}
