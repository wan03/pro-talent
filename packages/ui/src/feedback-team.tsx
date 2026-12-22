// The team reads tester notes: where they were, what they did just before, the picture, the voice note.
import { useState } from 'preact/hooks';
import { FEEDBACK_KINDS, FEEDBACK_STATUSES, type FeedbackNote, type FeedbackStatus } from '@tt/contract/core';
import { act, get, say } from './api.ts';
import { href, useSession } from './app.tsx';
import { TeamTabs } from './admin.tsx';
import { Badge, Empty, Loading, Problem, useLoad } from './parts.tsx';

const FACE = ['', '😞', '🙁', '😐', '🙂', '😀'];
const ago = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3600_000)} h`);
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function FeedbackScreen() {
  const s = useSession();
  const r = useLoad(() => get.feedback(), [s.me.account?.id]);
  const [status, setStatus] = useState<FeedbackStatus | 'open' | 'all'>('open');
  const [screen, setScreen] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, FeedbackNote>>({});
  if (!s.me.account?.isAdmin) return <Empty title="This is the team's screen">Switch to "Demo: team (admin)" with Switch person, at the top.</Empty>;
  if (r.loading && !r.data) return <><TeamTabs on="feedback" /><Loading /></>;
  if (r.error) return <><TeamTabs on="feedback" /><Problem error={r.error} retry={r.reload} /></>;
  const all = r.data!.map((n) => edits[n.id] ?? n);
  const screens = [...new Set(all.map((n) => n.where.screen))].sort();
  const list = all.filter((n) => (status === 'all' || (status === 'open' ? ['new', 'seen', 'talk'].includes(n.status) : n.status === status)) && (!screen || n.where.screen === screen));
  const fresh = all.filter((n) => n.status === 'new').length;
  return (
    <>
      <TeamTabs on="feedback" />
      <div class="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>Tester feedback <span class="muted">· {all.length}{fresh ? `, ${fresh} new` : ''}</span></h1>
        <a class="btn ghost sm" href="/api/admin/feedback?format=md" target="_blank" rel="noopener">All as text (for a build session)</a>
      </div>
      <div class="row wrap">
        <label class="field" style={{ flex: '0 1 200px' }}><span>Status</span>
          <select class="input" value={status} onChange={(e) => setStatus((e.target as HTMLSelectElement).value as typeof status)}>
            <option value="open">Still open</option><option value="all">All</option>
            {(Object.keys(FEEDBACK_STATUSES) as FeedbackStatus[]).map((k) => <option value={k}>{FEEDBACK_STATUSES[k]}</option>)}
          </select></label>
        <label class="field" style={{ flex: '0 1 200px' }}><span>Screen</span>
          <select class="input" value={screen} onChange={(e) => setScreen((e.target as HTMLSelectElement).value)}>
            <option value="">All screens</option>{screens.map((x) => <option value={x}>{x}</option>)}
          </select></label>
      </div>
      {!list.length && <Empty title="Nothing here">Notes from testers show up here as soon as they send them.</Empty>}
      <div class="fb-list">
        {list.map((n) => <NoteCard n={n} open={openId === n.id} onToggle={() => setOpenId(openId === n.id ? null : n.id)} onSaved={(x) => setEdits({ ...edits, [x.id]: x })} />)}
      </div>
    </>
  );
}

function NoteCard({ n, open, onToggle, onSaved }: { n: FeedbackNote; open: boolean; onToggle: () => void; onSaved: (n: FeedbackNote) => void }) {
  const [note, setNote] = useState(n.teamNote);
  const [err, setErr] = useState('');
  const save = async (patch: { status?: FeedbackStatus; teamNote?: string }) => { setErr(''); try { onSaved(await act.feedbackUpdate(n.id, patch)); } catch (e) { setErr(say(e)); } };
  const who = n.viewingAs ? `${n.viewingAs.name.replace(/^Demo:\s*/, '')}${n.viewingAs.isAdmin ? ' (team)' : n.viewingAs.profiles.length ? ' (talent)' : ''}` : 'signed out';
  return (
    <article class={`card fb-note ${n.status === 'new' ? 'fresh' : ''}`}>
      <button class="fb-note-head" onClick={onToggle} aria-expanded={open}>
        <span class="fb-note-face" aria-hidden="true">{n.face ? FACE[n.face] : n.hasVoice ? '🎙' : '💬'}</span>
        <span class="fb-note-main">
          <span class="fb-note-text">{n.text || (n.hasVoice ? `Voice note, ${n.voiceSeconds ?? '?'} s` : n.moment ? `After “${n.moment}”` : '(no text)')}</span>
          <span class="muted sm">{n.testerName || 'Someone'} · as {who} · {n.where.label} · {when(n.at)}</span>
        </span>
        <span class="fb-note-tags">{n.kind && <Badge>{FEEDBACK_KINDS[n.kind]}</Badge>}<Badge tone={n.status === 'new' ? 'accent' : undefined}>{FEEDBACK_STATUSES[n.status]}</Badge></span>
      </button>
      {open && <div class="fb-note-body">
        {n.moment && <p><b>Asked after:</b> {n.moment}</p>}
        <p><b>Where:</b> {n.where.label} · <a href={href(n.where.route.split('?')[0]!, Object.fromEntries(new URLSearchParams(n.where.route.split('?')[1] ?? '')))}>open this screen</a> <span class="muted sm">(may be gone after a demo reset)</span></p>
        {!!Object.keys(n.where.state).length && <p class="sm"><b>On screen:</b> {Object.entries(n.where.state).map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>}
        <p class="sm"><b>Device:</b> {n.device.width}×{n.device.height} {n.device.touch ? 'touch' : 'mouse'}, {n.device.theme} mode, near {n.near ?? 'their own location'} · on this screen {ago(n.onScreenMs)}, visit {ago(n.visitMs)} · build {n.build}{n.testClockMs ? ` · test clock +${ago(n.testClockMs)}` : ''}</p>
        {n.pointed && <p class="sm"><b>Pointed at:</b> “{n.pointed.text}” <code>{n.pointed.selector}</code></p>}
        {n.hasScreenshot && <a href={`/api/admin/feedback/${n.id}/screenshot`} target="_blank" rel="noopener"><img class="fb-note-shot" src={`/api/admin/feedback/${n.id}/screenshot`} alt="What the tester saw" loading="lazy" /></a>}
        {n.hasVoice && <audio controls preload="none" src={`/api/admin/feedback/${n.id}/voice`} />}
        <h3>What they did before</h3>
        <ol class="fb-trail">
          {merge(n).map((x) => <li class={x.bad ? 'bad' : ''}><span class="muted sm">{ago(x.at)} before</span> {x.text}</li>)}
        </ol>
        {!!Object.keys(n.snapshot).length && <details><summary>What the server had then</summary><pre class="fb-pre">{JSON.stringify(n.snapshot, null, 2)}</pre></details>}
        <div class="row wrap">
          {(Object.keys(FEEDBACK_STATUSES) as FeedbackStatus[]).map((k) => <button class={`chip ${n.status === k ? 'on' : ''}`} aria-pressed={n.status === k} onClick={() => save({ status: k })}>{FEEDBACK_STATUSES[k]}</button>)}
        </div>
        <label class="field"><span>Team note</span><textarea class="input" rows={2} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} onBlur={() => note !== n.teamNote && save({ teamNote: note })} /></label>
        {err && <p class="problem">{err}</p>}
      </div>}
    </article>
  );
}

/** Steps, calls and errors on one timeline, oldest first. */
function merge(n: FeedbackNote) {
  const rows = [
    ...n.trail.steps.map((x) => ({ at: x.at, text: `${({ page: 'Opened', press: 'Pressed', choose: 'Chose', send: 'Sent', persona: 'Became', moment: 'Did' } as const)[x.kind]} ${x.text}`, bad: false })),
    ...n.trail.calls.filter((x) => x.status >= 400 || x.status === 0).map((x) => ({ at: x.at, text: `Server said ${x.status || 'no answer'} ${x.code ?? ''} to ${x.method} ${x.path}`, bad: true })),
    ...n.trail.errors.map((x) => ({ at: x.at, text: x.kind === 'shown' ? `Saw the message: “${x.text}”` : `Page error: ${x.text}`, bad: true })),
  ];
  return rows.sort((a, b) => b.at - a.at);
}
