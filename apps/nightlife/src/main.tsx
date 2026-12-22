// Front end 2: nightlife-first. DJs, promoters, hosts and the rooms they play; gig calls up top because nights fill fast.
import { render } from 'preact';
import { useState } from 'preact/hooks';
import '@tt/ui/styles.css';
import './theme.css';
import {
  AiBox, App, Avatar, Empty, Loading, PortfolioTile, PostCard, Problem, Stars, date, href, money, useLoad, useSession, get,
  type Brand,
} from '@tt/ui';
import type { ProfileCard } from '@tt/contract/core';

function Logo() {
  return <span class="bad-logo">BAY<span>AFTER</span>DARK</span>;
}

const GENRES = ['Hip hop', 'Latin', 'House', 'R&B', 'Open format', 'EDM'];

function Act({ p }: { p: ProfileCard }) {
  return (
    <a class="act" href={href(`/p/${p.handle}`)}>
      <Avatar name={p.name} url={p.avatarUrl} size={120} square={p.kind === 'business'} />
      <b>{p.name}</b>
      <span>{p.headline}</span>
      <span class="act-meta"><Stars rating={p.rating} count={p.reviewCount} small />{p.fromCents ? ` · from ${money(p.fromCents)}` : ''}</span>
    </a>
  );
}

function Home() {
  const s = useSession();
  const [genre, setGenre] = useState('');
  const gigs = useLoad(() => get.feed({ kind: 'gig_call' }), []);
  const djs = useLoad(() => get.search({ category: 'djs', 'attr.genre': genre || undefined, sort: 'rating', limit: '8' }), [genre]);
  const promo = useLoad(() => get.search({ category: 'promoters', sort: 'rating', limit: '4' }), []);
  const hosts = useLoad(() => get.search({ category: 'hosts', sort: 'rating', limit: '4' }), []);
  const soon = gigs.data?.filter((g) => g.gigDate).sort((a, b) => a.gigDate!.localeCompare(b.gigDate!)).slice(0, 4) ?? [];
  return (
    <div class="bad">
      <section class="bad-hero">
        <h1>Tampa Bay<br />after dark.</h1>
        <p>DJs, promoters, hosts and live acts within {s.ref.meta.radiusMi} miles. See who's playing, hear their sets, book the night.</p>
        <AiBox />
      </section>

      <section>
        <div class="results-head"><h2>Coming up</h2><a href={href('/gigs', { kind: 'gig_call' })}>All gig calls</a></div>
        {gigs.loading && <Loading />}
        <div class="bad-gigs">
          {soon.map((g) => (
            <a class="bad-gig" href={href('/gigs', { kind: 'gig_call' })}>
              <span class="bad-date">{date(g.gigDate!)}</span>
              <b>{g.title}</b>
              <span class="muted sm">{s.cat(g.categoryId)?.name}{g.budgetCents ? ` · ${money(g.budgetCents)}` : ''} · {g.applicationCount} applied</span>
            </a>
          ))}
        </div>
      </section>

      <section>
        <div class="results-head"><h2>DJs</h2><a href={href('/search', { category: 'djs', 'attr.genre': genre || undefined })}>See all</a></div>
        <div class="bad-genres" role="group" aria-label="Genre">
          <button class={!genre ? 'on' : ''} onClick={() => setGenre('')}>All</button>
          {GENRES.map((g) => <button class={genre === g ? 'on' : ''} onClick={() => setGenre(g)}>{g}</button>)}
        </div>
        {djs.data?.results.length === 0 && <p class="muted">No {genre} DJs near you yet.</p>}
        <div class="acts">{djs.data?.results.map((p) => <Act p={p} />)}</div>
      </section>

      <div class="bad-two">
        <section><div class="results-head"><h2>Promoters</h2><a href={href('/search', { category: 'promoters' })}>All</a></div><div class="acts small">{promo.data?.results.map((p) => <Act p={p} />)}</div></section>
        <section><div class="results-head"><h2>Hosts and MCs</h2><a href={href('/search', { category: 'hosts' })}>All</a></div><div class="acts small">{hosts.data?.results.map((p) => <Act p={p} />)}</div></section>
      </div>

      <section>
        <div class="results-head"><h2>The rooms</h2><a href="#/venues">All venues</a></div>
        <Venues />
      </section>

      <section class="bad-join">
        <h2>Play out more.</h2>
        <p>Put up your sets, your rate and your genres. Promoters and venues book you straight from here, and you keep your full rate.</p>
        <a class="btn" href={href('/join')}>Get on the list</a>
      </section>
    </div>
  );
}

