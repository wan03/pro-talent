// The app's database: one Durable Object holds every record in SQLite and runs the API next to it, so all copies of
// the Worker see one set of data (db/host.ts does the work; db/persist.ts says how records are stored).
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './app.ts';
import { feedbackFromEnv } from './do.ts';
import { AppHost } from './db/host.ts';

export class AppDO extends DurableObject<Env> {
  private host!: AppHost;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(() => {
      this.host = new AppHost(ctx.storage.sql, (fn) => ctx.storage.transactionSync(fn), (e) => feedbackFromEnv(e.FEEDBACK!));
      this.host.sizeOf = () => ctx.storage.sql.databaseSize;
    });
  }
  fetch(req: Request): Promise<Response> { return this.host.handle(req, this.env); }
  /** How big the database is and what the last save wrote. */
  health() { return { bytes: this.ctx.storage.sql.databaseSize, lastSave: this.host.lastSave, loaded: this.host.loaded, moved: this.host.moved }; }
}
