// The app's database: one Durable Object holds every record in SQLite and runs the API next to it, so all copies of
// the Worker see one set of data (db/host.ts does the work; db/persist.ts says how records are stored).
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './app.ts';
import { feedbackFromEnv } from './do.ts';
import { AppHost } from './db/host.ts';
import { backupBeforeMigrating, isRealBookmark, recoveryOf } from './db/backup.ts';
import { TABLE_MIGRATIONS } from './db/tables.ts';

export class AppDO extends DurableObject<Env> {
  private host!: AppHost;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const recovery = recoveryOf(ctx);
      // Backup first: a point to come back to before this start runs new migrations.
      await backupBeforeMigrating(ctx.storage.sql, TABLE_MIGRATIONS, recovery);
      this.host = new AppHost(ctx.storage.sql, (fn) => ctx.storage.transactionSync(fn), (e) => feedbackFromEnv(e.FEEDBACK!));
      this.host.sizeOf = () => ctx.storage.sql.databaseSize;
      // An all-zero bookmark means no history (a local server). Where restore still isn't supported, asking for one
      // gets Cloudflare's refusal back as a plain error, and nothing changes.
      this.host.recovery = isRealBookmark(await recovery.current().catch(() => null)) ? recovery : null;
    });
  }
  fetch(req: Request): Promise<Response> { return this.host.handle(req, this.env); }
  /** How big the database is and what the last save wrote. */
  health() { return { bytes: this.ctx.storage.sql.databaseSize, lastSave: this.host.lastSave, loaded: this.host.loaded, moved: this.host.moved }; }
}