function Venues() {
  const s = useSession();
  return (
    <div class="rooms">
      {s.ref.venues.filter((v) => s.ref.cities.find((c) => c.id === v.cityId)?.launched).map((v) => (
        <a class="room" href={`#/venues/${v.id}`}>
          <b>{v.name}</b><span>{v.kind}{v.areaId ? ` · ${s.areaName(v.areaId)}` : ''}</span>
        </a>
      ))}
    </div>
  );
}

/** #/venues and #/venues/:id. A real place: facts only, plus the work and words of talent who played there. */
function VenueScreen({ arg }: { arg?: string }) {
  if (!arg) return <div class="bad"><h1>Venues</h1><p class="muted">Real Tampa Bay rooms. Open one to see who has played or worked there.</p><Venues /></div>;
  return <VenueOne id={arg} />;
}
function VenueOne({ id }: { id: string }) {
  const s = useSession();
  const v = useLoad(() => get.venue(id), [id]);
  const [showAll, setShowAll] = useState(false);
  if (v.loading) return <Loading />;
  if (v.error) return <Problem error={v.error} />;
  const { venue, profiles, work, recommendations } = v.data!;
  const shots = work.filter((w) => w.item.mediaUrl); // work without a picture yet stays on the profile only
  return (
    <div class="bad">
      <a href="#/venues" class="sm">← All venues</a>
      <h1 class="venue-name">{venue.name}</h1>
      <p class="muted">{venue.kind}{venue.areaId ? ` · ${s.areaName(venue.areaId)}` : ''} · {s.cityName(venue.cityId)}</p>
      <p class="note">This page lists talent on this site who say they've worked here. It isn't run by {venue.name}{venue.claimedProfileId ? '' : ', and they haven\'t claimed it yet'}.</p>
      <h2>Who's played here</h2>
      {profiles.length === 0 ? <Empty title="Nobody yet">Talent add the venue to their work to show up here.</Empty>
        : <><div class="acts small">{profiles.slice(0, showAll ? undefined : 12).map((p) => <Act p={p} />)}</div>
            {profiles.length > 12 && !showAll && <button class="btn ghost" onClick={() => setShowAll(true)}>All {profiles.length} who played here</button>}</>}
      {shots.length > 0 && <><h2>Nights here</h2><div class="pf-grid">{shots.slice(0, 12).map((w) => <a href={href(`/p/${w.profile.handle}`)}><PortfolioTile item={w.item} /></a>)}</div></>}
      {recommendations.length > 0 && <><h2>Said about people who worked here</h2>{recommendations.slice(0, 6).map((r) => <div class="rec"><p>“{r.rec.body}”</p><span class="muted sm">{r.rec.authorName} on <a href={href(`/p/${r.profile.handle}`)}>{r.profile.name}</a></span></div>)}</>}
    </div>
  );
}

function Tonight() {
  const feed = useLoad(() => get.feed({ kind: 'gig_call' }), []);
  return (
    <div class="bad">
      <h1>Gig calls</h1>
      <p class="muted">Nights that need someone. Apply in one tap with your profile.</p>
      {feed.loading && <Loading />}
      <div class="list">{feed.data?.map((p) => <PostCard p={p} reload={feed.reload} />)}</div>
    </div>
  );
}

const brand: Brand = {
  frontend: 'nightlife',
  name: 'Bay After Dark',
  tagline: 'DJs, promoters and the rooms they play',
  pitch: '',
  examples: ['Reggaetón DJ in Ybor this Saturday', 'Bilingual host for a quinceañera', 'Promoter for a rooftop day party', 'Live band for a lounge'],
  leadCategories: ['djs', 'promoters', 'hosts', 'live-music'],
  nav: [{ label: 'DJs', to: '/search?category=djs' }, { label: 'Gig calls', to: '/tonight' }, { label: 'Venues', to: '/venues' }, { label: 'Plans', to: '/plans' }],
  words: { gigs: 'The board', gigsBlurb: 'Gig calls, questions and news from the scene.' },
  screens: { venues: VenueScreen, tonight: Tonight },
  Home, Logo,
};

render(<App brand={brand} />, document.getElementById('app')!);
