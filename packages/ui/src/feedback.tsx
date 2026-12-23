// Tester feedback: one tap from anywhere, with enough context to understand the note later (docs/feedback.md).
// i18n: done
import { useEffect, useRef, useState } from 'preact/hooks';
import { FEEDBACK_KINDS, type FeedbackFace, type FeedbackIn, type FeedbackKind, type FeedbackPointed, type FeedbackWhere } from '@tt/contract/core';
import { api, say } from './api.ts';
import { t } from './i18n.tsx';
import { useSession } from './app.tsx';
import { currentWhere, onScreenMs, setWhere, startTrail, step, trailNow, visitStart } from './trail.ts';

declare const __TT_BUILD__: string;
const BUILD = typeof __TT_BUILD__ !== 'undefined' ? __TT_BUILD__ : 'dev';

// ---------- each screen says where it is ----------
/** Call once per screen: `useWhere({ screen: 'booking', label: 'Booking page · DJ Mango · Paid', ids: { bookingId }, state: { status } })`. */
export function useWhere(w: Omit<FeedbackWhere, 'route'> | null) {
  const key = w ? JSON.stringify(w) : '';
  useEffect(() => { if (w) setWhere(w); }, [key]);
}

// ---------- the tester ----------
interface Tester { id: string; name: string }
const TESTER_KEY = 'tt.tester';
function readTester(): Tester {
  try { const x = JSON.parse(localStorage.getItem(TESTER_KEY) ?? 'null') as Tester | null; if (x?.id) return x; } catch { /* */ }
  const x = { id: crypto.randomUUID(), name: '' };
  try { localStorage.setItem(TESTER_KEY, JSON.stringify(x)); } catch { /* */ }
  return x;
}
const saveTester = (t: Tester) => { try { localStorage.setItem(TESTER_KEY, JSON.stringify(t)); } catch { /* */ } };

// ---------- what we send ----------
function device(): FeedbackIn['device'] {
  const theme = document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  return {
    userAgent: navigator.userAgent, width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio,
    touch: matchMedia('(pointer: coarse)').matches, theme, language: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}
function near(): string | null {
  try { const p = JSON.parse(localStorage.getItem('tt.point') ?? 'null') as { label?: string } | null; if (p?.label) return p.label; } catch { /* */ }
  return new URLSearchParams(location.search).get('near');
}

// ---------- screenshot (private things blurred, the feedback UI left out) ----------
async function shoot(): Promise<HTMLCanvasElement | null> {
  try {
    const { domToCanvas } = await import('modern-screenshot');
    const full = await domToCanvas(document.body, {
      scale: Math.min(1, 1280 / innerWidth) * Math.min(devicePixelRatio, 1.5),
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      filter: (n) => !(n instanceof Element && n.closest('[data-feedback-ui]')),
      onCloneEachNode: (n) => {
        if (!(n instanceof HTMLElement)) return;
        const typed = (n instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'range', 'color'].includes(n.type)) || n instanceof HTMLTextAreaElement;
        if (typed && (n as HTMLInputElement).value) { (n as HTMLInputElement).value = '••••••'; n.setAttribute('value', '••••••'); n.textContent = n instanceof HTMLTextAreaElement ? '••••••' : n.textContent; }
        if (n.dataset.private !== undefined) n.style.filter = 'blur(6px)';
      },
      timeout: 8000,
    });
    // Keep what was on screen: the page from the top of the view down one screen.
    const k = full.width / document.body.scrollWidth;
    const top = Math.round(scrollY * k), h = Math.min(Math.round(innerHeight * k), full.height - top);
    const out = document.createElement('canvas');
    out.width = full.width; out.height = Math.max(1, h);
    out.getContext('2d')!.drawImage(full, 0, top, full.width, h, 0, 0, full.width, h);
    return out;
  } catch { return null; }
}
function withOutline(base: HTMLCanvasElement, p: FeedbackPointed | null): string {
  const c = document.createElement('canvas');
  c.width = base.width; c.height = base.height;
  const g = c.getContext('2d')!;
  g.drawImage(base, 0, 0);
  if (p) {
    const k = base.width / innerWidth;
    g.strokeStyle = '#e0662f'; g.lineWidth = Math.max(3, 4 * k);
    g.strokeRect(p.rect.x * k - 4, p.rect.y * k - 4, p.rect.w * k + 8, p.rect.h * k + 8);
  }
  return c.toDataURL('image/jpeg', 0.72);
}

