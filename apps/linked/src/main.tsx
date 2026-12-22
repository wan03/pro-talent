// Front end 5: local, but linked to other cities. Passport and travel first: Tampa talent who work Miami, Orlando and
// New York, and other cities' talent who come to Tampa. Prices include the trip before anyone asks.
import { render } from 'preact';
import '@tt/ui/styles.css';
import './theme.css';
import { AiBox, App, Empty, Loading, TalentRow, TalentTile, href, money, useLoad, useSession, get, type Brand } from '@tt/ui';
import type { City } from '@tt/contract/core';

function Logo() {
  return <span class="tb-logo"><svg width="26" height="26" viewBox="0 0 26 26" aria-hidden><circle cx="7" cy="13" r="5" fill="var(--accent)" /><circle cx="19" cy="13" r="5" fill="none" stroke="currentColor" stroke-width="2.2" /><path d="M12 13h2" stroke="currentColor" stroke-width="2.2" /></svg>Tampa <span>&amp;</span> Beyond</span>;
}

const pt = (c: City) => `${c.center.lat},${c.center.lng}`;

function Home() {
  const s = useSession();
  const home = s.ref.cities.find((c) => c.id === 'c-tpa')!;
  const away = s.ref.cities.filter((c) => !c.launched);
  const comingIn = useLoad(() => get.search({ travelsTo: home.id, preview: '1', sort: 'rating', limit: '8' }), []);
  // Tampa Bay talent who count as local somewhere else too (their own Passport), by city.
  const goingOut = useLoad(async () => {
    const bay = new Set(s.ref.cities.filter((c) => c.launched).map((c) => c.id));
    const lists = await Promise.all(away.map((c) => get.search({ travelsTo: c.id, preview: '1', sort: 'rating', limit: '20' }).then((r) => r.results.filter((p) => bay.has(p.cityId)).map((p) => ({ p, city: c.name })))));
    const by = new Map<string, { p: (typeof lists)[number][number]['p']; cities: string[] }>();
    for (const { p, city } of lists.flat()) { const x = by.get(p.id) ?? { p, cities: [] }; x.cities.push(city); by.set(p.id, x); }
    return [...by.values()];
  }, []);
  const passport = s.ref.meta.plans.find((p) => p.code === 'passport');
  return (
    <div class="tb">
      <section class="tb-hero">
        <div>
          <h1>Tampa Bay talent,<br />wherever the night is.</h1>
          <p>Book a Tampa photographer for your Miami wedding, or bring an Orlando DJ to Ybor. Travel is in the price before you ask, and flight plus hotel can be booked in the same request.</p>
          <AiBox />
        </div>
        <div class="tb-route" aria-hidden>
          {s.ref.cities.map((c) => <span class={c.launched ? 'on' : ''}>{c.name}</span>)}
        </div>
      </section>

      <section>
        <h2>Pick a city</h2>
        <div class="tb-cities">
          {s.ref.cities.map((c) => (
            <a class={`tb-city ${c.launched ? 'home' : ''}`} href={`#/city/${c.slug}`}>
              <b>{c.name}</b><span>{c.state}{c.launched ? ' · Tampa Bay, open now' : ' · through Passport'}</span>
            </a>
          ))}
        </div>
      </section>

      <section>
        <div class="results-head"><h2>Tampa Bay talent who'll come to you</h2></div>
        <p class="muted">Based here, and local in other cities too with their Passport: no out-of-town fee when they work there.</p>
        {goingOut.loading && <Loading />}
        {goingOut.data?.length === 0 && <p class="muted">Nobody yet.</p>}
        <div class="tiles">{goingOut.data?.map((x) => <div class="tb-going"><TalentTile p={x.p} /><span class="tb-also">Also local in {x.cities.join(', ')}</span></div>)}</div>
      </section>

      <section>
        <div class="results-head"><h2>From other cities, local in Tampa</h2><a href={`#/city/tampa`}>See all</a></div>
        <p class="muted">These people chose Tampa Bay with their Passport, so they book here like anyone local.</p>
        {comingIn.loading && <Loading />}
        {comingIn.data?.results.length === 0 && <p class="muted">Nobody yet.</p>}
        <div class="tiles">{comingIn.data?.results.map((p) => <TalentTile p={p} />)}</div>
      </section>

      <section class="tb-how">
        <div class="card"><b>Free: everything within {s.ref.meta.radiusMi} miles</b><p class="muted">Search, book and message anyone near where you are.</p></div>
        <div class="card lead"><b>Passport{passport ? ` · ${money(passport.priceCents)}/mo` : ''}</b>
          <p class="muted">Hiring: book in {away.map((c) => c.name).join(', ')} and every new city. Talent: choose the cities where you count as local.</p>
          <a class="btn wide" href="#/plans">Get Passport</a></div>
        <div class="card"><b>The trip, in the price</b><p class="muted">The talent's travel fee, or a flight and hotel at partner rates, shown before you send the request. Nothing is charged until they accept.</p></div>
      </section>
    </div>
  );
}

/** #/city/:slug: who's based there, and who from elsewhere counts as local there. */
function CityScreen({ arg }: { arg?: string }) {
  const s = useSession();
  const city = s.ref.cities.find((c) => c.slug === arg);
  const based = useLoad(() => (city ? get.search({ around: pt(city), preview: '1', sort: 'rating', limit: '40' }) : Promise.resolve(null)), [arg]);
  const visiting = useLoad(() => (city ? get.search({ travelsTo: city.id, preview: '1', sort: 'rating', limit: '40' }) : Promise.resolve(null)), [arg]);
  if (!city) return <Empty title="Pick a city"><a href="#/">Back</a></Empty>;
  const locked = based.data?.results.some((p) => p.access === 'preview');
  return (
    <div class="tb">
      <a class="sm" href="#/">← All cities</a>
      <h1 class="tb-cityname">{city.name}<span>, {city.state}</span></h1>
      {!s.me.viewer.hasPassport && locked && (
        <div class="note">You're more than {s.ref.meta.radiusMi} miles from {city.name}, so you can look but not book. <a href="#/plans">Passport</a> opens it, or book anyone who counts as local where you are.</div>
      )}
      <h2>Based in and around {city.name}</h2>
      {based.loading && <Loading />}
      {based.data?.results.length === 0 && <p class="muted">Nobody based here yet.</p>}
      <div class="list">{based.data?.results.map((p) => <TalentRow p={p} />)}</div>
      <h2>From elsewhere, local in {city.name}</h2>
      <p class="muted sm">They chose {city.name} with Passport: no out-of-town travel fee.</p>
      {visiting.loading && <Loading />}
      {visiting.data?.results.length === 0 && <p class="muted">Nobody yet. Talent with Passport add cities from their profile's Travel tab.</p>}
      <div class="list">{visiting.data?.results.map((p) => <TalentRow p={p} />)}</div>
    </div>
  );
}

const brand: Brand = {
  frontend: 'linked',
  name: 'Tampa & Beyond',
  tagline: 'Tampa Bay talent, linked to other cities',
  pitch: '',
  examples: ['Tampa wedding photographer for a Miami wedding', 'Orlando DJ for a party in Ybor', 'Videographer who travels to New York', 'Host who speaks Spanish, will travel'],
  leadCategories: ['photography', 'djs', 'videography'],
  nav: [{ label: 'Cities', to: '/' }, { label: 'Find talent', to: '/search?preview=1' }, { label: 'Gig calls', to: '/gigs' }, { label: 'Passport', to: '/plans' }],
  screens: { city: CityScreen },
  Home, Logo,
};

render(<App brand={brand} />, document.getElementById('app')!);
