// Front end 1: artist-first. The work is the hero: a wall of what Tampa Bay's creatives made, then who made it.
import { render } from 'preact';
import { useState } from 'preact/hooks';
import '@tt/ui/styles.css';
import './theme.css';
import { AiBox, App, Avatar, Empty, Loading, href, useLoad, useSession, get, type Brand, type WorkPiece } from '@tt/ui';

function Logo() {
  return <span class="made-logo">Tampa <i>Made</i></span>;
}

const CREATIVE = ['photography', 'videography', 'music-production', 'design', 'beauty', 'live-music'];

function Wall({ pieces }: { pieces: WorkPiece[] }) {
  return (
    <div class="wall">
      {pieces.map(({ item, profile }) => (
        <a class="wall-piece" href={href(`/p/${profile.handle}`)}>
          <img src={item.mediaUrl!} alt={`${item.caption}, by ${profile.name}`} loading="lazy" />
          {item.mediaKind !== 'photo' && <span class="wall-kind" aria-hidden>{item.mediaKind === 'video' ? '▶' : '♫'}</span>}
          <span class="wall-cap">
            <Avatar name={profile.name} url={profile.avatarUrl} size={28} />
            <span><b>{profile.name}</b><span>{item.caption}</span></span>
          </span>
        </a>
      ))}
    </div>
  );
}

function Home() {
  const s = useSession();
  const [cat, setCat] = useState('');
  const work = useLoad(() => get.work({ category: cat || undefined, limit: 60 }), [cat]);
  const fresh = useLoad(() => get.search({ category: cat || undefined, sort: 'rating', limit: '6' }), [cat]);
  const cats = CREATIVE.map((c) => s.cat(c)).filter(Boolean);
  return (
    <div class="made">
      <section class="made-hero">
        <h1>Made in Tampa Bay.<br /><i>Book who made it.</i></h1>
        <p>Photographers, filmmakers, producers, designers and artists, judged by their work. Every piece here is by someone within {s.ref.meta.radiusMi} miles of you.</p>
        <AiBox />
      </section>

      <nav class="made-filter" aria-label="Filter the work">
        <button class={!cat ? 'on' : ''} onClick={() => setCat('')}>Everything</button>
        {cats.map((c) => <button class={cat === c!.slug ? 'on' : ''} onClick={() => setCat(c!.slug)}>{c!.name}</button>)}
      </nav>

      {work.loading && !work.data && <Loading />}
      {work.data && work.data.length === 0 && <Empty title="No work posted here yet">Artists add work from their profile.</Empty>}
      {work.data && <Wall pieces={work.data} />}

      {fresh.data && fresh.data.results.length > 0 && (
        <section class="made-people">
          <h2>The artists</h2>
          <div class="made-row">
            {fresh.data.results.map((p) => (
              <a class="made-artist" href={href(`/p/${p.handle}`)}>
                <Avatar name={p.name} url={p.avatarUrl} size={72} square={p.kind === 'business'} />
                <b>{p.name}</b><span>{p.headline}</span>
              </a>
            ))}
          </div>
          <a class="btn ghost" href={href('/search', { category: cat || undefined })}>See every artist</a>
        </section>
      )}

      <section class="made-join">
        <h2>Your work belongs here.</h2>
        <p>Post 3 to 6 pieces, set your prices, and get booked by people nearby. Free, and you keep your full price.</p>
        <a class="btn" href={href('/join')}>Show your work</a>
      </section>
    </div>
  );
}

const brand: Brand = {
  frontend: 'artist',
  name: 'Tampa Made',
  tagline: 'Tampa Bay creatives, by their work',
  pitch: '',
  examples: ['Moody portrait photographer in Ybor', 'Music video with drone shots', 'Flyer designer for a Saturday party', 'Producer for R&B beats'],
  leadCategories: CREATIVE,
  nav: [{ label: 'Work', to: '/' }, { label: 'Artists', to: '/search' }, { label: 'Gig calls', to: '/gigs' }, { label: 'Plans', to: '/plans' }],
  profileLayout: 'work',
  Home, Logo,
};

render(<App brand={brand} />, document.getElementById('app')!);
