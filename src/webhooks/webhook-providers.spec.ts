import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { githubReader, jiraReader, slackEventsReader } from './webhook-providers';

const secret = 'webhook-test-secret';
const rawBody = Buffer.from('{"test":true}');

function signBody(signingSecret: string, ...signedParts: (string | Buffer)[]) {
  const hmac = createHmac('sha256', signingSecret);
  signedParts.forEach((signedPart) => hmac.update(signedPart));

  return hmac.digest('hex');
}

function createSlackHeaders(signingSecret: string) {
  const timestamp = String(Math.floor(Date.now() / 1000));

  return new Headers({
    'x-slack-request-timestamp': timestamp,
    'x-slack-signature': `v0=${signBody(signingSecret, `v0:${timestamp}:`, rawBody)}`,
  });
}

describe.each([
  { reader: slackEventsReader, createHeaders: createSlackHeaders },
  {
    reader: githubReader,
    createHeaders: (signingSecret: string) =>
      new Headers({ 'x-hub-signature-256': `sha256=${signBody(signingSecret, rawBody)}` }),
  },
  {
    reader: jiraReader,
    createHeaders: (signingSecret: string) =>
      new Headers({ 'x-hub-signature': `sha256=${signBody(signingSecret, rawBody)}` }),
  },
])('$reader.provider signature', ({ reader, createHeaders }) => {
  it('accepts a valid signature', () => {
    expect(reader.isSignatureValid(createHeaders(secret), rawBody, secret)).toBe(true);
  });

  it('rejects a signature made with another secret', () => {
    expect(reader.isSignatureValid(createHeaders('another-test-secret'), rawBody, secret)).toBe(false);
  });
});
