// Links into the profile editor. Kept apart from edit.tsx so screens that only link to it (a profile's owner card)
// don't load the editor itself.
import { go, href } from './app.tsx';

export const EDIT_TABS = [['basics', 'Basics'], ['work', 'Photo and work'], ['services', 'Services and prices'], ['travel', 'Travel'], ['calendar', 'Calendar'], ['deals', 'Deals'], ['rentals', 'Rentals'], ['promote', 'Get featured'], ['payouts', 'Get paid'], ['verify', 'Get verified']] as const;
export type EditTab = (typeof EDIT_TABS)[number][0];

/** For the owner card and "Your profiles": straight to the right tab. */
export const editHref = (handle: string, tab?: EditTab) => href(`/edit/${handle}`, tab ? { tab } : undefined);
export const goEdit = (handle: string, tab?: EditTab) => go(`/edit/${handle}`, tab ? { tab } : undefined);
