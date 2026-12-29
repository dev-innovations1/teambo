import { isIPv6 } from 'node:net';

import {
  CATEGORY_PRIORITY,
  PLACEHOLDER_PATTERN,
  SPACELESS_CHARACTER,
  WORD_CHARACTER,
  SECRET_KEY,
  SECRET_ASSIGNMENT,
  CODE_EXPRESSION,
} from './masking-constants';
import type { KnownIdentity, MaskCategory, PatternSource, PersonSource, SensitiveSpan } from './masking.types';

export type PersonalDataMasker = ReturnType<typeof createPersonalDataMasker>;

const PATTERN_SOURCES: PatternSource[] = [
  {
    category: 'SECRET',
    pattern: /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|$)/g,
  },
  { category: 'SECRET', pattern: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g },
  {
    category: 'SECRET',
    pattern:
      /(?<![A-Za-z0-9_-])(?:sk-|sk_live_|sk_test_|rk_live_|whsec_|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-|xox[abeoprs]-|xapp-|AKIA|ASIA|AIza|npm_|ATATT)[A-Za-z0-9_=-]{8,}/g,
  },
  { category: 'SECRET', pattern: /(?<![A-Za-z0-9_-])apr_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g },
  { category: 'SECRET', pattern: /https:\/\/hooks\.slack\.com\/services\/(?<secret>[A-Za-z0-9/_-]+)/dg },
  { category: 'SECRET', pattern: /:\/\/[^\s:/@]*:(?<secret>[^\s/@]+)@/dg },
  { category: 'SECRET', pattern: /\b(?:Bearer|Basic) +(?<secret>[A-Za-z0-9._~+/=-]{16,})/dg },
  { category: 'SECRET', pattern: new RegExp(`${SECRET_ASSIGNMENT}(?:"${quoted('"')}"|'${quoted("'")}')`, 'dgi') },
  {
    category: 'SECRET',
    pattern: new RegExp(`${SECRET_ASSIGNMENT}(?<unquoted>[^\\s"',;&]{4,})`, 'dgi'),
    isAccepted: (secret) => !CODE_EXPRESSION.test(secret),
  },
  { category: 'TEXT', pattern: PLACEHOLDER_PATTERN },
  {
    category: 'EMAIL',
    pattern: /(?<![\p{L}\p{M}\p{N}._%+-])[\p{L}\p{M}\p{N}._%+-]+@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+/gu,
  },
  {
    category: 'IP',
    pattern: /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\d|\.\d)/g,
  },
  {
    category: 'IP',
    pattern:
      /(?<![\p{L}\p{N}_:.])(?:[0-9A-Fa-f]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[0-9A-Fa-f]{0,4})(?![\p{L}\p{N}_:])/gu,
    isAccepted: (matched) => isIPv6(matched) && /[0-9A-Fa-f]/.test(matched),
  },
  {
    category: 'PHONE',
    pattern: /(?<![\p{L}\p{N}_+])\+\d(?:[ .()\u00a0-]{0,2}\d){6,14}(?!\d)/gu,
  },
  {
    category: 'PHONE',
    pattern:
      /(?<![\p{L}\p{N}_.+-])(?:\(\d{2,5}\)[ .-]?|\d{2,5}[ .-])\d{2,4}(?:[ .-]\d{2,4}){1,3}(?![\p{L}\p{N}_]|[.-]\d)/gu,
    isAccepted: (matched) => {
      const digitCount = matched.replace(/\D/g, '').length;

      return digitCount >= 9 && digitCount <= 12 && !/^(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})/.test(matched);
    },
  },
];

export function createPersonalDataMasker(knownIdentities: KnownIdentity[]) {
  const { displayNames, personSources } = indexIdentities(knownIdentities);
  const sources: (PatternSource | PersonSource)[] = [...PATTERN_SOURCES, ...personSources];
  const placeholdersByValue = new Map<string, string>();
  const restoredByPlaceholder = new Map<string, string>();
  const categoryCounts = new Map<MaskCategory, number>();

  function getPlaceholder(category: MaskCategory, valueKey: string, restoredText: string) {
    const existingPlaceholder = placeholdersByValue.get(`${category}:${valueKey}`);

    if (existingPlaceholder) {
      return existingPlaceholder;
    }

    const categoryCount = (categoryCounts.get(category) ?? 0) + 1;
    const placeholder = `[${category}_${categoryCount}]`;

    categoryCounts.set(category, categoryCount);
    placeholdersByValue.set(`${category}:${valueKey}`, placeholder);
    restoredByPlaceholder.set(placeholder, category === 'SECRET' ? placeholder : restoredText);

    return placeholder;
  }

  function maskText(text: string) {
    const normalizedText = text.normalize('NFC');
    let maskedText = '';
    let copiedUpTo = 0;

    for (const { start, end, category, personIndex } of findSensitiveSpans(normalizedText, sources)) {
      const matched = normalizedText.slice(start, end);
      const placeholder =
        personIndex === undefined
          ? getPlaceholder(category, matched, matched)
          : getPlaceholder(category, String(personIndex), displayNames[personIndex]);

      maskedText += normalizedText.slice(copiedUpTo, start) + placeholder;
      copiedUpTo = end;
    }

    return maskedText + normalizedText.slice(copiedUpTo);
  }

  function maskValue(value: unknown): unknown {
    if (typeof value === 'string') {
      return maskText(value);
    }

    if (Array.isArray(value)) {
      return value.map(maskValue);
    }

    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, nested]) => [
          maskText(key),
          typeof nested === 'string' && nested !== '' && SECRET_KEY.test(key)
            ? getPlaceholder('SECRET', nested, nested)
            : maskValue(nested),
        ]),
      );
    }

    return value;
  }

  function restoreText(text: string) {
    return text.replace(PLACEHOLDER_PATTERN, (placeholder) => {
      const restoredText = restoredByPlaceholder.get(placeholder);

      if (restoredText === undefined) {
        throw new Error(`Unknown placeholder ${placeholder.slice(1, -1)}`);
      }

      return restoredText;
    });
  }

  return { maskText, maskValue, restoreText };
}

