// Durable Objects: each is one SQLite database that every copy of the Worker reaches (docs/data-model.md).
import { DurableObject } from 'cloudflare:workers';
import type { FeedbackNote, FeedbackStatus, Id } from '@tt/contract';
import type { FeedbackMedia, FeedbackStore } from './feedback.ts';
import { FEEDBACK_MIGRATIONS, SqlFeedbackStore } from './feedback-sql.ts';
import { backupBeforeMigrating, recoveryOf } from './db/backup.ts';

/** Tester feedback, one object for the whole site ("feedback"). Never reset with the demo data. */
export class FeedbackDO extends DurableObject {
  private store!: SqlFeedbackStore;
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      await backupBeforeMigrating(ctx.storage.sql, FEEDBACK_MIGRATIONS, recoveryOf(ctx));
      ctx.storage.transactionSync(() => { this.store = SqlFeedbackStore.open(ctx.storage.sql); });
    });
  }
  add(n: FeedbackNote, m: FeedbackMedia) { this.ctx.storage.transactionSync(() => this.store.addSync(n, m)); }
  list() { return this.store.listSync(); }
  get(id: Id) { return this.store.getSync(id); }
  media(id: Id) { return this.store.mediaSync(id); }
  update(id: Id, p: { status?: FeedbackStatus; teamNote?: string }) { return this.store.updateSync(id, p); }
  recentCount(t: string, s: string) { return this.store.recentCountSync(t, s); }
  size() { return this.ctx.storage.sql.databaseSize; }
}

/** The Worker's side: every call goes to the one feedback object. */
export function feedbackFromEnv(ns: DurableObjectNamespace<FeedbackDO>): FeedbackStore {
  const o = () => ns.get(ns.idFromName('feedback'));
  return {
    add: async (n, m) => { await o().add(n, m); },
    list: async () => o().list(),
    get: async (id) => o().get(id),
    media: async (id) => o().media(id),
    update: async (id, p) => o().update(id, p),
    recentCount: async (t, s) => o().recentCount(t, s),
  };
}
