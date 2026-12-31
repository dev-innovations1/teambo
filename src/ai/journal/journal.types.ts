import type { runs, calls } from '../../core/db/schema';

export type NewRun = Pick<typeof runs.$inferInsert, 'workflow' | 'webhookEventId' | 'model'>;

export type NewCall = typeof calls.$inferInsert;