function indexIdentities(knownIdentities: KnownIdentity[]) {
  const people = mergeIdentities(knownIdentities);
  const displayNames = people.map(({ displayName }) => displayName);
  const usagesByTerm = new Map<string, { term: string; isCaseSensitive: boolean; owners: Set<number> }>();

  people.forEach(({ names, logins }, personIndex) => {
    const usages = [
      ...names.map((term) => ({ term, isCaseSensitive: !term.includes(' ') })),
      ...logins.map((term) => ({ term, isCaseSensitive: false })),
    ];

    for (const { term, isCaseSensitive } of usages) {
      const usage = usagesByTerm.get(term.toLowerCase()) ?? { term, isCaseSensitive, owners: new Set<number>() };

      usage.isCaseSensitive &&= isCaseSensitive;
      usage.owners.add(personIndex);
      usagesByTerm.set(term.toLowerCase(), usage);
    }
  });

  const personSources = [...usagesByTerm.values()].map(({ term, isCaseSensitive, owners }): PersonSource => {
    const [ownerIndex] = owners;

    return {
      category: 'PERSON',
      pattern: createTermPattern(term, isCaseSensitive),
      personIndex: owners.size === 1 ? ownerIndex : displayNames.push(term) - 1,
    };
  });

  return { displayNames, personSources };
}

function mergeIdentities(knownIdentities: KnownIdentity[]) {
  let people: { displayName: string; uniqueTerms: string[]; names: string[]; logins: string[] }[] = [];

  for (const { displayName, otherNames = [], identifiers = [] } of knownIdentities) {
    const names = [displayName, ...otherNames].map(normalizeTerm).filter(Boolean);
    const logins = identifiers.map(normalizeTerm).filter(Boolean);
    const uniqueTerms = [displayName, ...identifiers].map((term) => normalizeTerm(term).toLowerCase()).filter(Boolean);

    if (uniqueTerms.length === 0) {
      continue;
    }

    const samePeople = people.filter((person) => person.uniqueTerms.some((term) => uniqueTerms.includes(term)));
    const merged = [...samePeople, { displayName: displayName.trim() || logins[0], uniqueTerms, names, logins }];
    const mergedPerson = {
      displayName: merged[0].displayName,
      uniqueTerms: merged.flatMap((person) => person.uniqueTerms),
      names: merged.flatMap((person) => person.names),
      logins: merged.flatMap((person) => person.logins),
    };

    people = [...people.filter((person) => !samePeople.includes(person)), mergedPerson];
  }

  return people;
}

function quoted(quote: '"' | "'") {
  const name = quote === '"' ? 'doubleQuoted' : 'singleQuoted';

  return `(?<${name}>[^${quote}\\n]{3,})`;
}

function normalizeTerm(term: string) {
  return term.normalize('NFC').trim().replace(/\s+/g, ' ');
}

function createTermPattern(term: string, isCaseSensitive: boolean) {
  const characters = [...term];
  const leadingBoundary = SPACELESS_CHARACTER.test(characters[0]) ? '' : `(?<!${WORD_CHARACTER})`;
  const trailingBoundary = SPACELESS_CHARACTER.test(characters[characters.length - 1]) ? '' : `(?!${WORD_CHARACTER})`;
  const body = term.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replaceAll(' ', '\\s+');

  return new RegExp(`${leadingBoundary}${body}${trailingBoundary}`, isCaseSensitive ? 'gv' : 'giv');
}

function findSensitiveSpans(text: string, sources: (PatternSource | PersonSource)[]) {
  const matches: SensitiveSpan[] = [];

  for (const source of sources) {
    for (const match of text.matchAll(source.pattern)) {
      const secretRange = Object.values(match.indices?.groups ?? {}).find(Boolean);
      const [start, end] = secretRange ?? [match.index, match.index + match[0].length];

      if ('isAccepted' in source && source.isAccepted && !source.isAccepted(text.slice(start, end))) {
        continue;
      }

      const personIndex = 'personIndex' in source ? source.personIndex : undefined;

      matches.push({ start, end, category: source.category, personIndex });
    }
  }

  return mergeOverlappingSpans(matches);
}

function mergeOverlappingSpans(matches: SensitiveSpan[]) {
  const orderedMatches = matches.toSorted((first, second) => first.start - second.start || second.end - first.end);
  const clusters: SensitiveSpan[][] = [];
  let clusterEnd = 0;

  for (const match of orderedMatches) {
    if (clusters.length > 0 && match.start < clusterEnd) {
      clusters[clusters.length - 1].push(match);
    } else {
      clusters.push([match]);
    }

    clusterEnd = Math.max(clusterEnd, match.end);
  }

  return clusters.map((cluster): SensitiveSpan => {
    const start = cluster[0].start;
    const end = Math.max(...cluster.map((match) => match.end));
    const [dominant] = cluster.toSorted(
      (first, second) => CATEGORY_PRIORITY.indexOf(first.category) - CATEGORY_PRIORITY.indexOf(second.category),
    );
    const isWholePerson = dominant.category === 'PERSON' && dominant.start === start && dominant.end === end;

    return { start, end, category: dominant.category, personIndex: isWholePerson ? dominant.personIndex : undefined };
  });
}
