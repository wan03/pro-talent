// i18n: done
// Links into the profile editor. Kept apart from edit.tsx so screens that only link to it (a profile's owner card)
// don't load the editor itself.
import { go, href } from './app.tsx';
import { t } from './i18n.tsx';

export const EDIT_TABS = [['basics', t('Basics')], ['work', t('Photo and work')], ['services', t('Services and prices')], ['travel', t('Travel')], ['calendar', t('Calendar')], ['deals', t('Deals')], ['rentals', t('Rentals')], ['promote', t('Get featured')], ['payouts', t('Get paid')], ['verify', t('Get verified')]] as const;
export type EditTab = (typeof EDIT_TABS)[number][0];

/** For the owner card and "Your profiles": straight to the right tab. */
export const editHref = (handle: string, tab?: EditTab) => href(`/edit/${handle}`, tab ? { tab } : undefined);
export const goEdit = (handle: string, tab?: EditTab) => go(`/edit/${handle}`, tab ? { tab } : undefined);
