// Front end 4: the professional marketplace. Clear prices, verified reviews, compare and book.
import { render } from 'preact';
import '@fontsource-variable/dm-sans/opsz.css';
import '@fontsource-variable/fraunces/opsz.css';
import '@tt/ui/styles.css';
import './theme.css';
import { AiBox, App, Badge, ClassesRow, TalentTile, href, money, useLoad, useSession, get, type Brand } from '@tt/ui';

function Logo() {
  return (
    <span class="pro-logo">
      <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden>
        <rect width="28" height="28" rx="8" style="fill: var(--pick-brand)" />
        <path d="M7 18.5c2.2-1.6 4.6-1.6 7 0s4.8 1.6 7 0" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round" />
        <circle cx="14" cy="10.5" r="3.2" style="fill: var(--pick-accent)" />
      </svg>
      <span>TampaTalent <b>Pro</b></span>
    </span>
  );
}

const GROUPS = [
  { group: 'creative', title: 'Creative', blurb: 'Photo, video, music production, design, makeup' },
  { group: 'nightlife', title: 'Nightlife', blurb: 'DJs, promoters, hosts, live music, venues' },
  { group: 'vendor', title: 'Vendors', blurb: 'Food, bars, gear rental, decor, photo booths' },
] as const;

function Home() {
  const s = useSession();
  const featured = useLoad(() => get.featured(), []);
  const top = useLoad(() => get.search({ sort: 'rating', limit: '10' }), []);
  const deals = useLoad(get.deals, []);
  const gigs = useLoad(() => get.feed({ kind: 'gig_call' }), []);
  const roots = s.ref.categories.filter((c) => !c.parentId);

  return (
    <div class="home">
      <section class="hero">
        <div class="hero-copy">
          <h1>Book Tampa Bay's creatives, nightlife and vendors with clear prices.</h1>
          <p class="hero-sub">Compare packages, read reviews from real bookings, and request a date. You pay only once they accept.</p>
          <AiBox big />
        </div>
        <aside class="hero-side card">
          <b>Do this for a living?</b>
          <p class="muted">Get found by people within {s.ref.meta.radiusMi} miles who are booking now. Free to join. You keep your full price.</p>
          <a class="btn wide" href={href('/join')}>Offer your work</a>
          <a class="link sm" href="#/gigs">See open gig calls →</a>
        </aside>
      </section>

      <section class="trust">
        <div><b>Reviews you can trust</b><span class="muted">Stars only from bookings made and finished here.</span></div>
        <div><b>Local first</b><span class="muted">Everyone you see is within {s.ref.meta.radiusMi} miles, or chose your city.</span></div>
        <div><b>The full price up front</b><span class="muted">Packages, travel and the {s.ref.meta.platformFeePct}% service fee shown before you send.</span></div>
      </section>

      <section>
        <h2>Browse by category</h2>
        <div class="groups">
          {GROUPS.map((g) => (
            <div class="group card">
              <b>{g.title}</b>
              <span class="muted sm">{g.blurb}</span>
              <div class="chips">
                {roots.filter((c) => c.group === g.group).map((c) => <a class="chip" href={href('/search', { category: c.slug })}>{c.name}</a>)}
              </div>
            </div>
          ))}
        </div>
      </section>

      {featured.data && featured.data.length > 0 && (
        <section>
          <h2>Featured <span class="muted sm">· paid placement, always labeled</span></h2>
          <div class="tiles">{featured.data.map((p) => <TalentTile p={p} />)}</div>
        </section>
      )}

      <ClassesRow />

      {top.data && (
        <section>
          <div class="results-head"><h2>Top rated near you</h2><a href={href('/search', { sort: 'rating' })}>See all</a></div>
          <div class="tiles">{top.data.results.slice(0, 8).map((p) => <TalentTile p={p} />)}</div>
        </section>
      )}

      <div class="two">
        {deals.data && deals.data.length > 0 && (
          <section>
            <h2>Deals this month</h2>
            <div class="list">
              {deals.data.slice(0, 5).map(({ deal, profile }) => (
                <a class="deal-row" href={href(`/p/${profile.handle}`)}>
                  <Badge tone="good">{deal.kind === 'member_only' ? 'Members' : 'Deal'}</Badge>
                  <span><b>{deal.title}</b> <span class="muted">· {profile.name}</span></span>
                </a>
              ))}
            </div>
          </section>
        )}
        {gigs.data && gigs.data.length > 0 && (
          <section>
            <div class="results-head"><h2>Open gig calls</h2><a href="#/gigs">All</a></div>
            <div class="list">
              {gigs.data.slice(0, 4).map((p) => (
                <a class="deal-row" href="#/gigs">
                  <span><b>{p.title}</b><br /><span class="muted sm">{s.cat(p.categoryId)?.name}{p.budgetCents ? ` · ${money(p.budgetCents)}` : ''}{p.gigDate ? ` · ${new Date(p.gigDate + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</span></span>
                </a>
              ))}
            </div>
          </section>
        )}
      </div>

      <section class="cta-band">
        <div>
          <h2>One account. Hire, and get hired.</h2>
          <p>Run a profile for each thing you do: your DJ name, your photo business, your crew.</p>
        </div>
        <a class="btn" href={href('/join')}>Create your profile</a>
      </section>
    </div>
  );
}

const brand: Brand = {
  frontend: 'pro',
  name: 'TampaTalent Pro',
  tagline: 'Book local talent with clear prices',
  pitch: '',
  examples: ['Bilingual wedding photographer under $2k', 'Reggaetón DJ in Ybor', 'DJ lessons for beginners', 'Food truck for 100 people'],
  leadCategories: ['photography', 'djs', 'videography'],
  nav: [{ label: 'Find talent', to: '/search' }, { label: 'Gig calls', to: '/gigs' }, { label: 'Plans', to: '/plans' }],
  Home, Logo, themes: true,
};

render(<App brand={brand} />, document.getElementById('app')!);