/** A short CSS path to the element, enough to find it again in the code. */
function selectorOf(el: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = el; e && e !== document.body && parts.length < 5; e = e.parentElement) {
    let s = e.tagName.toLowerCase();
    if (e.id) { parts.unshift(`${s}#${e.id}`); break; }
    const cls = [...e.classList].filter((c) => !/^(on|active|open)$/.test(c)).slice(0, 2);
    if (cls.length) s += `.${cls.join('.')}`;
    parts.unshift(s);
  }
  return parts.join(' > ');
}

// ---------- moments: "How was that?" after key steps ----------
const MOMENTS_KEY = 'tt.moments';
let lastMomentAt = 0;
/** Ask "How was that?" once per tester per moment, at most one ask every 2 minutes. */
export function moment(key: string, label: string) {
  step('moment', label);
  let seen: string[] = [];
  try { seen = JSON.parse(localStorage.getItem(MOMENTS_KEY) ?? '[]'); } catch { /* */ }
  if (seen.includes(key) || Date.now() - lastMomentAt < 120_000) return;
  lastMomentAt = Date.now();
  try { localStorage.setItem(MOMENTS_KEY, JSON.stringify([...seen, key])); } catch { /* */ }
  // Let the screen settle first (a new page, a closed dialog).
  setTimeout(() => dispatchEvent(new CustomEvent('tt-moment', { detail: { key, label } })), 900);
}

const FACES: { v: FeedbackFace; e: string; say: string }[] = [
  { v: 1, e: '😞', say: t('Very bad') }, { v: 2, e: '🙁', say: t('Bad') }, { v: 3, e: '😐', say: t('OK') }, { v: 4, e: '🙂', say: t('Good') }, { v: 5, e: '😀', say: t('Great') },
];
/** The kinds of note, as the tester reads them (FEEDBACK_KINDS keeps the English the team sees). */
const KIND_LABEL: Record<FeedbackKind, string> = { bug: t('Bug'), confusing: t('Confusing'), idea: t('Idea'), like: t('Like it') };

/** Open the feedback panel from anywhere (the prototype bar's link). */
export const openFeedback = (preset?: { moment?: string; face?: FeedbackFace }) => dispatchEvent(new CustomEvent('tt-feedback', { detail: preset ?? {} }));

