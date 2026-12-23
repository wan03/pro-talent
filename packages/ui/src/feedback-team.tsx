// The team reads tester notes: where they were, what they did just before, the picture, the voice note.
// i18n: done
import { LOCALE, t, tData } from './i18n.tsx';
import { useState } from 'preact/hooks';
import { FEEDBACK_KINDS, FEEDBACK_STATUSES, type FeedbackNote, type FeedbackStatus } from '@tt/contract/core';
import { act, get, say } from './api.ts';
import { href, useSession } from './app.tsx';
import { NotTeam, TeamTabs } from './admin.tsx';
import { Badge, Empty, Loading, Problem, useLoad } from './parts.tsx';

const FACE = ['', '😞', '🙁', '😐', '🙂', '😀'];
const ago = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3600_000)} h`);
const when = (iso: string) => new Date(iso).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function FeedbackScreen() {
  const s = useSession();
  const r = useLoad(() => get.feedback(), [s.me.account?.id]);
  const [status, setStatus] = useState<FeedbackStatus | 'open' | 'all'>('open');
  const [screen, setScreen] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, FeedbackNote>>({});
  if (!s.me.account?.isAdmin) return <NotTeam />;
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
        <h1>{t('Tester feedback')} <span class="muted">· {all.length}{fresh ? `, ${t('{n} new', { n: fresh })}` : ''}</span></h1>
        <a class="btn ghost sm" href="/api/admin/feedback?format=md" target="_blank" rel="noopener">{t('All as text (for a build session)')}</a>
      </div>
      <div class="row wrap">
        <label class="field" style={{ flex: '0 1 200px' }}><span>{t('Status')}</span>
          <select class="input" value={status} onChange={(e) => setStatus((e.target as HTMLSelectElement).value as typeof status)}>
            <option value="open">{t('Still open')}</option><option value="all">{t('All')}</option>
            {(Object.keys(FEEDBACK_STATUSES) as FeedbackStatus[]).map((k) => <option value={k}>{tData(FEEDBACK_STATUSES[k])}</option>)}
          </select></label>
        <label class="field" style={{ flex: '0 1 200px' }}><span>{t('Screen')}</span>
          <select class="input" value={screen} onChange={(e) => setScreen((e.target as HTMLSelectElement).value)}>
            <option value="">{t('All screens')}</option>{screens.map((x) => <option value={x}>{x}</option>)}
          </select></label>
      </div>
      {!list.length && <Empty title={t('Nothing here')}>{t('Notes from testers show up here as soon as they send them.')}</Empty>}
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
  const name = n.viewingAs?.name.replace(/^Demo:\s*/, '') ?? '';
  const who = n.viewingAs ? (n.viewingAs.isAdmin ? t('{name} (team)', { name }) : n.viewingAs.profiles.length ? t('{name} (talent)', { name }) : name) : t('signed out');
  return (
    <article class={`card fb-note ${n.status === 'new' ? 'fresh' : ''}`}>
      <button class="fb-note-head" onClick={onToggle} aria-expanded={open}>
        <span class="fb-note-face" aria-hidden="true">{n.face ? FACE[n.face] : n.hasVoice ? '🎙' : '💬'}</span>
        <span class="fb-note-main">
          <span class="fb-note-text">{n.text || (n.hasVoice ? t('Voice note, {s} s', { s: n.voiceSeconds ?? '?' }) : n.moment ? t('After “{moment}”', { moment: n.moment }) : t('(no text)'))}</span>
          <span class="muted sm">{n.testerName || t('Someone')} · {t('as {who}', { who })} · {n.where.label} · {when(n.at)}</span>
        </span>
        <span class="fb-note-tags">{n.kind && <Badge>{tData(FEEDBACK_KINDS[n.kind])}</Badge>}<Badge tone={n.status === 'new' ? 'accent' : undefined}>{tData(FEEDBACK_STATUSES[n.status])}</Badge></span>
      </button>
      {open && <div class="fb-note-body">
        {n.moment && <p><b>{t('Asked after:')}</b> {n.moment}</p>}
        <p><b>{t('Where:')}</b> {n.where.label} · <a href={href(n.where.route.split('?')[0]!, Object.fromEntries(new URLSearchParams(n.where.route.split('?')[1] ?? '')))}>{t('open this screen')}</a> <span class="muted sm">{t('(may be gone after a demo reset)')}</span></p>
        {!!Object.keys(n.where.state).length && <p class="sm"><b>{t('On screen:')}</b> {Object.entries(n.where.state).map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>}
        <p class="sm"><b>{t('Device:')}</b> {n.device.width}×{n.device.height} {n.device.touch ? t('touch') : t('mouse')}, {n.device.theme === 'dark' ? t('dark mode') : t('light mode')}, {t('near {place}', { place: n.near ?? t('their own location') })} · {t('on this screen {time}, visit {visit}', { time: ago(n.onScreenMs), visit: ago(n.visitMs) })} · {t('build {build}', { build: n.build })}{n.testClockMs ? ` · ${t('test clock +{time}', { time: ago(n.testClockMs) })}` : ''}</p>
        {n.pointed && <p class="sm"><b>{t('Pointed at:')}</b> “{n.pointed.text}” <code>{n.pointed.selector}</code></p>}
        {n.hasScreenshot && <a href={`/api/admin/feedback/${n.id}/screenshot`} target="_blank" rel="noopener"><img class="fb-note-shot" src={`/api/admin/feedback/${n.id}/screenshot`} alt={t('What the tester saw')} loading="lazy" /></a>}
        {n.hasVoice && <audio controls preload="none" src={`/api/admin/feedback/${n.id}/voice`} />}
        <h3>{t('What they did before')}</h3>
        <ol class="fb-trail">
          {merge(n).map((x) => <li class={x.bad ? 'bad' : ''}><span class="muted sm">{t('{time} before', { time: ago(x.at) })}</span> {x.text}</li>)}
        </ol>
        {!!Object.keys(n.snapshot).length && <details><summary>{t('What the server had then')}</summary><pre class="fb-pre">{JSON.stringify(n.snapshot, null, 2)}</pre></details>}
        <div class="row wrap">
          {(Object.keys(FEEDBACK_STATUSES) as FeedbackStatus[]).map((k) => <button class={`chip ${n.status === k ? 'on' : ''}`} aria-pressed={n.status === k} onClick={() => save({ status: k })}>{tData(FEEDBACK_STATUSES[k])}</button>)}
        </div>
        <label class="field"><span>{t('Team note')}</span><textarea class="input" rows={2} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} onBlur={() => note !== n.teamNote && save({ teamNote: note })} /></label>
        {err && <p class="problem">{err}</p>}
      </div>}
    </article>
  );
}

/** Steps, calls and errors on one timeline, oldest first. */
function merge(n: FeedbackNote) {
  const rows = [
    ...n.trail.steps.map((x) => ({ at: x.at, text: `${({ page: t('Opened'), press: t('Pressed'), choose: t('Chose'), send: t('Sent'), persona: t('Became'), moment: t('Did') } as const)[x.kind]} ${x.text}`, bad: false })),
    ...n.trail.calls.filter((x) => x.status >= 400 || x.status === 0).map((x) => ({ at: x.at, text: t('Server said {status} {code} to {method} {path}', { status: x.status || t('no answer'), code: x.code ?? '', method: x.method, path: x.path }), bad: true })),
    ...n.trail.errors.map((x) => ({ at: x.at, text: x.kind === 'shown' ? t('Saw the message: “{text}”', { text: x.text }) : t('Page error: {text}', { text: x.text }), bad: true })),
  ];
  return rows.sort((a, b) => b.at - a.at);
}
