import { describe, expect, it } from 'vitest';

import { createPersonalDataMasker } from './personal-data-masker';

const knownIdentities = [
  { displayName: 'Jane Example', otherNames: ['Jane', 'Janie'], identifiers: ['jane-example', 'U000EXAMPLE1'] },
  { displayName: 'Тарас Приклад', otherNames: ['Тарас', 'Тараса'] },
  { displayName: '王小明' },
  { displayName: 'Alex North', otherNames: ['Alex'] },
  { displayName: 'Alex South', otherNames: ['Alex'] },
];

describe('createPersonalDataMasker', () => {
  it('masks personal data and secrets and restores everything except secrets', () => {
    const masker = createPersonalDataMasker(knownIdentities);
    const text = [
      'Janie (<@U000EXAMPLE1>) asked Тараса and 请王小明看看',
      'jane-example@example.com, +1 (555) 010-4477, 067 123 45 67, 192.168.10.1, fe80::1',
      'password=not-a-real-password, released 2026-12-28 in commit 9742cb3',
      'Alex wrote: const token = getToken()',
    ].join('\n');

    const maskedText = masker.maskText(text);

    expect(maskedText).toBe(
      [
        '[PERSON_1] (<@[PERSON_1]>) asked [PERSON_2] and 请[PERSON_3]看看',
        '[EMAIL_1], [PHONE_1], [PHONE_2], [IP_1], [IP_2]',
        'password=[SECRET_1], released 2026-12-28 in commit 9742cb3',
        '[PERSON_4] wrote: const token = getToken()',
      ].join('\n'),
    );
    expect(masker.maskValue({ clientSecret: 'plain words' })).toEqual({ clientSecret: '[SECRET_2]' });
    expect(masker.restoreText(maskedText)).toBe(
      [
        'Jane Example (<@Jane Example>) asked Тарас Приклад and 请王小明看看',
        'jane-example@example.com, +1 (555) 010-4477, 067 123 45 67, 192.168.10.1, fe80::1',
        'password=[SECRET_1], released 2026-12-28 in commit 9742cb3',
        'Alex wrote: const token = getToken()',
      ].join('\n'),
    );
  });

  it('rejects a placeholder it never issued, even when the input already contained one', () => {
    const masker = createPersonalDataMasker(knownIdentities);
    const maskedText = masker.maskText('owner@example.com wrote [EMAIL_1]');

    expect(maskedText).toBe('[EMAIL_1] wrote [TEXT_1]');
    expect(masker.restoreText('[TEXT_1]')).toBe('[EMAIL_1]');
    expect(() => masker.restoreText('Send it to [EMAIL_2]')).toThrow('Unknown placeholder EMAIL_2');
  });
});
