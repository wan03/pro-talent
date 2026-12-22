// The few Cloudflare runtime types this package uses (no @cloudflare/workers-types here).
declare module 'cloudflare:workers' {
  export abstract class DurableObject<Env = unknown> {
    protected ctx: DurableObjectState;
    protected env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}
interface DurableObjectState {
  storage: {
    sql: import('./db/sql.ts').Sql & { databaseSize: number };
    transactionSync<T>(fn: () => T): T;
  };
  blockConcurrencyWhile<T>(fn: () => Promise<T> | T): Promise<T>;
}
interface DurableObjectId { toString(): string }
interface DurableObjectNamespace<T = unknown> {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): T;
}

/** False only in the production build (wrangler.jsonc `define`): the demo's routes and fictional people are left out. */
declare const __TT_DEMO__: boolean;
