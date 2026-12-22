// Reporting anything (a profile, a message, a review, a photo) and blocking a person.
import { useState } from 'preact/hooks';
import { REPORT_REASONS, REPORT_REASONS_FOR, type ReportKind } from '@tt/contract/core';
import { act, get, say } from './api.ts';
import { go, useSession } from './app.tsx';
import { Empty, Loading, Modal, date, useLoad } from './parts.tsx';

const INTRO: Record<ReportKind, string> = {
  profile: "Profiles here are professional: real people and businesses showing their work and prices. What's wrong with this one?",
  message: 'What is wrong with this message? The team sees the message and your note.',
  review: 'Reviews come from real bookings. What is wrong with this one?',
  photo: 'What is wrong with this photo?',
};

/** A small "Report" link that opens the form. Signed out, it sends people to join first. */
export function ReportButton({ kind, id, title, label = 'Report', next }: { kind: ReportKind; id: string; title: string; label?: string; next: string }) {
  const s = useSession();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" class="link sm muted report-btn" onClick={() => (s.me.account ? setOpen(true) : go('/join', { next }))}>{label}</button>
      {open && <ReportDialog kind={kind} id={id} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

export function ReportDialog({ kind, id, title, onClose }: { kind: ReportKind; id: string; title: string; onClose: () => void }) {
  const [f, setF] = useState({ reason: '', note: '' });
  const [st, setSt] = useState<'' | 'sent' | 'busy'>('');
  const [err, setErr] = useState('');
  return (
    <Modal title={title} onClose={onClose}>
      {st === 'sent'
        ? <><p>Thanks. The team looks at every report, and nobody is told who sent it.</p><button class="btn" onClick={onClose}>Close</button></>
        : <form class="form" onSubmit={async (e) => {
            e.preventDefault(); setSt('busy'); setErr('');
            try { await act.reportThing(kind, id, f.reason, f.note); setSt('sent'); } catch (x) { setErr(say(x)); setSt(''); }
          }}>
            <p class="muted sm">{INTRO[kind]}</p>
            <fieldset class="plain"><legend class="sr-only">Reason</legend>
              {REPORT_REASONS_FOR[kind].map((k) => <label class="check"><input type="radio" name="reason" required checked={f.reason === k} onChange={() => setF({ ...f, reason: k })} /> {REPORT_REASONS[k]}</label>)}
            </fieldset>
            <label class="field"><span>Anything the team should know (optional)</span><textarea class="input" rows={3} maxLength={1000} value={f.note} onInput={(e) => setF({ ...f, note: e.currentTarget.value })} /></label>
            {err && <p class="problem sm">{err}</p>}
            <button class="btn" disabled={st === 'busy' || !f.reason}>Send report</button>
          </form>}
    </Modal>
  );
}

/** Block or unblock the other person in a conversation. */
export function BlockButton({ threadId, name, blockId, onChange }: { threadId: string; name: string; blockId: string | null; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await fn(); setOpen(false); onChange(); } catch (x) { setErr(say(x)); } finally { setBusy(false); } };
  if (blockId) return <>{err && <span class="problem sm">{err}</span>}<button type="button" class="link sm muted" disabled={busy} onClick={() => run(() => act.unblock(blockId))}>Unblock</button></>;
  return (
    <>
      <button type="button" class="link sm muted" onClick={() => setOpen(true)}>Block</button>
      {open && (
        <Modal title={`Block ${name}?`} onClose={() => setOpen(false)}>
          <p>Neither of you can message the other or send requests, and you won't see each other in search. {name} isn't told. You can undo it in Settings.</p>
          {err && <p class="problem sm">{err}</p>}
          <div class="row"><button class="btn" disabled={busy} onClick={() => run(() => act.block({ threadId }))}>Block</button><button class="btn ghost" onClick={() => setOpen(false)}>Cancel</button></div>
        </Modal>
      )}
    </>
  );
}

/** Settings: the people you blocked, with a way to undo each. */
export function BlockedList() {
  const list = useLoad(get.blocks, []);
  const [err, setErr] = useState('');
  return (
    <section class="blocked">
      <h2>People you blocked</h2>
      {list.loading && !list.data && <Loading />}
      {list.data?.length === 0 && <Empty title="Nobody">Block someone from a conversation: neither of you can message the other or send requests.</Empty>}
      {err && <p class="problem sm">{err}</p>}
      <ul class="plain-list">
        {list.data?.map((x) => (
          <li class="row between"><span><b>{x.name}</b> <span class="muted sm">since {date(x.at)}</span></span>
            <button class="btn ghost sm" onClick={async () => { setErr(''); try { await act.unblock(x.id); list.reload(); } catch (e) { setErr(say(e)); } }}>Unblock</button></li>
        ))}
      </ul>
    </section>
  );
}
