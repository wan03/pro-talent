// Every front end mounts <App brand={…} />: same screens, its own Home, look and words.
// i18n: done
import { t } from './i18n.tsx';
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { SessionProvider, useRoute, useSession, type Brand } from './app.tsx';
import { Empty, Loading } from './parts.tsx';
import { ProfileScreen } from './profile.tsx';
import { SearchScreen } from './search.tsx';
import { Shell } from './shell.tsx';

// Home, search and profiles are where people land (shared links, search engines), so they come with the page.
// Every other screen is its own file, fetched the first time it's opened (launch plan PRD-3).
const RELOADED = 'tt.reloaded-for-update';
function later<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let got: ComponentType<P> | null = null;
  let loading: Promise<ComponentType<P>> | null = null;
  return function Later(props: P) {
    const [, redraw] = useState(0);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (got) return;
      loading ??= load();
      loading.then((C) => { got = C; sessionStorage.removeItem(RELOADED); redraw((n) => n + 1); }, () => {
        loading = null;
        // After a deploy the old files are gone: load the new version once, then say so if it still fails.
        if (navigator.onLine && !sessionStorage.getItem(RELOADED)) { sessionStorage.setItem(RELOADED, '1'); location.reload(); } else setFailed(true);
      });
    }, []);
    if (got) { const C = got; return <C {...props} />; }
    if (failed) return <Empty title={t("This page didn't load")}>{t('Check your connection, then')} <a href="" onClick={() => location.reload()}>{t('try again')}</a>.</Empty>;
    return <Loading />;
  };
}

const BookScreen = later(() => import('./book.tsx').then((m) => m.BookScreen));
const ListsScreen = later(() => import('./business.tsx').then((m) => m.ListsScreen));
const EditScreen = later(() => import('./edit.tsx').then((m) => m.EditScreen));
const EmailOffScreen = later(() => import('./people.tsx').then((m) => m.EmailOffScreen));
const GigsScreen = later(() => import('./people.tsx').then((m) => m.GigsScreen));
const JoinScreen = later(() => import('./people.tsx').then((m) => m.JoinScreen));
const MeScreen = later(() => import('./people.tsx').then((m) => m.MeScreen));
const PlansScreen = later(() => import('./people.tsx').then((m) => m.PlansScreen));
const SignInScreen = later(() => import('./signin.tsx').then((m) => m.SignInScreen));
const BookingDetail = later(() => import('./work.tsx').then((m) => m.BookingDetail));
const BookingsScreen = later(() => import('./work.tsx').then((m) => m.BookingsScreen));
const InboxScreen = later(() => import('./work.tsx').then((m) => m.InboxScreen));
const CategoriesScreen = later(() => import('./admin.tsx').then((m) => m.CategoriesScreen));
const MoneyScreen = later(() => import('./admin.tsx').then((m) => m.MoneyScreen));
const ReportsScreen = later(() => import('./admin.tsx').then((m) => m.ReportsScreen));
const ResultsScreen = later(() => import('./admin.tsx').then((m) => m.ResultsScreen));
const TeamLogScreen = later(() => import('./admin.tsx').then((m) => m.TeamLogScreen));
const VerifyQueueScreen = later(() => import('./admin.tsx').then((m) => m.VerifyQueueScreen));
const PaymentsScreen = later(() => import('./pay.tsx').then((m) => m.PaymentsScreen));
const FeedbackScreen = later(() => import('./feedback-team.tsx').then((m) => m.FeedbackScreen));
const HealthScreen = later(() => import('./health.tsx').then((m) => m.HealthScreen));
const PeopleScreen = later(() => import('./team-people.tsx').then((m) => m.PeopleScreen));
const LegalScreen = later(() => import('./legal.tsx').then((m) => m.LegalScreen));

/** Tab titles; a profile and a search name themselves (useTitle). */
const TITLES: Record<string, string> = {
  book: t('Book'), bookings: t('Bookings'), inbox: t('Messages'), gigs: t('Gig calls'), join: t('Join'), signin: t('Sign in'), me: t('Settings'),
  plans: t('Plans'), edit: t('Edit profile'), lists: t('Shortlists'), payments: t('Payments'), legal: t('Terms and policies'),
  results: t('Team'), reports: t('Team · Reports'), people: t('Team · People'), categories: t('Team · Categories'), verify: t('Team · Verification'),
  money: t('Team · Money'), feedback: t('Team · Feedback'), health: t('Team · Health'), log: t('Team · Log'),
};

function Screens() {
  const { path: [a, b] } = useRoute();
  const { brand: { Home, screens, name } } = useSession();
  useEffect(() => { if (a !== 'p' && a !== 'search') document.title = a && TITLES[a] ? `${TITLES[a]} · ${name}` : name; }, [a, name]);
  const Own = a ? screens?.[a] : undefined;
  if (Own) return <Own arg={b} />;
  switch (a) {
    case undefined: return <Home />;
    case 'search': return <SearchScreen />;
    case 'p': return <ProfileScreen handle={b!} />;
    case 'book': return <BookScreen handle={b!} />;
    case 'bookings': return b ? <BookingDetail id={b} /> : <BookingsScreen />;
    case 'inbox': return <InboxScreen id={b} />;
    case 'gigs': return <GigsScreen />;
    case 'join': return <JoinScreen />;
    case 'signin': return <SignInScreen />;
    case 'me': return <MeScreen />;
    case 'plans': return <PlansScreen />;
    case 'edit': return <EditScreen handle={b!} />;
    case 'lists': return <ListsScreen />;
    case 'results': return <ResultsScreen />;
    case 'reports': return <ReportsScreen />;
    case 'people': return <PeopleScreen />;
    case 'categories': return <CategoriesScreen />;
    case 'verify': return <VerifyQueueScreen />;
    case 'money': return <MoneyScreen />;
    case 'payments': return <PaymentsScreen />;
    case 'feedback': return <FeedbackScreen />;
    case 'health': return <HealthScreen />;
    case 'log': return <TeamLogScreen />;
    case 'legal': return <LegalScreen page={b} />;
    case 'email-off': return <EmailOffScreen />;
    default: return <Empty title={t('Page not found')}><a href="#/">{t('Go home')}</a></Empty>;
  }
}

export function App({ brand }: { brand: Brand }) {
  return <SessionProvider brand={brand}><Shell><Screens /></Shell></SessionProvider>;
}
