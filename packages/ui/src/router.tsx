// Every front end mounts <App brand={…} />: same screens, its own Home, look and words.
import { useEffect } from 'preact/hooks';
import { SessionProvider, useRoute, useSession, type Brand } from './app.tsx';
import { BookScreen } from './book.tsx';
import { ListsScreen } from './business.tsx';
import { EditScreen } from './edit.tsx';
import { Empty } from './parts.tsx';
import { EmailOffScreen, GigsScreen, JoinScreen, MeScreen, PlansScreen } from './people.tsx';
import { SignInScreen } from './signin.tsx';
import { ProfileScreen } from './profile.tsx';
import { SearchScreen } from './search.tsx';
import { Shell } from './shell.tsx';
import { BookingDetail, BookingsScreen, InboxScreen } from './work.tsx';
import { CategoriesScreen, MoneyScreen, ReportsScreen, ResultsScreen, TeamLogScreen, VerifyQueueScreen } from './admin.tsx';
import { PaymentsScreen } from './pay.tsx';
import { FeedbackScreen } from './feedback-team.tsx';
import { HealthScreen } from './health.tsx';
import { PeopleScreen } from './team-people.tsx';
import { LegalScreen } from './legal.tsx';

/** Tab titles; a profile and a search name themselves (useTitle). */
const TITLES: Record<string, string> = {
  book: 'Book', bookings: 'Bookings', inbox: 'Messages', gigs: 'Gig calls', join: 'Join', signin: 'Sign in', me: 'Settings',
  plans: 'Plans', edit: 'Edit profile', lists: 'Saved', payments: 'Payments', legal: 'Terms and policies',
  results: 'Team', reports: 'Team · Reports', people: 'Team · People', categories: 'Team · Categories', verify: 'Team · Verification',
  money: 'Team · Money', feedback: 'Team · Feedback', health: 'Team · Health', log: 'Team · Log',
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
    default: return <Empty title="Page not found"><a href="#/">Go home</a></Empty>;
  }
}

export function App({ brand }: { brand: Brand }) {
  return <SessionProvider brand={brand}><Shell><Screens /></Shell></SessionProvider>;
}
