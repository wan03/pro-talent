// Reporting anything (a profile, a message, a review, a photo) and blocking a person.
// i18n: done
import { t, tData } from './i18n.tsx';
import { useState } from 'preact/hooks';
import { REPORT_REASONS, REPORT_REASONS_FOR, type ReportKind } from '@tt/contract/core';
import { act, get, say } from './api.ts';
import { go, useSession } from './app.tsx';
import { Empty, Loading, Modal, date, useLoad } from './parts.tsx';

const INTRO: Record<ReportKind, string> = {
  profile: t("Profiles here are professional: real people and businesses showing their work and prices. What's wrong with this one?"),
  message: t('What is wrong with this message? The team sees the message and your note.'),
  review: t('Reviews come from real bookings. What is wrong with this one?'),
  photo: t('What is wrong with this photo?'),
};

/** A small "Report" link that opens the form. Signed out, it sends people to join first. */
export function ReportButton({ kind, id, title, label = t('Report'), next }: { kind: ReportKind; id: string; title: string; label?: string; next: string }) {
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
        ? <><p>{t('Thanks. The team looks at every report, and nobody is told who sent it.')}</p><button class="btn" onClick={onClose}>{t('Close')}</button></>
        : <form class="form" onSubmit={async (e) => {
            e.preventDefault(); setSt('busy'); setErr('');
            try { await act.reportThing(kind, id, f.reason, f.note); setSt('sent'); } catch (x) { setErr(say(x)); setSt(''); }
          }}>
            <p class="muted sm">{INTRO[kind]}</p>
            <fieldset class="plain"><legend class="sr-only">{t('Reason')}</legend>
              {REPORT_REASONS_FOR[kind].map((k) => <label class="check"><input type="radio" name="reason" required checked={f.reason === k} onChange={() => setF({ ...f, reason: k })} /> {tData(REPORT_REASONS[k])}</label>)}
            </fieldset>
            <label class="field"><span>{t('Anything the team should know (optional)')}</span><textarea class="input" rows={3} maxLength={1000} value={f.note} onInput={(e) => setF({ ...f, note: e.currentTarget.value })} /></label>
            {err && <p class="problem sm">{err}</p>}
            <button class="btn" disabled={st === 'busy' || !f.reason}>{t('Send report')}</button>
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
  if (blockId) return <>{err && <span class="problem sm">{err}</span>}<button type="button" class="link sm muted" disabled={busy} onClick={() => run(() => act.unblock(blockId))}>{t('Unblock')}</button></>;
  return (
    <>
      <button type="button" class="link sm muted" onClick={() => setOpen(true)}>{t('Block')}</button>
      {open && (
        <Modal title={t('Block {name}?', { name })} onClose={() => setOpen(false)}>
          <p>{t("Neither of you can message the other or send requests, and you won't see each other in search. {name} isn't told. You can undo it in Settings.", { name })}</p>
          {err && <p class="problem sm">{err}</p>}
          <div class="row"><button class="btn" disabled={busy} onClick={() => run(() => act.block({ threadId }))}>{t('Block')}</button><button class="btn ghost" onClick={() => setOpen(false)}>{t('Cancel')}</button></div>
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
      <h2>{t('People you blocked')}</h2>
      {list.loading && !list.data && <Loading />}
      {list.data?.length === 0 && <Empty title={t('Nobody')}>{t('Block someone from a conversation: neither of you can message the other or send requests.')}</Empty>}
      {err && <p class="problem sm">{err}</p>}
      <ul class="plain-list">
        {list.data?.map((x) => (
          <li class="row between"><span><b>{x.name}</b> <span class="muted sm">{t('since {date}', { date: date(x.at) })}</span></span>
            <button class="btn ghost sm" onClick={async () => { setErr(''); try { await act.unblock(x.id); list.reload(); } catch (e) { setErr(say(e)); } }}>{t('Unblock')}</button></li>
        ))}
      </ul>
    </section>
  );
}
