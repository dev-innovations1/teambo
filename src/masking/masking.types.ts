export interface KnownIdentity {
  displayName: string;
  otherNames?: string[];
  identifiers?: string[];
}

export type MaskCategory = 'SECRET' | 'TEXT' | 'EMAIL' | 'PERSON' | 'IP' | 'PHONE';

export interface PatternSource {
  category: MaskCategory;
  pattern: RegExp;
  isAccepted?: (matched: string) => boolean;
}

export interface PersonSource {
  category: 'PERSON';
  pattern: RegExp;
  personIndex: number;
}

export interface SensitiveSpan {
  start: number;
  end: number;
  category: MaskCategory;
  personIndex?: number;
}
