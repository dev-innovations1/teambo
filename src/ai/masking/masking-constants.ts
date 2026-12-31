import type { MaskCategory } from './masking.types';

export const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
export const SLACKBOT_USER_ID = 'USLACKBOT';
export const MIN_NAME_LENGTH = 2;
export const CATEGORY_PRIORITY: MaskCategory[] = ['SECRET', 'TEXT', 'EMAIL', 'PERSON', 'IP', 'PHONE'];
export const PLACEHOLDER_PATTERN = /\[(?:PERSON|EMAIL|PHONE|IP|SECRET|TEXT)_\d+\]/g;
export const SPACELESS_SCRIPTS = ['Han', 'Hiragana', 'Katakana', 'Thai', 'Lao', 'Khmer', 'Myanmar']
  .map((script) => `\\p{scx=${script}}`)
  .join('');
export const SPACELESS_CHARACTER = new RegExp(`[${SPACELESS_SCRIPTS}]`, 'u');
export const WORD_CHARACTER = `[[\\p{L}\\p{M}\\p{N}_]--[${SPACELESS_SCRIPTS}]]`;
export const SECRET_KEYWORDS = 'password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|authorization';
export const SECRET_KEY = new RegExp(`(?:${SECRET_KEYWORDS})$`, 'i');
export const SECRET_ASSIGNMENT = `(?:${SECRET_KEYWORDS})["']?[ \\t]*[:=][ \\t]*(?:(?:Bearer|Basic|Token) +)?`;
export const CODE_EXPRESSION =
  /^(?:(?:string|number|boolean|unknown|any|undefined|null|true|false|await|new)(?![\w$])[^\w$]*$|[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\(|[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)+[)\]}>[.:!?|]*$)/;
