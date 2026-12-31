export const APPROVAL_TOKEN_PREFIX = 'apr_';
export const APPROVAL_TOKEN_BYTES = 32;
export const APPROVAL_TOKEN_PATTERN = /apr_[A-Za-z0-9_-]{43}/g;
export const APPROVAL_TOKEN_HASH_PREFIX = 'aprh_';
export const FORGED_TOKEN_HASH_PREFIX = 'aprx_';
export const APPROVAL_TOKEN_HASH_VALUE = /^aprh_([0-9a-f]{64})$/;

export const APPROVE_ACTION_ID = 'approval_approve';
export const REJECT_ACTION_ID = 'approval_reject';
export const RESEND_ACTION_ID = 'approval_resend';
export const MAX_DISPLAY_LENGTH = 12_000;
export const MAX_HEADER_LENGTH = 150;
export const MAX_TEXT_BLOCK_LENGTH = 3000;
export const MAX_BLOCKS = 50;
export const STATE_BLOCKS = 2;
export const EMPTY_VALUE = '(empty)';
export const INVISIBLE_CHARACTER =
  /(?![\n\t])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u{2800}]/gu;
export const EXPIRED_TEXT = 'Expired. The change was not executed.';
export const OUTCOME_TEXTS = {
  SUCCEEDED: 'Done.',
  FAILED: 'Failed: the change was not applied.',
  UNKNOWN: 'Result unknown. Check the target service manually.',
  REJECTED: 'Rejected.',
  CANCELLED: 'Cancelled.',
};

export const APPROVAL_TTL_HOURS = 4;
export const CHECK_INTERVAL_MS = 5000;
export const MAX_DELIVERY_ATTEMPTS = 6;
export const DELIVERY_BACKOFF_SECONDS = 10;
export const EXHAUSTED_DELIVERY_REASON = 'Delivery attempts exhausted';
export const REFUSED_APPROVER_TEXT = 'You cannot approve or reject these changes.';
export const USED_APPROVAL_TEXT = 'This approval has already been used or has expired.';
export const INTERRUPTED_EXECUTION_REASON = 'Interrupted: the execution did not report a result';