// ---------- the button, the panel, the moment prompt ----------
export function FeedbackRoot() {
  const [open, setOpen] = useState<null | { moment?: string; face?: FeedbackFace }>(null);
  const [ask, setAsk] = useState<null | { key: string; label: string }>(null);
  useEffect(() => {
    startTrail();
    const o = (e: Event) => { setAsk(null); setOpen((e as CustomEvent).detail); };
    const m = (e: Event) => setAsk((e as CustomEvent).detail);
    addEventListener('tt-feedback', o); addEventListener('tt-moment', m);
    const k = (e: KeyboardEvent) => { if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'f') setOpen({}); };
    addEventListener('keydown', k);
    return () => { removeEventListener('tt-feedback', o); removeEventListener('tt-moment', m); removeEventListener('keydown', k); };
  }, []);
  return (
    <div data-feedback-ui>
      {!open && <button class="fb-tab" onClick={() => setOpen({})} aria-label={t('Send feedback about this page')}>{t('Feedback')}</button>}
      {ask && !open && <MomentPrompt label={ask.label} onClose={() => setAsk(null)} onMore={(face) => { setAsk(null); setOpen({ moment: ask.label, face }); }} />}
      {open && <FeedbackPanel preset={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function MomentPrompt({ label, onClose, onMore }: { label: string; onClose: () => void; onMore: (face?: FeedbackFace) => void }) {
  const [sent, setSent] = useState<FeedbackFace | null>(null);
  useEffect(() => { const timer = setTimeout(onClose, sent ? 12_000 : 25_000); return () => clearTimeout(timer); }, [sent]);
  const send = async (face: FeedbackFace) => {
    setSent(face);
    await submit({ face, moment: label, text: '', kind: null, pointed: null, screenshot: null, voice: null }).catch(() => { /* a one-tap answer never blocks */ });
  };
  return (
    <div class="fb-moment" role="dialog" aria-label={t('How was that?')}>
      <button class="x" onClick={onClose} aria-label={t('Close')}>×</button>
      {!sent
        ? <>
            <div class="fb-moment-q"><b>{t('How was that?')}</b> <span class="muted">{label}</span></div>
            <div class="fb-faces">{FACES.map((f) => <button class="fb-face" onClick={() => send(f.v)} aria-label={f.say} title={f.say}>{f.e}</button>)}</div>
            <button class="link sm" onClick={() => onMore()}>{t('Tell us more')}</button>
          </>
        : <>
            <div class="fb-moment-q"><b>{t('Thanks!')}</b> <span class="muted">{t('Anything to add?')}</span></div>
            <button class="btn ghost sm" onClick={() => onMore(sent)}>{t('Add a note')}</button>
          </>}
    </div>
  );
}

type Draft = Pick<FeedbackIn, 'face' | 'kind' | 'text' | 'moment' | 'pointed' | 'screenshot' | 'voice'>;
let frontendNow: FeedbackIn['frontend'] = 'pro';
async function submit(d: Draft) {
  const tester = readTester();
  const body: FeedbackIn = {
    ...d, testerId: tester.id, testerName: tester.name, where: currentWhere(), trail: trailNow(), device: device(),
    frontend: frontendNow, build: BUILD, near: near(), onScreenMs: onScreenMs(), visitMs: Date.now() - visitStart,
  };
  return api<{ id: string }>('/feedback', { method: 'POST', json: body });
}

function FeedbackPanel({ preset, onClose }: { preset: { moment?: string; face?: FeedbackFace }; onClose: () => void }) {
  const s = useSession();
  frontendNow = s.brand.frontend;
  const where = useRef(currentWhere()).current;
  const [tester, setTester] = useState(readTester);
  const [face, setFace] = useState<FeedbackFace | null>(preset.face ?? null);
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [text, setText] = useState('');
  const [pointed, setPointed] = useState<FeedbackPointed | null>(null);
  const [pointing, setPointing] = useState(false);
  const [base, setBase] = useState<HTMLCanvasElement | null | 'taking'>('taking');
  const [useShot, setUseShot] = useState(true);
  const [voice, setVoice] = useState<FeedbackIn['voice']>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { let live = true; shoot().then((c) => live && setBase(c)); return () => { live = false; }; }, []);
  useEffect(() => { box.current?.focus(); const k = (e: KeyboardEvent) => e.key === 'Escape' && !pointing && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [pointing]);

  const shotUrl = base && base !== 'taking' ? withOutline(base, pointed) : null;
  const ready = !!(text.trim() || face || voice);

  const send = async () => {
    setSending(true); setErr('');
    saveTester(tester);
    try {
      await submit({ face, kind, text: text.trim(), moment: preset.moment ?? null, pointed, screenshot: useShot ? shotUrl : null, voice });
      setDone(true); setTimeout(onClose, 1600);
    } catch (e) { setErr(say(e)); } finally { setSending(false); }
  };

  if (pointing) return <PointPicker onPick={(p) => { setPointed(p); setPointing(false); }} onCancel={() => setPointing(false)} />;
  return (
    <div class="fb-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="fb-panel" role="dialog" aria-modal="true" aria-label={t('Send feedback')}>
        <div class="modal-head"><b>{preset.moment ? t('How was that?') : t('Feedback')}</b><button class="x" onClick={onClose} aria-label={t('Close')}>×</button></div>
        {done
          ? <p class="fb-thanks">{tester.name ? t('Thanks, {name}! We read every one.', { name: tester.name }) : t('Thanks! We read every one.')}</p>
          : <>
              <p class="fb-where muted">{t('About:')} <b>{preset.moment ?? where.label}</b></p>
              <div class="fb-row" role="group" aria-label={t('How is this part?')}>
                <span class="fb-label">{t('How is this part?')}</span>
                <div class="fb-faces">{FACES.map((f) => <button type="button" class={`fb-face ${face === f.v ? 'on' : ''}`} aria-pressed={face === f.v} aria-label={f.say} title={f.say} onClick={() => setFace(face === f.v ? null : f.v)}>{f.e}</button>)}</div>
              </div>
              <div class="fb-row" role="group" aria-label={t('What kind of note?')}>
                {(Object.keys(FEEDBACK_KINDS) as FeedbackKind[]).map((k) => <button type="button" class={`chip ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>{KIND_LABEL[k]}</button>)}
              </div>
              <label class="field"><span>{t('What happened, or what did you expect?')}</span>
                <textarea ref={box} class="input" rows={4} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} placeholder={t('Say it however it comes. Short is fine.')} /></label>
              <VoiceNote value={voice} onChange={setVoice} />
              <div class="fb-row">
                <button type="button" class="btn ghost sm" onClick={() => setPointing(true)}>{pointed ? t('Point at something else') : t('Point at it on the page')}</button>
                {pointed && <span class="muted sm">“{pointed.text || pointed.selector}” <button class="link sm" onClick={() => setPointed(null)}>{t('remove')}</button></span>}
              </div>
              <div class="fb-shot">
                <label class="check"><input type="checkbox" checked={useShot} onChange={(e) => setUseShot((e.target as HTMLInputElement).checked)} /> {t('Include a picture of the screen')}</label>
                {useShot && (base === 'taking' ? <p class="muted sm">{t('Taking the picture…')}</p> : shotUrl ? <img src={shotUrl} alt={t('The picture that will be sent, with what you typed blurred')} /> : <p class="muted sm">{t("The picture didn't work on this device; the note still goes.")}</p>)}
              </div>
              {!tester.name && <label class="field"><span>{t('Your first name, so we know who said it')}</span>
                <input class="input" value={tester.name} onInput={(e) => setTester({ ...tester, name: (e.target as HTMLInputElement).value.slice(0, 60) })} autocomplete="given-name" /></label>}
              <details class="fb-what"><summary>{t('What gets sent with it')}</summary>
                <ul>
                  <li>{t("This page ({page}) and what's on it, as the server has it right now.", { page: where.label })}</li>
                  <li>{s.me.account ? t("Who you're viewing as ({name}), your name, and your device and screen size.", { name: s.me.account.displayName }) : t("Who you're viewing as, your name, and your device and screen size.")}</li>
                  <li>{t('Your last steps here: pages, buttons, choices, and any errors. Never what you typed.')}</li>
                  <li>{t('The picture and the voice note, if you add them. Typed fields are blurred in the picture.')}</li>
                </ul>
              </details>
              {err && <p class="problem">{err}</p>}
              <div class="row">
                <button class="btn" disabled={!ready || sending} onClick={send}>{sending ? t('Sending…') : t('Send')}</button>
                {!ready && <span class="muted sm">{t('Write something, pick a face, or record a note.')}</span>}
              </div>
            </>}
      </div>
    </div>
  );
}

function PointPicker({ onPick, onCancel }: { onPick: (p: FeedbackPointed) => void; onCancel: () => void }) {
  const [box, setBox] = useState<DOMRect | null>(null);
  const under = (x: number, y: number) => document.elementsFromPoint(x, y).find((el) => !el.closest('[data-feedback-ui]') && el !== document.body && el !== document.documentElement) ?? null;
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onCancel(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return (
    <div class="fb-picker" role="dialog" aria-label={t('Tap the thing you mean')}
      onPointerMove={(e) => setBox(under(e.clientX, e.clientY)?.getBoundingClientRect() ?? null)}
      onClick={(e) => {
        const el = under(e.clientX, e.clientY); if (!el) return;
        const r = el.getBoundingClientRect();
        onPick({ selector: selectorOf(el), text: ((el as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), rect: { x: r.x, y: r.y, w: r.width, h: r.height } });
      }}>
      <div class="fb-picker-tip">{t('Tap the thing you mean')} <button class="btn ghost sm" onClick={(e) => { e.stopPropagation(); onCancel(); }}>{t('Cancel')}</button></div>
      {box && <div class="fb-picker-box" style={{ left: box.x - 3, top: box.y - 3, width: box.width + 6, height: box.height + 6 }} />}
    </div>
  );
}

const MAX_VOICE_S = 120;
function VoiceNote({ value, onChange }: { value: FeedbackIn['voice']; onChange: (v: FeedbackIn['voice']) => void }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState('');
  const started = useRef(0);
  useEffect(() => {
    if (!rec) return;
    const timer = setInterval(() => { const s = (Date.now() - started.current) / 1000; setSecs(s); if (s >= MAX_VOICE_S) rec.stop(); }, 250);
    return () => clearInterval(timer);
  }, [rec]);
  useEffect(() => () => { if (rec?.state === 'recording') rec.stop(); }, [rec]);
  if (typeof MediaRecorder === 'undefined') return null;
  const start = async () => {
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m));
      const r = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32_000 });
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const seconds = Math.round((Date.now() - started.current) / 1000);
        const fr = new FileReader();
        fr.onload = () => onChange({ dataUrl: String(fr.result), seconds });
        fr.readAsDataURL(new Blob(chunks, { type: r.mimeType || 'audio/webm' }));
        setRec(null);
      };
      started.current = Date.now(); setSecs(0); r.start(); setRec(r);
    } catch { setErr(t("The microphone isn't available. Typing works too.")); }
  };
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  return (
    <div class="fb-row fb-voice">
      {rec
        ? <><span class="fb-rec" aria-live="polite">● {t('Recording {time} / {max}', { time: mmss(secs), max: mmss(MAX_VOICE_S) })}</span><button type="button" class="btn sm" onClick={() => rec.stop()}>{t('Stop')}</button></>
        : value
          ? <><audio controls src={value.dataUrl} /><button type="button" class="link sm" onClick={() => onChange(null)}>{t('Remove')}</button></>
          : <button type="button" class="btn ghost sm" onClick={start}>🎙 {t('Record a voice note instead')}</button>}
      {err && <span class="muted sm">{err}</span>}
    </div>
  );
}
