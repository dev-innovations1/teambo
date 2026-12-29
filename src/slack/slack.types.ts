export type SlackBlock = Record<string, unknown>;

export interface SlackMessage {
  channelId: string;
  text: string;
  blocks: SlackBlock[];
}

export interface SlackClientOptions {
  botToken: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}
