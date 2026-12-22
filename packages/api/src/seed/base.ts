// What every start has, production included: the cities, areas, venues, categories and plans. No people: those are
// the demo's (people.ts) or real sign-ups.
import { memoryRecords, type Store } from '../store.ts';
import { areas, cities, venues } from './places.ts';
import { categories } from './categories.ts';

export function buildBase(): Store {
  return {
    cities, areas, venues, categories: categories.map((c) => ({ ...c, active: true })),
    accounts: new Map(), profiles: new Map(), services: [], portfolio: [], deals: [], rentals: [],
    ...memoryRecords(), recommendations: [], posts: [], replies: [], comments: [], notifications: [], invites: [], classes: [], reports: [], verifications: new Map(), startedAt: new Date().toISOString(), applications: [],
    messages: [], featured: [], shortlists: [], uploads: new Map(), events: [],
    plans: [
      { code: 'passport', name: 'Passport', priceCents: 3000, period: 'month', perks: ['Use other cities fully', 'Show up as local in cities you choose', 'Member deals'] },
      { code: 'business', name: 'Business', priceCents: 9900, period: 'month', perks: ['Talent search with saved shortlists', 'See applications to your gig calls', 'Passport included', 'Team seats'] },
    ],
    seq: 1000,
  };
}
