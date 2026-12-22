// Front end 3: very local, word of mouth. Who your neighbors recommend, by neighborhood, and a place to ask.
import { render } from 'preact';
import { useState } from 'preact/hooks';
import '@tt/ui/styles.css';
import './theme.css';
import { AiBox, App, Avatar, Composer, Empty, Loading, PostCard, TalentRow, href, useLoad, useSession, get, type Brand } from '@tt/ui';
import type { ProfileCard, Recommendation } from '@tt/contract/core';

function Logo() {
  return <span class="heard-logo"><span class="heard-mark" aria-hidden>“</span>Heard in Tampa</span>;
}

function Quote({ rec, profile }: { rec: Recommendation; profile: ProfileCard }) {
  const s = useSession();
  return (
    <figure class="quote">
      <blockquote>“{rec.body}”</blockquote>
      <figcaption>
        <span class="muted sm">{rec.authorHandle ? <a href={href(`/p/${rec.authorHandle}`)}>{rec.authorName}</a> : rec.authorName}, about</span>
        <a class="quote-who" href={href(`/p/${profile.handle}`)}>
          <Avatar name={profile.name} url={profile.avatarUrl} size={36} square={profile.kind === 'business'} />
          <span><b>{profile.name}</b><span class="muted sm">{profile.headline}{profile.areaId ? ` · ${s.areaName(profile.areaId)}` : ''}</span></span>
        </a>
      </figcaption>
    </figure>
  );
}

function Hoods() {
  const s = useSession();
  const launched = new Set(s.ref.cities.filter((c) => c.launched).map((c) => c.id));
  return (
    <div class="hoods">
      {s.ref.areas.filter((a) => launched.has(a.cityId)).map((a) => <a class="hood" href={`#/hood/${a.slug}`}>{a.name}<span>{s.cityName(a.cityId)}</span></a>)}
    </div>
  );
}

function Home() {
  const s = useSession();
  const recs = useLoad(() => get.recommendations({ limit: 9 }), []);
  const asks = useLoad(() => get.feed({ kind: 'question' }), []);
  const [asking, setAsking] = useState(false);
  const ask = () => (s.me.account ? setAsking(true) : (location.hash = href('/join', { next: '/' })));
  return (
    <div class="heard">
      <section class="heard-hero">
        <h1>Ask around,<br />without asking around.</h1>
        <p>The photographer your cousin used, the DJ who packed that rooftop, the food truck everyone asks about. Recommended by people who worked with them, here in Tampa Bay.</p>
        <AiBox />
      </section>

      <section>
        <h2>What neighbors are saying</h2>
        {recs.loading && <Loading />}
        <div class="quotes">{recs.data?.map((r) => <Quote rec={r.rec} profile={r.profile} />)}</div>
        <p class="muted sm">Recommendations are written by people who worked together. Star ratings only come from bookings finished here.</p>
      </section>

      <section>
        <h2>By neighborhood</h2>
        <Hoods />
      </section>

      <section>
        <div class="results-head"><h2>Neighbors are asking</h2><button class="btn" onClick={ask}>Ask your neighbors</button></div>
        <div class="list">{asks.data?.slice(0, 4).map((p) => <PostCard p={p} reload={asks.reload} />)}</div>
        <a href={href('/gigs')}>Everything in the community →</a>
      </section>

      <section class="heard-join card">
        <div>
          <h2>Good at something? Let people vouch for you.</h2>
          <p class="muted">Make a profile, then ask the people you've worked with to recommend you. Word of mouth, written down.</p>
        </div>
        <a class="btn" href={href('/join')}>Make your profile</a>
      </section>
      {asking && <Composer initial="question" onClose={() => setAsking(false)} done={asks.reload} />}
    </div>
  );
}

/** #/hood and #/hood/:slug: who's based in a neighborhood, and what people say about them. */
function HoodScreen({ arg }: { arg?: string }) {
  const s = useSession();
  const area = arg ? s.ref.areas.find((a) => a.slug === arg) : undefined;
  const people = useLoad(() => (area ? get.search({ area: area.slug, sort: 'rating', limit: '30', preview: '1' }) : Promise.resolve(null)), [arg]);
  const recs = useLoad(() => (area ? get.recommendations({ area: area.slug }) : Promise.resolve([])), [arg]);
  if (!area) return <div class="heard"><h1>Neighborhoods</h1><p class="muted">Pick yours to see who's based there and what people say.</p><Hoods /></div>;
  return (
    <div class="heard">
      <a class="sm" href="#/hood">← All neighborhoods</a>
      <h1>{area.name}</h1>
      <p class="muted">{s.cityName(area.cityId)} · talent based here, and what people say about them.</p>
      {recs.data && recs.data.length > 0 && <div class="quotes">{recs.data.slice(0, 6).map((r) => <Quote rec={r.rec} profile={r.profile} />)}</div>}
      <h2>Based in {area.name}</h2>
      {people.loading && <Loading />}
      {people.data?.results.length === 0 && <Empty title={`Nobody listed in ${area.name} yet`}>Know someone good here? Send them the link to join.</Empty>}
      <div class="list">{people.data?.results.map((p) => <TalentRow p={p} />)}</div>
    </div>
  );
}

const brand: Brand = {
  frontend: 'local',
  name: 'Heard in Tampa',
  tagline: 'Who your neighbors recommend',
  pitch: '',
  examples: ['A photographer my neighbors liked in Seminole Heights', 'Bartender for a backyard party', 'Someone to do makeup for a quinceañera', 'Food truck for a block party'],
  leadCategories: ['photography', 'catering', 'bartending'],
  nav: [{ label: 'Neighborhoods', to: '/hood' }, { label: 'Community', to: '/gigs' }, { label: 'Find someone', to: '/search' }],
  words: { gigs: 'Community', gigsBlurb: 'Questions, news and gig calls from people near you. Ask anything; neighbors answer.' },
  screens: { hood: HoodScreen },
  Home, Logo,
};

render(<App brand={brand} />, document.getElementById('app')!);
