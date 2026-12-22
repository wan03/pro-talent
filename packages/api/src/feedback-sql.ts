// Tester feedback in SQLite. Its own database (its own Durable Object), so a demo reset never touches it.
// Columns for what the team filters by; the rest of the note as JSON, so the note can grow without a migration.
import type { FeedbackNote, FeedbackStatus, Id } from '@tt/contract';
import type { FeedbackMedia, FeedbackStore } from './feedback.ts';
import { migrate, one, type Migration, type Sql } from './db/sql.ts';

export const FEEDBACK_MIGRATIONS: Migration[] = [
  {
    id: 1, name: 'feedback notes and their files',
    up: [
      `CREATE TABLE feedback_note (
        id TEXT PRIMARY KEY, at TEXT NOT NULL, tester_id TEXT NOT NULL, tester_name TEXT NOT NULL,
        screen TEXT NOT NULL, kind TEXT, face INTEGER, moment TEXT,
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','seen','fixed','wont_fix','talk')),
        team_note TEXT NOT NULL DEFAULT '', body TEXT NOT NULL)`,
      'CREATE INDEX feedback_note_at ON feedback_note (at)',
      'CREATE INDEX feedback_note_tester ON feedback_note (tester_id, at)',
      // Pictures and voice notes as data URLs, apart from the notes so listing stays light.
      'CREATE TABLE feedback_file (note_id TEXT PRIMARY KEY REFERENCES feedback_note(id), screenshot TEXT, voice TEXT)',
    ],
  },
];

type NoteRow = { id: string; status: string; team_note: string; body: string };
const toNote = (r: NoteRow): FeedbackNote => ({ ...(JSON.parse(r.body) as FeedbackNote), id: r.id, status: r.status as FeedbackStatus, teamNote: r.team_note });

/** Synchronous underneath; async to match the store interface the API uses. */
export class SqlFeedbackStore implements FeedbackStore {
  constructor(private readonly sql: Sql) {}
  static open(sql: Sql) { migrate(sql, FEEDBACK_MIGRATIONS); return new SqlFeedbackStore(sql); }

  addSync(n: FeedbackNote, m: FeedbackMedia) {
    const { status, teamNote, ...body } = n;
    this.sql.exec(
      'INSERT INTO feedback_note (id, at, tester_id, tester_name, screen, kind, face, moment, status, team_note, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      n.id, n.at, n.testerId, n.testerName, n.where.screen, n.kind, n.face, n.moment, status, teamNote, JSON.stringify(body),
    );
    if (m.screenshot || m.voice) this.sql.exec('INSERT INTO feedback_file (note_id, screenshot, voice) VALUES (?, ?, ?)', n.id, m.screenshot, m.voice);
  }
  listSync(): FeedbackNote[] { return this.sql.exec<NoteRow>('SELECT id, status, team_note, body FROM feedback_note ORDER BY at DESC, id DESC').toArray().map(toNote); }
  getSync(id: Id) { const r = one(this.sql.exec<NoteRow>('SELECT id, status, team_note, body FROM feedback_note WHERE id = ?', id).toArray()); return r ? toNote(r) : null; }
  mediaSync(id: Id): FeedbackMedia | null {
    return one(this.sql.exec<{ screenshot: string | null; voice: string | null }>('SELECT screenshot, voice FROM feedback_file WHERE note_id = ?', id).toArray());
  }
  updateSync(id: Id, p: { status?: FeedbackStatus; teamNote?: string }) {
    if (p.status) this.sql.exec('UPDATE feedback_note SET status = ? WHERE id = ?', p.status, id);
    if (p.teamNote !== undefined) this.sql.exec('UPDATE feedback_note SET team_note = ? WHERE id = ?', p.teamNote, id);
    return this.getSync(id);
  }
  recentCountSync(testerId: string, sinceIso: string) {
    return Number(this.sql.exec<{ n: number }>('SELECT count(*) AS n FROM feedback_note WHERE tester_id = ? AND at >= ?', testerId, sinceIso).toArray()[0]?.n ?? 0);
  }

  async add(n: FeedbackNote, m: FeedbackMedia) { this.addSync(n, m); }
  async list() { return this.listSync(); }
  async get(id: Id) { return this.getSync(id); }
  async media(id: Id) { return this.mediaSync(id); }
  async update(id: Id, p: { status?: FeedbackStatus; teamNote?: string }) { return this.updateSync(id, p); }
  async recentCount(t: string, s: string) { return this.recentCountSync(t, s); }
}
