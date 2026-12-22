// Tester feedback. Kept apart from the demo data: resetting the demo must never lose a note (docs/feedback.md).
// The in-memory store is for tests and local runs; the database store replaces it behind the same interface.
import type { FeedbackIn, FeedbackNote, FeedbackStatus, Id } from '@tt/contract';

export interface FeedbackMedia { screenshot: string | null; voice: string | null }

export interface FeedbackStore {
  add(note: FeedbackNote, media: FeedbackMedia): Promise<void>;
  list(): Promise<FeedbackNote[]>;
  get(id: Id): Promise<FeedbackNote | null>;
  media(id: Id): Promise<FeedbackMedia | null>;
  update(id: Id, patch: { status?: FeedbackStatus; teamNote?: string }): Promise<FeedbackNote | null>;
  /** Notes this tester sent in the last hour (a cap against floods). */
  recentCount(testerId: string, sinceIso: string): Promise<number>;
}

export class MemoryFeedbackStore implements FeedbackStore {
  private notes: FeedbackNote[] = [];
  private files = new Map<Id, FeedbackMedia>();
  async add(note: FeedbackNote, media: FeedbackMedia) { this.notes.push(note); this.files.set(note.id, media); }
  async list() { return [...this.notes].reverse(); }
  async get(id: Id) { return this.notes.find((x) => x.id === id) ?? null; }
  async media(id: Id) { return this.files.get(id) ?? null; }
  async update(id: Id, patch: { status?: FeedbackStatus; teamNote?: string }) {
    const n = this.notes.find((x) => x.id === id); if (!n) return null;
    if (patch.status) n.status = patch.status;
    if (patch.teamNote !== undefined) n.teamNote = patch.teamNote;
    return n;
  }
  async recentCount(testerId: string, sinceIso: string) { return this.notes.filter((x) => x.testerId === testerId && x.at >= sinceIso).length; }
}

export const FEEDBACK_PER_HOUR = 40;

/** Notes as Markdown, grouped by screen, for a build session to read in one go. */
export function feedbackMarkdown(notes: FeedbackNote[], base = ''): string {
  const faces = ['', '😞', '🙁', '😐', '🙂', '😀'];
  const ago = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);
  const byScreen = new Map<string, FeedbackNote[]>();
  for (const n of notes) byScreen.set(n.where.screen, [...(byScreen.get(n.where.screen) ?? []), n]);
  const out = [`# Tester feedback (${notes.length})`, ''];
  for (const [screen, list] of byScreen) {
    out.push(`## ${screen} (${list.length})`, '');
    for (const n of list) {
      out.push(`### ${n.id} · ${n.at.slice(0, 16).replace('T', ' ')} UTC · ${n.testerName || 'anonymous'} · ${n.status}`);
      out.push(`- **${[n.kind, n.face ? faces[n.face] : null, n.moment ? `after: ${n.moment}` : null].filter(Boolean).join(' · ') || 'note'}**: ${n.text || (n.hasVoice ? '(voice note)' : '(no text)')}`);
      out.push(`- Where: ${n.where.label} — \`#${n.where.route}\``);
      if (Object.keys(n.where.state).length) out.push(`- State: ${Object.entries(n.where.state).map(([k, v]) => `${k}=${v}`).join(', ')}`);
      out.push(`- Viewing as: ${n.viewingAs ? `${n.viewingAs.name}${n.viewingAs.profiles.length ? ` (talent: ${n.viewingAs.profiles.join(', ')})` : ''}${n.viewingAs.isAdmin ? ' (team)' : ''}` : 'signed out'}; near ${n.near ?? 'their own location'}`);
      out.push(`- Device: ${n.device.width}×${n.device.height}${n.device.touch ? ' touch' : ''}, ${n.device.theme}, ${n.device.userAgent.slice(0, 80)}`);
      if (n.pointed) out.push(`- Pointed at: "${n.pointed.text}" (\`${n.pointed.selector}\`)`);
      if (n.trail.errors.length) out.push(`- Errors: ${n.trail.errors.map((e) => `${ago(e.at)} ago ${e.kind}: ${e.text}`).join(' | ')}`);
      out.push(`- Last steps: ${n.trail.steps.slice(-12).map((x) => `${x.kind} ${x.text}`).join(' → ')}`);
      const bad = n.trail.calls.filter((x) => x.status >= 400);
      if (bad.length) out.push(`- Failed calls: ${bad.map((x) => `${x.method} ${x.path} ${x.status} ${x.code ?? ''}`).join(' | ')}`);
      if (n.hasScreenshot || n.hasVoice) out.push(`- Files: ${[n.hasScreenshot && `${base}/api/admin/feedback/${n.id}/screenshot`, n.hasVoice && `${base}/api/admin/feedback/${n.id}/voice`].filter(Boolean).join(' ')}`);
      if (n.teamNote) out.push(`- Team: ${n.teamNote}`);
      out.push('');
    }
  }
  return out.join('\n');
}

export type { FeedbackIn };
