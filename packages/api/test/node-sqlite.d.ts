// The slice of node:sqlite the tests use (this repo has no @types/node).
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): { all(...p: unknown[]): unknown[]; get(...p: unknown[]): unknown; run(...p: unknown[]): unknown };
  }
}

// Just what the busy-day test uses to write its numbers down.
declare module 'node:fs' { export function writeFileSync(path: string, data: string): void }
declare const process: { env: Record<string, string | undefined> };
