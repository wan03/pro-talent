// Getting a new profile bookable (launch plan PRD-1): a price, an area, a photo, a way to get paid. Shown to the owner
// on their profile and at the top of the editor, always pointing at the next thing to do.
import { BOOKABLE_STEPS, type BookableStep, type ProfileFull } from '@tt/contract/core';
import { useSession } from './app.tsx';
import { editHref } from './edit-links.ts';

const STEP: Record<BookableStep, { label: (p: ProfileFull) => string; tab: Parameters<typeof editHref>[1] }> = {
  price: { label: () => 'Set a starting price or a package', tab: 'services' },
  area: { label: () => 'Pick the area you work from', tab: 'basics' },
  photo: { label: (p) => (p.kind === 'business' ? 'Add your logo or a photo' : 'Add a photo of you'), tab: 'work' },
  payouts: { label: () => 'Add the bank account your pay goes to', tab: 'payouts' },
};

export const isBookable = (p: ProfileFull) => !!p.setup && p.setup.missing.length === 0;

/** The four steps with ticks; on the profile page. */
export function BookableSteps({ p }: { p: ProfileFull }) {
  const s = useSession();
  if (!p.setup) return null;
  const missing = new Set(p.setup.missing);
  const done = BOOKABLE_STEPS.length - missing.size;
  if (!missing.size) return <p class="bookable-yes"><b>You're bookable.</b> People within {s.me.viewer.radiusMi} miles can find and book you now.</p>;
  return (
    <section class="get-bookable" aria-labelledby="gb-title">
      <div class="row between"><h2 id="gb-title">Get bookable</h2><span class="muted sm">{done} of {BOOKABLE_STEPS.length} done</span></div>
      <p class="muted sm">People can find you now. These four let them book and pay you.</p>
      <div class="progress" aria-hidden><span style={{ width: `${(done / BOOKABLE_STEPS.length) * 100}%` }} /></div>
      <ol class="ticks todo">
        {BOOKABLE_STEPS.map((k) => <li class={missing.has(k) ? '' : 'done'}>{missing.has(k) ? <a href={editHref(p.handle, STEP[k].tab)}>{STEP[k].label(p)}</a> : <span>{STEP[k].label(p)}</span>}</li>)}
      </ol>
    </section>
  );
}

/** One line at the top of the editor: how far along, and the next step (on another tab, or this one). */
export function NextStep({ p, tab }: { p: ProfileFull; tab: string }) {
  if (!p.setup) return null;
  const left = p.setup.missing;
  // Just done (noted after this answer, so it may not have a time yet): say so, with the way back to the profile.
  if (!left.length) return !p.setup.bookableAt || Date.now() - Date.parse(p.setup.bookableAt) < 30 * 60_000
    ? <p class="next-step done" role="status"><b>You're bookable.</b> <a href={`#/p/${p.handle}`}>See your profile</a></p> : null;
  const next = STEP[left[0]!];
  const here = next.tab === tab;
  return (
    <p class="next-step" role="status">
      <b>Get bookable: {BOOKABLE_STEPS.length - left.length} of {BOOKABLE_STEPS.length} done.</b>{' '}
      {here ? <>Next, on this page: {next.label(p).toLowerCase()}.</> : <>Next: <a href={editHref(p.handle, next.tab)}>{next.label(p).toLowerCase()}</a>.</>}
    </p>
  );
}
