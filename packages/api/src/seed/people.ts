// Fictional talent, vendors and hirers. Every row here is seed=true.
// Names are made up; any match with a real person is accidental. Venues are real places (facts only).
import type { Deal, LessonInfo, LessonOption, PortfolioItem, Post, Recommendation, RentalItem, Review, Service, TravelPolicy } from '@tt/contract';
import { PHOTOS } from './photos.ts';
import { packageFrom, priceBooking } from '@tt/contract';
import { addReview, busyId, upgradeLanguages, type Account, type BookingRec, type FeaturedSlot, type ProfileRec, type Store, type Thread } from '../store.ts';
import { areas, cities, venues } from './places.ts';
import { categories, categoryBySlug, descendants as descendantsOf } from './categories.ts';
import { buildBase } from './base.ts';

export const SEED_TODAY = '2026-11-22';

// Small deterministic RNG so the demo data is the same on every start.
function rng(seed: number) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return {
    next,
    int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    chance: (p: number) => next() < p,
  };
}

const FIRST = ['Maya', 'Andre', 'Lucía', 'Marcus', 'Tasha', 'Diego', 'Brianna', 'Kendrick', 'Sofía', 'Jalen', 'Camila', 'Theo',
  'Imani', 'Rafael', 'Kayla', 'Omar', 'Valeria', 'Devon', 'Nia', 'Gabriel', 'Aaliyah', 'Mateo', 'Jordan', 'Isabela', 'Xavier',
  'Simone', 'Luis', 'Janelle', 'Tre', 'Daniela', 'Cole', 'Ariana', 'Malik', 'Paola', 'Reggie', 'Esme', 'Darius', 'Lena', 'Hector', 'Bria'];
const LAST = ['Okafor', 'Rivas', 'Bennett', 'Delgado', 'Whitaker', 'Montes', 'Pryor', 'Castellanos', 'Hale', 'Quiñones', 'Mercer',
  'Ibarra', 'Langston', 'Solís', 'Avery', 'Duarte', 'Fairley', 'Ocampo', 'Rhodes', 'Villanueva', 'Kingsley', 'Arce', 'Tolliver',
  'Serrano', 'Banks', 'Paredes', 'Holloway', 'Navarro', 'Crane', 'Esquivel'];
const STAGE = ['Nova', 'Kairo', 'Mango', 'Static', 'Velvet', 'Riptide', 'Solstice', 'Bambú', 'Halo', 'Lowkey', 'Cypher', 'Marea', 'Juno', 'Tempo'];
const BIZ_A = ['Bayline', 'Saltmarsh', 'Gulfside', 'Palmetto', 'Brick Street', 'Tidewater', 'Sunset Row', 'Riverwalk', 'Mangrove', 'Old Hyde'];

/** An hourly package gives its minimum hours last; its dollars are the rate per hour. */
type Pkg = [name: string, dollars: number, minutes: number | null, includes: string[], minHours?: number];
interface Arch {
  cat: string; n: number; kind: 'person' | 'business'; naming: 'person' | 'stage' | 'biz';
  bizSuffix?: string[];
  headline: string[]; about: string;
  title: string; mode: Service['pricingMode']; from?: number; pkgs?: Pkg[];
  /** Extras on the service: name, dollars, whether more than one can be taken. Fixed prices (no random draws). */
  addOns?: [name: string, dollars: number, multi?: boolean][];
  attrs?: () => Record<string, string | number | boolean>;
  captions: string[]; media?: PortfolioItem['mediaKind'];
  rentals?: [string, number, number][];
}

let R = rng(20261122);
const A = (cat: string) => categoryBySlug.get(cat)!.attributes;
const enumOf = (cat: string, key: string) => A(cat).find((a) => a.key === key)?.options ?? [];

const archs: Arch[] = [
  { cat: 'wedding-photography', n: 3, kind: 'person', naming: 'person', headline: ['Wedding photographer, Tampa Bay', 'Weddings and elopements, Gulf Coast light', 'Bilingual wedding photography'],
    about: 'I photograph weddings around Tampa Bay, from courthouse elopements to 300-guest receptions. Calm on the day, fast on delivery.',
    title: 'Wedding photography', mode: 'packages',
    addOns: [['Extra hour', 300, true], ['Second shooter', 450], ['Rush gallery in 7 days', 250]],
    pkgs: [['Elopement', 650, 120, ['2 hours', '150 edited photos', 'Online gallery']], ['Classic', 1900, 360, ['6 hours', 'Second shooter', '500 edited photos']], ['Full day', 3200, 600, ['10 hours', 'Second shooter', 'Engagement session', 'Album']]],
    attrs: () => ({ style: R.pick(enumOf('wedding-photography', 'style')), drone: R.chance(0.4), spanish: R.chance(0.5) }),
    captions: ['First look by the water', 'Reception send-off', 'Golden hour portraits', 'Getting ready', 'Ceremony in the courtyard'] },
  { cat: 'event-photography', n: 2, kind: 'person', naming: 'person', headline: ['Events, launches and birthdays', 'Party and brand event photographer'],
    about: 'Birthdays, quinceañeras, brand launches and corporate nights. Same-week delivery.', title: 'Event photography', mode: 'both', from: 250,
    pkgs: [['2-hour event', 300, 120, ['2 hours', '100 edited photos']], ['Half night', 550, 240, ['4 hours', '250 edited photos', 'Teaser in 24 h']]],
    attrs: () => ({ style: R.pick(enumOf('event-photography', 'style')), spanish: R.chance(0.5) }),
    captions: ['Brand launch', 'Quinceañera entrance', '40th birthday', 'Rooftop mixer'] },
  { cat: 'portrait-photography', n: 2, kind: 'person', naming: 'person', headline: ['Headshots and portraits', 'Portraits for artists and brands'],
    about: 'Headshots for actors, artists and professionals. Studio or on location.', title: 'Portrait session', mode: 'packages',
    pkgs: [['Headshot', 175, 45, ['45 minutes', '5 retouched photos']], ['Artist session', 400, 120, ['2 hours', '2 looks', '15 retouched photos']]],
    attrs: () => ({ style: R.pick(enumOf('portrait-photography', 'style')) }),
    captions: ['Album cover session', 'Actor headshot', 'Street portrait, Ybor', 'Studio look'] },
  { cat: 'nightlife-photography', n: 2, kind: 'person', naming: 'person', headline: ['Nightlife photographer', 'Club and concert photography'],
    about: 'I shoot club nights and concerts, with photos ready for your story before the night ends.', title: 'Club night coverage', mode: 'packages',
    pkgs: [['Night coverage', 250, 240, ['4 hours', '80 edited photos', 'Same-night selects']], ['Night + recap reel', 450, 240, ['4 hours', '80 photos', '30-second reel']]],
    attrs: () => ({ style: 'Moody' }), captions: ['Saturday at {venue}', 'Headliner set', 'Crowd shot', 'Bottle parade'] },
  { cat: 'product-photography', n: 1, kind: 'person', naming: 'person', headline: ['Food and product photography'],
    about: 'Menus, products and socials for restaurants and small brands.', title: 'Product and food shoot', mode: 'both', from: 300,
    pkgs: [['10 photos', 300, 120, ['10 edited photos', 'White background or styled']], ['Menu shoot', 750, 300, ['30 edited photos', 'Styling']]],
    captions: ['Menu shoot, Armature Works', 'Product flat lay', 'Cocktail menu'] },
  { cat: 'wedding-video', n: 2, kind: 'person', naming: 'person', headline: ['Wedding films', 'Cinematic wedding videography'], media: 'video',
    about: 'Wedding films that feel like the day did.', title: 'Wedding film', mode: 'packages',
    pkgs: [['Highlight film', 1500, 360, ['6 hours', '4-minute highlight film']], ['Feature film', 2800, 600, ['10 hours', 'Highlight + 20-minute feature', 'Drone']]],
    attrs: () => ({ drone: R.chance(0.6), spanish: R.chance(0.5) }), captions: ['Highlight film', 'Vows', 'Drone over the bay'] },
  { cat: 'music-video', n: 2, kind: 'person', naming: 'person', headline: ['Music videos', 'Director and editor for artists'], media: 'video',
    about: 'Music videos from concept to color grade. I work with artists across Tampa Bay.', title: 'Music video', mode: 'quote', from: 800,
    captions: ['Music video, shot in Ybor', 'Performance video', 'Behind the scenes'] },
  { cat: 'social-video', n: 2, kind: 'person', naming: 'person', headline: ['Reels and social content', 'Content creator for venues and brands'], media: 'video',
    about: 'Reels, TikToks and stories for venues, DJs and brands. Shot, cut and captioned.', title: 'Social content', mode: 'packages',
    pkgs: [['3 reels', 450, 180, ['One shoot', '3 edited reels']], ['Monthly', 1400, null, ['2 shoots a month', '10 reels', 'Captions']]],
    captions: ['Reel for {venue}', 'DJ promo', 'Menu reel'] },
  { cat: 'beats', n: 1, kind: 'person', naming: 'stage', headline: ['Producer, beats and custom tracks'], media: 'audio',
    about: 'Custom beats and leases. Hip hop, Latin, R&B.', title: 'Beats', mode: 'packages',
    pkgs: [['Lease', 50, null, ['MP3 + WAV', 'Non-exclusive']], ['Exclusive', 500, null, ['Stems', 'Exclusive rights']], ['Custom beat', 900, null, ['Made with you', 'Stems', 'Exclusive']]],
    attrs: () => ({ genre: R.pick(['Hip hop', 'Latin', 'R&B']) }), captions: ['Beat tape', 'Placement', 'Session'] },
  { cat: 'mixing-mastering', n: 1, kind: 'person', naming: 'person', headline: ['Mixing and mastering engineer'], media: 'audio',
    about: 'Mixes that hold up in the club and on phone speakers.', title: 'Mix and master', mode: 'packages',
    pkgs: [['Master', 60, null, ['One song mastered']], ['Mix + master', 200, null, ['One song', '2 revisions']], ['EP', 900, null, ['Up to 5 songs', 'Mix + master']]],
    captions: ['Before / after', 'Single mix', 'EP master'] },
  { cat: 'recording-studio', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Sound Lab', 'Studios'], headline: ['Recording studio in Tampa'],
    about: 'Booth, engineer and lounge. Hourly or in blocks.', title: 'Studio time', mode: 'packages',
    pkgs: [['2 hours', 120, 120, ['Engineer included']], ['Half day', 280, 300, ['Engineer', 'Rough mix']]],
    captions: ['Live room', 'Control room', 'Session'] },
  { cat: 'flyers', n: 2, kind: 'person', naming: 'person', headline: ['Flyers for club nights and events', 'Event flyers and social graphics'],
    about: 'Flyers, story graphics and line-up posters. 48-hour turnaround.', title: 'Event flyer', mode: 'packages',
    pkgs: [['Flyer', 60, null, ['1 flyer', 'Story version']], ['Event kit', 180, null, ['Flyer', 'Story', 'Countdown set', 'Line-up poster']]],
    captions: ['Saturday line-up', 'Brunch party flyer', 'Concert poster'] },
  { cat: 'branding', n: 1, kind: 'person', naming: 'person', headline: ['Logos and branding'],
    about: 'Logos and brand kits for artists, venues and small businesses.', title: 'Brand kit', mode: 'quote', from: 600, captions: ['Logo', 'Brand kit', 'Menu design'] },
  { cat: 'bridal-makeup', n: 2, kind: 'person', naming: 'person', headline: ['Bridal makeup and hair', 'Makeup artist, weddings and shoots'],
    about: 'Bridal and event makeup. I come to you.', title: 'Bridal makeup', mode: 'packages',
    pkgs: [['Bride', 250, 90, ['Makeup', 'Lashes']], ['Bridal party', 900, 300, ['Bride + 4', 'Touch-up kit']]],
    attrs: () => ({ spanish: R.chance(0.6) }), captions: ['Bridal look', 'Soft glam', 'Party of five'] },

  { cat: 'club-dj', n: 4, kind: 'person', naming: 'stage', headline: ['Club DJ, open format', 'Latin and reggaetón DJ', 'House and Afro house', 'Hip hop and R&B, Ybor regular'], media: 'audio',
    about: 'Club nights, brunch parties and private events. I read the room.', title: 'Club set', mode: 'both', from: 300,
    addOns: [['Extra hour', 120, true], ['Lights', 150]],
    pkgs: [['2-hour set', 300, 120, ['2 hours']], ['Full night', 650, 300, ['5 hours', 'Own controller']], ['Night + gear', 900, 300, ['5 hours', 'Full sound system', 'Lights']]],
    attrs: () => ({ genre: R.pick(enumOf('club-dj', 'genre')), own_gear: R.chance(0.5), spanish: R.chance(0.5) }),
    captions: ['Live at {venue}', 'Brunch set', 'Mix: Friday warm-up'] },
  { cat: 'wedding-dj', n: 2, kind: 'person', naming: 'stage', headline: ['Wedding DJ and MC', 'Bilingual wedding DJ'], media: 'audio',
    about: 'Wedding DJ and MC. Ceremony audio, cocktail hour and a full dance floor.', title: 'Wedding DJ', mode: 'packages',
    pkgs: [['Reception', 900, 300, ['5 hours', 'Sound system', 'MC']], ['Ceremony + reception', 1300, 420, ['7 hours', 'Ceremony mics', 'Uplighting']]],
    attrs: () => ({ genre: 'Open format', own_gear: true, spanish: R.chance(0.6) }), captions: ['Grand entrance', 'First dance', 'Dance floor'] },
  { cat: 'private-event-dj', n: 1, kind: 'person', naming: 'stage', headline: ['DJ for private parties'], media: 'audio',
    about: 'Birthdays, pool parties and corporate events.', title: 'Private event DJ', mode: 'packages',
    pkgs: [['By the hour', 140, null, ['Sound system'], 3], ['5 hours', 700, 300, ['Sound system', 'Lights']]],
    attrs: () => ({ genre: 'Open format', own_gear: true }), captions: ['Pool party', 'Office party', '30th birthday'] },
  { cat: 'club-promoter', n: 2, kind: 'person', naming: 'person', headline: ['Club promoter, Ybor and Downtown', 'Nightlife promoter and host'],
    about: 'I fill rooms. Guest lists, tables and street teams.', title: 'Night promotion', mode: 'quote', from: 400,
    captions: ['Sold-out Saturday at {venue}', 'Table night', 'Street team'] },
  { cat: 'event-promoter', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Presents', 'Events'], headline: ['Concerts and events'],
    about: 'We produce and promote concerts and day parties around Tampa Bay.', title: 'Event production', mode: 'quote', from: 1500,
    captions: ['Day party at Sparkman Wharf', 'Concert night', 'Festival stage'] },
  { cat: 'hosts', n: 2, kind: 'person', naming: 'person', headline: ['Host and MC, English and Spanish', 'Event host and hype MC'],
    about: 'I host galas, parties and club nights. Bilingual.', title: 'Host / MC', mode: 'packages',
    pkgs: [['Event', 350, 180, ['3 hours']], ['Full night', 600, 300, ['5 hours', 'Script prep']]],
    attrs: () => ({ spanish: true }), captions: ['Hosting at {venue}', 'Gala', 'Birthday hype'] },
  { cat: 'management', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Management', 'Artists'], headline: ['Artist management and booking'],
    about: 'We manage DJs and live acts and book them across Florida.', title: 'Artist management', mode: 'quote', from: 0, captions: ['Roster', 'Tour poster'] },
  { cat: 'bands', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Band', 'Collective'], headline: ['Live band for weddings and events'], media: 'video',
    about: 'Six-piece band: salsa, merengue, Top 40.', title: 'Live band', mode: 'packages',
    pkgs: [['2 sets', 1800, 120, ['2 × 45 min', '6 musicians']], ['Full night', 3200, 240, ['4 sets', 'Sound']]],
    attrs: () => ({ genre: 'Latin' }), captions: ['Wedding set', 'Live at Armature Works', 'Rehearsal'] },
  { cat: 'solo-artists', n: 1, kind: 'person', naming: 'person', headline: ['Singer and guitarist'], media: 'audio',
    about: 'Acoustic sets for brunches, ceremonies and bars.', title: 'Acoustic set', mode: 'packages',
    pkgs: [['Ceremony', 400, 60, ['Ceremony + cocktail hour']], ['3 hours', 650, 180, ['Own sound']]],
    attrs: () => ({ genre: 'R&B' }), captions: ['Brunch set', 'Ceremony song', 'Cover'] },
  { cat: 'event-spaces', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Loft', 'House'], headline: ['Event space for 120'],
    about: 'A fictional loft for parties, shoots and pop-ups.', title: 'Venue hire', mode: 'packages',
    pkgs: [['4 hours', 900, 240, ['Up to 120 guests']], ['Shoot day', 600, 480, ['Photo or video shoot', '8 hours']]],
    captions: ['Loft, set for a dinner', 'Pop-up', 'Shoot setup'] },

  { cat: 'food-trucks', n: 2, kind: 'business', naming: 'biz', bizSuffix: ['Kitchen', 'Eats'], headline: ['Food truck for events', 'Cuban sandwiches on wheels'],
    about: 'We bring the truck to your party.', title: 'Food truck', mode: 'packages',
    pkgs: [['50 guests', 900, 180, ['3 hours', 'Choice of 3 items']], ['100 guests', 1600, 180, ['3 hours', 'Full menu']]],
    attrs: () => ({ cuisine: R.pick(['Latin', 'Caribbean', 'BBQ']) }), captions: ['Wedding late-night', 'Cubano', 'Truck at a block party'] },
  { cat: 'private-chef', n: 1, kind: 'person', naming: 'person', headline: ['Private chef, dinners for 2 to 20'],
    about: 'Plated dinners at your place.', title: 'Private dinner', mode: 'both', from: 400,
    pkgs: [['Dinner for 6', 600, 240, ['4 courses']], ['Dinner for 12', 1100, 240, ['4 courses', 'Server']]],
    attrs: () => ({ cuisine: R.pick(['Mediterranean', 'Latin', 'Southern']) }), captions: ['Tasting menu', 'Dinner party', 'Dessert'] },
  { cat: 'bartending', n: 2, kind: 'person', naming: 'person', headline: ['Event bartender', 'Mobile bar and cocktails'],
    about: 'Licensed bartending for private events. You bring the alcohol, I bring the bar.', title: 'Bartending', mode: 'packages',
    addOns: [['Signature cocktail menu', 75], ['Extra bartender, per hour', 35, true]],
    pkgs: [['By the hour', 45, null, ['1 bartender'], 3], ['Mobile bar', 700, 300, ['Bar setup', '2 bartenders', 'Signature cocktail']]],
    captions: ['Signature cocktail', 'Mobile bar setup', 'Wedding bar'] },
  { cat: 'audio-rental', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Audio'], headline: ['Sound system rental'],
    about: 'Speakers, subs, mixers and mics. Delivery in Tampa Bay.', title: 'Audio rental', mode: 'quote', from: 75,
    captions: ['Speaker stack', 'DJ booth setup'], rentals: [['Pair of 12" powered speakers', 90, 200], ['18" subwoofer', 70, 150], ['DJ controller', 60, 200], ['Wireless mic kit', 35, 100]] },
  { cat: 'lighting-rental', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Lighting'], headline: ['Lighting for events and shoots'],
    about: 'Uplighting, moving heads and shoot lights.', title: 'Lighting rental', mode: 'quote', from: 60,
    captions: ['Uplit reception', 'Moving heads'], rentals: [['Uplighting set (8)', 120, 200], ['Moving head pair', 110, 300], ['LED panel kit', 65, 150]] },
  { cat: 'camera-rental', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Camera House', 'Rentals'], headline: ['Camera and lens rental'],
    about: 'Cameras, lenses, gimbals and drones by the day.', title: 'Camera rental', mode: 'quote', from: 45,
    captions: ['Kit wall', 'Gimbal'], rentals: [['Cinema camera body', 150, 1000], ['Prime lens set', 85, 500], ['Gimbal', 40, 200], ['Drone', 95, 800]] },
  { cat: 'decor', n: 1, kind: 'person', naming: 'person', headline: ['Event decor and balloon walls'],
    about: 'Backdrops, balloon walls and table styling.', title: 'Decor', mode: 'both', from: 350,
    pkgs: [['Backdrop', 350, null, ['Balloon or floral wall']], ['Full room', 1200, null, ['Backdrop', 'Tables', 'Entrance']]], captions: ['Balloon wall', 'Dinner tables'] },
  { cat: 'photo-booths', n: 1, kind: 'business', naming: 'biz', bizSuffix: ['Booth Co.'], headline: ['360 and photo booth rental'],
    about: '360 video booths and classic photo booths with an attendant.', title: 'Photo booth', mode: 'packages',
    pkgs: [['Classic booth', 450, 180, ['3 hours', 'Prints']], ['360 booth', 650, 180, ['3 hours', 'Instant video']]], captions: ['360 booth', 'Prints'] },
];

// Profiles outside Tampa: test the radius and talent Passport.
interface Away { cat: string; areaId: string; passportTampa: boolean }
const away: Away[] = [
  { cat: 'club-dj', areaId: 'a-wynw', passportTampa: true },   // Miami DJ who shows up in Tampa
  { cat: 'club-dj', areaId: 'a-wynw', passportTampa: false },  // Miami DJ, Miami only
  { cat: 'wedding-photography', areaId: 'a-wynw', passportTampa: true },
  { cat: 'music-video', areaId: 'a-orldt', passportTampa: false },
  { cat: 'private-event-dj', areaId: 'a-orldt', passportTampa: false },
  { cat: 'portrait-photography', areaId: 'a-brk', passportTampa: true }, // the New York photographer
];

// Talent outside Tampa Bay shouldn't call themselves Ybor regulars.
const localHeadline = (h: string, cityId: string) => {
  if (['c-tpa', 'c-stp', 'c-clw'].includes(cityId)) return h;
  const city = cities.find((c) => c.id === cityId)!.name;
  return h.replace(/Ybor regular/, `${city} regular`).replace(/Tampa Bay|Gulf Coast/, city).replace(/, Ybor\b/, `, ${city}`);
};
const tampaAreas = areas.filter((a) => ['c-tpa', 'c-stp', 'c-clw'].includes(a.cityId));
const areaById = new Map(areas.map((a) => [a.id, a]));
const jitter = (p: { lat: number; lng: number }) => ({ lat: p.lat + (R.next() - 0.5) * 0.02, lng: p.lng + (R.next() - 0.5) * 0.02 });
const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const usedNames = new Set<string>();
function makeName(a: Arch): string {
  for (;;) {
    let n: string;
    if (a.naming === 'person') n = `${R.pick(FIRST)} ${R.pick(LAST)}`;
    else if (a.naming === 'stage') n = `${a.cat.includes('dj') ? 'DJ ' : ''}${R.pick(STAGE)}`;
    else n = `${R.pick(BIZ_A)} ${R.pick(a.bizSuffix ?? ['Co.'])}`;
    if (!usedNames.has(n)) { usedNames.add(n); return n; }
  }
}

// Fictional reviews for fictional people. Split by how it went so a 3-star review does not read like a 5.
const REVIEW_BODIES: Record<string, { great: string[]; good: string[]; mixed: string[] }> = {
  creative: {
    great: ['Delivered early and the photos were better than we pictured.', 'Knew exactly where to stand without us saying a word.', 'Second time booking. Same quality, same calm.', 'Turned around the edit in four days. My family cried.',
      'Made a nervous group look relaxed. Not easy.', 'Sent a shot list the week before so nothing got missed.', 'Worked around a rain delay and still got every moment.', 'The colors are exactly what we asked for.'],
    good: ['Great work overall. Delivery took a few days longer than quoted.', 'Easy to work with. Wish we had booked the longer package.', 'Solid results and clear communication.', 'Good eye. A couple of shots were soft but most were great.'],
    mixed: ['Talented, but we had to chase them for the final files.', 'Results were fine. Arrived 30 minutes late and it showed.'],
  },
  nightlife: {
    great: ['Packed floor all night.', 'Read the room perfectly, people stayed until close.', 'Showed up early, set up fast, no drama.', 'Our best Saturday this year.', 'Took requests without killing the energy.',
      'Kept the Spanish and English crowd both happy.', 'Brought their own gear and it sounded huge.', 'Hit every cue we planned for the night.'],
    good: ['Good set. Volume was a bit high early on.', 'Professional and on time. Booking again.', 'Crowd loved it. Load-in took longer than planned.', 'Strong second half once the room filled up.'],
    mixed: ['Played well but ignored the do-not-play list once.', 'Fine set. Communication before the night was slow.'],
  },
  vendor: {
    great: ['Guests are still talking about it.', 'Everything arrived on time and worked.', 'Set up and broke down without us lifting a finger.', 'Fed 120 people with no line by 8.',
      'Fair price and great service.', 'The setup looked better than the photos online.', 'Handled a last-minute headcount change without fuss.'],
    good: ['Would book again for the next event.', 'Good service. Ran out of one item near the end.', 'Arrived a little late but caught up fast.', 'Nice setup, solid value.'],
    mixed: ['Product was good, but setup ran into our start time.', 'OK overall. Hard to reach the day before.'],
  },
};
// Recommendations, by the kind of work the recommended person does. Written by fictional colleagues.
const REC_BODIES: Record<string, string[]> = {
  creative: [
    'Shot our launch at {venue}. Had selects to us before the party ended.', 'Calm with nervous clients, which matters more than people think.',
    'We have split a few weddings. I trust their eye completely.', 'Turned a rushed brief into the best work we got all year.',
    'Easy to work next to on a busy set. Never in the way, never misses the moment.', 'Sends a clear plan before the day and sticks to it.',
    'Edits fast and takes notes well. Two rounds, done.', 'Did our album cover. People still ask who made it.',
    'Knows every good corner of Ybor for a portrait.', 'Booked them for a family thing on short notice. They showed up early.',
  ],
  nightlife: [
    'Played after me at {venue} and kept the room right where I left it.', 'Reads a crowd better than anyone I book.',
    'Promoted our Saturday for three months. Never once oversold the room.', 'Shows up early, sound-checks, and is gone with the gear by 2:15.',
    'Hosted our gala in English and Spanish without missing a beat.', 'Our go-to when the headliner cancels.',
    'Brought their own crowd to a Tuesday. That never happens.', 'Fair with the door split and pays the team on time.',
    'Handled a power cut at {venue} like it was part of the show.', 'Ten years in this scene and still the most prepared person in the booth.',
  ],
  vendor: [
    'Fed 150 at {venue} and the line never got long.', 'Delivered and set up the speakers before we even called.',
    'Their bar was the busiest corner of the party, in a good way.', 'Gear came clean, labeled and working. Rare.',
    'Worked our block party two years running. Neighbors ask for them by name.', 'Flexible when our guest count jumped the week before.',
    'Quoted once, no surprise charges after.', 'The balloon arch held up through a windy afternoon on the water.',
    'Great with the venue staff at {venue}, which made our night easier.', 'Small team, big setup, zero drama.',
  ],
};

// A profile's details must agree with its headline: a "Latin and reggaetón DJ" has genre Latin.
function matchHeadline(headline: string, attrs: Record<string, string | number | boolean>) {
  const h = headline.toLowerCase();
  const genre = /latin|reggaet/.test(h) ? 'Latin' : /house/.test(h) ? 'House' : /hip hop/.test(h) ? 'Hip hop' : /open format/.test(h) ? 'Open format' : null;
  if (genre && 'genre' in attrs) attrs.genre = genre;
  if (/bilingual|spanish/.test(h)) attrs.spanish = true;
  return attrs;
}

// No profile shows the same review text twice.
function reviewBody(s: Store, profileId: string, pool: { great: string[]; good: string[]; mixed: string[] }, stars: number) {
  const list = stars === 5 ? pool.great : stars === 4 ? pool.good : pool.mixed;
  const used = new Set(s.reviews.where('profile_id', profileId).map((r) => r.body));
  const fresh = list.filter((b) => !used.has(b));
  return R.pick(fresh.length ? fresh : list);
}

export function buildSeed(): Store {
  R = rng(20261122); // same data on every build
  usedNames.clear();
  const s: Store = buildBase();

  const addAccount = (displayName: string, homePoint: { lat: number; lng: number } | null, homeCityId: string, plans: ('passport' | 'business')[] = []): Account => {
    const a: Account = { id: `acc-${s.accounts.size + 1}`, displayName, homePoint, homeCityId, isAdmin: false, plans: new Set(plans), seed: true };
    s.accounts.set(a.id, a);
    return a;
  };

  const makeProfile = (a: Arch, areaId: string, passportCityIds: string[]): ProfileRec => {
    const area = areaById.get(areaId)!;
    const name = makeName(a);
    const point = jitter(area.center);
    const owner = addAccount(a.kind === 'business' ? `${R.pick(FIRST)} (${name})` : name, point, area.cityId, passportCityIds.length ? ['passport'] : []);
    const travel: TravelPolicy = {
      freeRadiusMi: R.pick([15, 20, 25]), feePerMiCents: R.pick([100, 150, 200]), flatFeeCents: R.pick([0, 2500, 5000]),
      willTravelCityIds: passportCityIds, travelMode: R.chance(0.6) ? 'client_covers' : 'self_covered', selfCoveredUpliftPct: R.pick([15, 20, 25]),
    };
    const p: ProfileRec = {
      id: `p-${s.profiles.size + 1}`, handle: slug(name), ownerAccountId: owner.id, kind: a.kind, name,
      headline: localHeadline(R.pick(a.headline), area.cityId), about: a.about, cityId: area.cityId, areaId, point,
      status: 'seed', verified: R.chance(0.5), travel, seed: true, avatarUrl: PHOTOS[slug(name)]?.avatar ?? null, languages: ['en'],
    };
    s.profiles.set(p.id, p);

    const cat = categoryBySlug.get(a.cat)!;
    const svcId = `svc-${p.id}`;
    const packages = (a.pkgs ?? []).map(([n, d, m, inc, minHours], i) => ({
      id: `pkg-${p.id}-${i}`, serviceId: svcId, tier: (['basic', 'standard', 'premium'] as const)[i]!, name: n,
      priceCents: Math.round(d * (0.85 + R.next() * 0.3)) * 100, durationMin: m, includes: inc,
      ...(minHours ? { hourly: { minHours } } : {}),
    }));
    s.services.push({
      id: svcId, profileId: p.id, categoryId: cat.id, title: a.title, description: a.about, pricingMode: a.mode,
      fromCents: packages.length ? Math.min(...packages.map(packageFrom)) : (a.from ?? 0) * 100,
      attributes: matchHeadline(p.headline, a.attrs ? a.attrs() : {}), packages,
      ...(a.addOns ? { addOns: a.addOns.map(([name, d, multi], i) => ({ id: `add-${svcId}-${i}`, name, priceCents: d * 100, ...(multi ? { multi: true } : {}) })) } : {}),
    });

    // Each caption once per profile. The random draws stay exactly as before, so the rest of the seed
    // (reviews, bookings, names) doesn't shift: a repeat moves to the next unused caption, and extras are dropped.
    const nPort = R.int(3, 6);
    const used = new Set<number>();
    for (let i = 0, n = 0; i < nPort; i++) {
      const v = R.pick(venues.filter((x) => x.cityId === 'c-tpa'));
      let c = Math.floor(R.next() * a.captions.length);
      for (let k = 0; k < a.captions.length && used.has(c); k++) c = (c + 1) % a.captions.length;
      const venueId = R.chance(0.5) ? v.id : null;
      const takenOn = `2026-${String(R.int(1, 10)).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`;
      const commentCount = R.int(0, 9);
      if (used.has(c)) continue;
      used.add(c);
      s.portfolio.push({
        id: `pf-${p.id}-${n}`, profileId: p.id, serviceId: svcId, mediaKind: a.media ?? 'photo', mediaUrl: PHOTOS[p.handle]?.portfolio?.[n] ?? null,
        caption: a.captions[c]!.replace('{venue}', v.name), venueId, takenOn, commentCount,
      });
      n++;
    }

    for (const [n, day, dep] of a.rentals ?? []) {
      s.rentals.push({ id: `rent-${p.id}-${s.rentals.length}`, profileId: p.id, categoryId: cat.id, name: n, description: '', dayPriceCents: day * 100, depositCents: dep * 100, quantity: R.int(1, 4) });
    }
    return p;
  };

  for (const a of archs) for (let i = 0; i < a.n; i++) makeProfile(a, R.pick(tampaAreas).id, []);
  for (const w of away) makeProfile(archs.find((a) => a.cat === w.cat)!, w.areaId, w.passportTampa ? ['c-tpa'] : []);

  // People who mostly hire (and the demo personas).
  const hirers = Array.from({ length: 10 }, () => addAccount(`${R.pick(FIRST)} ${R.pick(LAST)[0]}.`, jitter(R.pick(tampaAreas).center), 'c-tpa'));
  const allAccounts = [...s.accounts.values()];

  // Completed seed bookings with reviews: talent hiring talent, plus hirers.
  const groupOf = (catId: string) => categories.find((c) => c.id === catId)!.group;
  for (const p of s.profiles.values()) {
    const svc = s.services.find((x) => x.profileId === p.id)!;
    const n = R.int(0, 6);
    for (let i = 0; i < n; i++) {
      const requester = R.chance(0.5) ? R.pick(hirers) : R.pick(allAccounts.filter((x) => x.id !== p.ownerAccountId));
      const pkg = svc.packages.length ? R.pick(svc.packages) : undefined;
      const quoteCents = pkg ? undefined : Math.max(svc.fromCents, 20000) + R.int(0, 8) * 5000;
      const hours = pkg?.hourly?.minHours ?? null;
      const price = priceBooking({ pkg, quoteCents, quantity: hours ?? 1 });
      const id = `bk-${p.id}-${i}`;
      const threadId = `th-${id}`;
      const date = `2026-${String(R.int(3, 10)).padStart(2, '0')}-${String(R.int(1, 28)).padStart(2, '0')}`;
      const venue = R.chance(0.6) ? R.pick(venues).id : null;
      const b: BookingRec = {
        id, status: 'completed', requesterAccountId: requester.id, providerProfileId: p.id, serviceId: svc.id,
        packageId: pkg?.id ?? null, requestKind: pkg ? 'package' : 'quote', quantity: hours ?? 1, eventDate: date, startTime: '20:00', hours,
        venueId: venue, address: null, notes: null, price, threadId, createdAt: `${date}T12:00:00Z`, seed: true, trip: null,
      };
      s.bookings.set(id, b);
      const t: Thread = { id: threadId, profileId: p.id, participantIds: [requester.id, p.ownerAccountId], bookingId: id };
      s.threads.set(t.id, t);
      const stars = (R.chance(0.75) ? 5 : R.chance(0.8) ? 4 : 3) as Review['stars'];
      addReview(s, { id: `rv-${id}`, bookingId: id, profileId: p.id, authorName: requester.displayName, stars, body: reviewBody(s, p.id, REVIEW_BODIES[groupOf(svc.categoryId)]!, stars), createdAt: `${date}T23:00:00Z`, serviceTitle: svc.title });
    }
    const nRec = R.int(0, 3);
    const recAuthors = new Set<string>();
    for (let i = 0; i < nRec; i++) {
      const other = R.pick([...s.profiles.values()].filter((x) => x.id !== p.id));
      if (recAuthors.has(other.id)) continue;
      recAuthors.add(other.id);
      const v = R.pick(venues);
      const rec: Recommendation = { id: `rec-${p.id}-${i}`, profileId: p.id, authorName: other.name, authorHandle: other.handle, body: R.pick(REC_BODIES[groupOf(s.services.find((x) => x.profileId === p.id)!.categoryId)]!).replace('{venue}', v.name), venueId: v.id, createdAt: `2026-${String(R.int(6, 11)).padStart(2, '0')}-10T18:00:00Z` };
      s.recommendations.push(rec);
    }
  }

  // Deals.
  const dealOn = (cat: string, d: Omit<Deal, 'id' | 'profileId' | 'serviceId'>) => {
    const svc = s.services.find((x) => x.categoryId === `cat-${cat}` && !s.deals.some((dd) => dd.serviceId === x.id));
    if (!svc) return;
    s.deals.push({ ...d, id: `deal-${s.deals.length + 1}`, profileId: svc.profileId, serviceId: svc.id });
  };
  dealOn('social-video', { kind: 'bundle', title: '3 reels for the price of 2', terms: { buy: 3, pay: 2 }, startsOn: '2026-11-01', endsOn: null });
  dealOn('flyers', { kind: 'bundle', title: '3 flyers for the price of 2', terms: { buy: 3, pay: 2 }, startsOn: '2026-11-01', endsOn: null });
  dealOn('club-dj', { kind: 'percent_off', title: '15% off weeknight sets', terms: { pct: 15 }, startsOn: '2026-11-01', endsOn: null });
  dealOn('wedding-photography', { kind: 'member_only', title: 'Members save 10%', terms: { pct: 10 }, startsOn: '2026-10-01', endsOn: null });
  dealOn('bartending', { kind: 'percent_off', title: '10% off weeknight parties', terms: { pct: 10 }, startsOn: '2026-12-01', endsOn: null });
  dealOn('mixing-mastering', { kind: 'bundle', title: 'Master 3, pay for 2', terms: { buy: 3, pay: 2 }, startsOn: '2026-11-01', endsOn: null });
  dealOn('photo-booths', { kind: 'member_only', title: 'Members save 15%', terms: { pct: 15 }, startsOn: '2026-11-01', endsOn: null });
  dealOn('audio-rental', { kind: 'percent_off', title: '20% off weekday rentals', terms: { pct: 20 }, startsOn: '2026-11-01', endsOn: null });

  // Featured spots: the first profile in a few top categories (fictional, labelled "Featured").
  const feature = (cat: string, position: number) => {
    const svc = s.services.find((x) => x.categoryId === `cat-${cat}` && !s.featured.some((f) => f.profileId === x.profileId));
    if (svc) s.featured.push({ profileId: svc.profileId, categoryId: `cat-${cat}`, cityId: 'c-tpa', position } satisfies FeaturedSlot);
  };
  for (const c of ['club-dj', 'wedding-photography', 'social-video', 'food-trucks', 'hosts']) feature(c, 1);

  // Community feed: gig calls, posts and questions.
  const prof = [...s.profiles.values()];
  const authorIn = (cat: string) => prof.find((p) => s.services.some((x) => x.profileId === p.id && x.categoryId === `cat-${cat}`)) ?? prof[0]!;
  const posts: [string, Post['kind'], string, string, string | null, number | null, string][] = [
    ['club-dj', 'gig_call', 'Need a Latin DJ this Saturday, 10 pm–2 am', 'Our usual DJ is sick. Ybor, own controller, we have the booth.', '2026-11-28', 450, 'club-promoter'],
    ['nightlife-photography', 'gig_call', 'Photographer for a sold-out night at The Ritz Ybor', '4 hours, selects the same night for our story.', '2026-12-05', 300, 'event-promoter'],
    ['wedding-photography', 'gig_call', 'Second shooter wanted, December wedding', 'South Tampa, 6 hours. Must have your own gear.', '2026-12-13', 400, 'wedding-photography'],
    ['social-video', 'gig_call', 'Reels for a new brunch party', 'Monthly, starting in January. 4 reels a month.', '2027-01-04', 900, 'club-promoter'],
    ['hosts', 'gig_call', 'Bilingual host for a quinceañera', 'Brandon, 4 hours, English and Spanish.', '2026-12-20', 400, 'event-photography'],
    ['bartending', 'gig_call', 'Two bartenders for a rooftop party', 'Downtown, 80 guests, 5 hours.', '2026-12-31', 600, 'event-spaces'],
    ['audio-rental', 'question', 'Who rents subs for a backyard party in Seminole Heights?', 'Two subs, Saturday afternoon, need delivery.', null, null, 'private-event-dj'],
    ['photography', 'question', 'What do you all charge for a 2-hour birthday?', 'New in town, trying to price fair for Tampa.', null, null, 'portrait-photography'],
    ['djs', 'post', 'Open decks night at Crowbar, first Tuesday', 'Bring a USB, 30-minute slots, everyone welcome.', '2026-12-01', null, 'club-dj'],
    ['music-video', 'gig_call', 'Director for a reggaetón music video', 'Two locations in Ybor, one day, budget below.', '2026-12-10', 1500, 'beats'],
    ['catering', 'gig_call', 'Food truck for 120 guests, wedding late-night', 'St. Pete, 11 pm. Latin or BBQ.', '2027-02-14', 1600, 'wedding-dj'],
    ['flyers', 'post', 'Turnaround times this month', 'Booked through the 10th; rush slots open after.', null, null, 'flyers'],
    ['management', 'question', 'Anyone managing DJs who play Orlando and Tampa?', 'Looking to split weekends between both.', null, null, 'club-dj'],
    ['bridal-makeup', 'gig_call', 'Makeup for a bridal party of 6', 'Hyde Park, morning of. Airbrush preferred.', '2027-03-07', 1000, 'wedding-video'],
  ];
  posts.forEach(([cat, kind, title, body, gigDate, budget, by], i) => {
    const author = authorIn(by);
    s.posts.push({ id: `post-${i + 1}`, categoryId: `cat-${cat}`, cityId: 'c-tpa', kind, authorName: author.name, authorHandle: author.handle, authorAccountId: author.ownerAccountId, title, body, gigDate, budgetCents: budget ? budget * 100 : null, replyCount: R.int(0, 12), applicationCount: kind === 'gig_call' ? R.int(0, 7) : 0, createdAt: `2026-11-${String(R.int(10, 21)).padStart(2, '0')}T15:00:00Z` });
  });

  // Demo personas (fictional), used by the demo login picker.
  const tpa = { lat: 27.9506, lng: -82.4572 };
  const demo = [
    addAccount('Demo: hiring in Tampa', tpa, 'c-tpa'),
    addAccount('Demo: Passport member', tpa, 'c-tpa', ['passport']),
    addAccount('Demo: venue manager (Business)', tpa, 'c-tpa', ['business']),
    addAccount('Demo: in Miami', { lat: 25.7617, lng: -80.1918 }, 'c-mia'),
  ];
  for (const d of demo) d.seed = true;

  // The Business persona's own gig calls, with real applications, and a saved shortlist, so the Business
  // screens have something in them. Fixed choices, no random draws (the rest of the seed stays put).
  const mgr = demo[2]!;
  const bay = new Set(['c-tpa', 'c-stp', 'c-clw']);
  const inCat = (cat: string) => prof.filter((p) => bay.has(p.cityId) && s.services.some((x) => x.profileId === p.id && x.categoryId === `cat-${cat}`));
  const mine: [string, string, string, string, number, string[]][] = [
    ['club-dj', 'Resident DJ, Friday nights at our Ybor lounge', 'Open format with a Latin hour, 10 pm–2 am, every Friday from January. Booth and sound are ours.', '2027-01-08', 500,
      ['Played Fridays in Ybor for two years, mostly open format with a strong Latin hour. Happy to do a trial night.', 'Can do every Friday in January. I bring my own controller and a backup.', 'I host and DJ, English and Spanish. Rate is per night, video of a recent set on my profile.']],
    ['bartending', 'Two bartenders for our New Year\'s Eve party', '150 guests, 9 pm–1 am, signature cocktail plus a full bar. We supply the liquor.', '2026-12-31', 700,
      ['Two of us, both licensed, with a portable bar if you need a second station.', 'I can build the signature cocktail with you the week before.']],
  ];
  mine.forEach(([cat, title, body, gigDate, budget, msgs], i) => {
    const post = { id: `post-m${i + 1}`, categoryId: `cat-${cat}`, cityId: 'c-tpa', kind: 'gig_call' as const, authorName: 'Ybor lounge (demo venue manager)', authorHandle: null,
      authorAccountId: mgr.id, title, body, gigDate, budgetCents: budget * 100, replyCount: 0, applicationCount: 0, createdAt: `2026-11-2${i}T16:00:00Z` };
    s.posts.push(post);
    inCat(cat).slice(0, msgs.length).forEach((p, k) => {
      s.applications.push({ id: `app-m${i + 1}-${k}`, postId: post.id, profileId: p.id, message: msgs[k]!, status: k === 0 ? 'shortlisted' : 'sent', at: `2026-11-22T1${k}:30:00Z` });
      post.applicationCount++;
    });
  });
  // Make the other posts' counts real: applications from fitting profiles, and replies people actually wrote.
  const PITCH = ['Available that date, profile has recent work like this.', 'I can do it within the budget. Happy to send a quick plan.', 'Done a few of these this year. Message me for details.'];
  const REPLIES: Record<string, string[]> = {
    question: ['Try the rental listings on here, a couple of them deliver to Seminole Heights.', 'Two hours is usually $250 to $400 in Tampa, depending on edits.', 'I split weekends between Orlando and Tampa, happy to talk.', 'Ask for a package with delivery and pickup included, saves a headache.'],
    post: ['See you there!', 'Is there a sign-up sheet or just show up?', 'Thanks for posting the dates.'],
    gig_call: ['Is the date flexible?', 'Sent you an application.', 'Is sound provided or should we bring our own?'],
  };
  const people = prof.filter((x) => bay.has(x.cityId));
  s.posts.forEach((post, i) => {
    if (post.authorAccountId === mgr.id) return;
    if (post.kind === 'gig_call') {
      const fit = people.filter((x) => x.ownerAccountId !== post.authorAccountId && s.services.some((v) => v.profileId === x.id && descendantsOf(post.categoryId).has(v.categoryId)));
      const n = Math.min(post.applicationCount, fit.length);
      fit.slice(0, n).forEach((x, k) => s.applications.push({ id: `app-${post.id}-${k}`, postId: post.id, profileId: x.id, message: PITCH[(i + k) % PITCH.length]!, status: 'sent', at: `2026-11-21T1${k}:00:00Z` }));
      post.applicationCount = n;
    }
    const lines = REPLIES[post.kind]!;
    const n = Math.min(post.replyCount, post.kind === 'question' ? 3 : 2);
    for (let k = 0; k < n; k++) {
      const who = people[(i * 7 + k * 3) % people.length]!;
      if (who.ownerAccountId === post.authorAccountId) continue;
      s.replies.push({ id: `rep-${post.id}-${k}`, postId: post.id, authorAccountId: who.ownerAccountId, body: lines[(i + k) % lines.length]!, at: `2026-11-22T0${k + 1}:00:00Z` });
    }
    post.replyCount = s.replies.filter((r) => r.postId === post.id).length;
  });

  // A few Tampa Bay talent with Passport who chose other cities (fixed choices, no random draws).
  for (const [handle, cityIds] of [['tasha-okafor', ['c-mia', 'c-orl']], ['jordan-tolliver', ['c-mia']], ['dj-mango', ['c-orl', 'c-mia']], ['reggie-mercer', ['c-nyc', 'c-mia']], ['hector-hale', ['c-orl']]] as const) {
    const prof = [...s.profiles.values()].find((x) => x.handle === handle);
    if (!prof) continue;
    prof.travel = { ...prof.travel, willTravelCityIds: [...cityIds] };
    s.accounts.get(prof.ownerAccountId)!.plans.add('passport');
  }

  // Comments behind every work piece's count, from other Tampa Bay talent (fixed picks, no random draws).
  const COMMENTS: Record<string, string[]> = {
    photo: ['The light in this one.', 'Who did the florals? Asking for a client.', 'This is the shot that made me book you.', 'Love how you caught the crowd here.', 'Saving this for a mood board, hope that is ok.', 'Colors on this are unreal.', 'Was this on the 35? So clean.', 'We need to work together on something like this.'],
    video: ['The pacing on this is perfect.', 'What did you shoot this on?', 'Sound and picture both hit, nice.', 'Shared this with our events team.', 'That opening shot!', 'Would love something like this for our launch.'],
    audio: ['On repeat since Friday.', 'That transition at the two minute mark.', 'Is this on Spotify yet?', 'Played this at a day party, crowd loved it.', 'Mixing on this is so clean.', 'Need this for the Saturday warmup.'],
  };
  s.portfolio.forEach((it, i) => {
    const owner = s.profiles.get(it.profileId)!.ownerAccountId;
    const lines = COMMENTS[it.mediaKind] ?? COMMENTS.photo!;
    const n = Math.min(it.commentCount, 4);
    for (let k = 0; k < n; k++) {
      const who = people[(i * 5 + k * 11) % people.length]!;
      if (who.ownerAccountId === owner) continue;
      s.comments.push({ id: `cmt-${it.id}-${k}`, itemId: it.id, authorAccountId: who.ownerAccountId, body: lines[(i * 3 + k) % lines.length]!, at: `2026-11-${String(10 + ((i + k) % 12)).padStart(2, '0')}T2${k}:00:00Z` });
    }
    it.commentCount = s.comments.filter((x) => x.itemId === it.id).length;
  });

  // Conversations behind the finished sample bookings: the request, a note, the answers, the wrap-up.
  const ASK = ['Hi! Is that date still open? Around 80 people, mostly friends and family.', 'Hey, saw your work from a friend. Can you do this one?', 'Hola! Looking for someone for this date, flexible on the start time.', 'Do you need anything from us on the day? Parking is behind the building.'];
  const ANSWER = ['Yes, I have it. I will send a short plan the week before.', 'Locked in. I arrive an hour early to set up.', 'Perfect, gracias! Send me the address when you can.', 'All good. Parking behind the building works.'];
  const THANKS = ['Thank you, it was a great night!', 'Thanks again, everyone loved it.', 'Gracias! Already sharing your page with friends.'];
  const dayOf = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  s.bookings.all().filter((b) => b.seed && b.status === 'completed').forEach((b, i) => {
    if (s.messages.some((m) => m.threadId === b.threadId)) return;
    const prov = s.profiles.get(b.providerProfileId)!;
    const pkg = s.services.find((x) => x.id === b.serviceId)?.packages.find((x) => x.id === b.packageId);
    const t0 = new Date(`${b.eventDate}T12:00:00Z`).getTime() - 21 * 864e5;
    const at = (h: number) => new Date(t0 + h * 36e5).toISOString();
    const msgs: [string | null, string, 'text' | 'system', number][] = [
      [null, pkg ? `Booking requested: ${pkg.name} on ${dayOf(b.eventDate)}` : `Quote requested for ${dayOf(b.eventDate)}`, 'system', 0],
      [b.requesterAccountId, ASK[i % ASK.length]!, 'text', 0.1],
      [null, 'Booking accepted', 'system', 3],
      [prov.ownerAccountId, ANSWER[i % ANSWER.length]!, 'text', 3.1],
      [null, 'Booking confirmed', 'system', 20],
      [null, 'Marked as done', 'system', 21 * 24 + 6],
      [b.requesterAccountId, THANKS[i % THANKS.length]!, 'text', 21 * 24 + 14],
    ];
    msgs.forEach(([who, body, kind, h], k) => s.messages.push({ id: `msg-${b.id}-${k}`, threadId: b.threadId, authorAccountId: who, body, kind, at: at(h) }));
  });

  // Notifications behind the sample activity: what each account would have been told. Newest three stay unread.
  const nameOf = (acc: string) => [...s.profiles.values()].find((x) => x.ownerAccountId === acc)?.name ?? s.accounts.get(acc)?.displayName ?? 'Someone';
  const day = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const notes: Store['notifications'] = [];
  for (const x of s.comments) {
    const it = s.portfolio.find((y) => y.id === x.itemId)!; const owner = s.profiles.get(it.profileId)!;
    notes.push({ id: `nt-${x.id}`, accountId: owner.ownerAccountId, kind: 'comment', text: `${nameOf(x.authorAccountId)} commented on "${it.caption}": ${x.body}`, link: `/p/${owner.handle}`, at: x.at, read: true });
  }
  for (const x of s.applications) {
    const post = s.posts.find((y) => y.id === x.postId)!; if (!post.authorAccountId) continue;
    notes.push({ id: `nt-${x.id}`, accountId: post.authorAccountId, kind: 'application', text: `${s.profiles.get(x.profileId)!.name} applied to "${post.title}"`, link: '/gigs', at: x.at, read: true });
  }
  for (const x of s.replies) {
    const post = s.posts.find((y) => y.id === x.postId)!; if (!post.authorAccountId) continue;
    notes.push({ id: `nt-${x.id}`, accountId: post.authorAccountId, kind: 'reply', text: `${nameOf(x.authorAccountId)} replied to "${post.title}"`, link: '/gigs', at: x.at, read: true });
  }
  for (const b of s.bookings.all()) {
    if (b.status !== 'requested') continue;
    const prov = s.profiles.get(b.providerProfileId)!;
    notes.push({ id: `nt-${b.id}`, accountId: prov.ownerAccountId, kind: 'booking', text: `${s.accounts.get(b.requesterAccountId)?.displayName ?? 'Someone'} asked to book you for ${day(b.eventDate)}`, link: `/bookings/${b.id}`, at: b.createdAt, read: true });
  }
  const byAcc = new Map<string, typeof notes>();
  for (const n of notes) { if (!byAcc.has(n.accountId)) byAcc.set(n.accountId, []); byAcc.get(n.accountId)!.push(n); }
  for (const list of byAcc.values()) list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3).forEach((n) => { n.read = false; });
  s.notifications.push(...notes);

  const djs = inCat('club-dj');
  s.shortlists.push({ id: 'sl-demo-1', accountId: mgr.id, name: 'Friday residency', items: djs.slice(0, 3).map((p, k) => ({
    profileId: p.id, note: ['Strong Latin hour, ask about January.', 'Saw them at a day party, crowd loved it.', ''][k] ?? '', addedAt: `2026-11-2${k}T12:00:00Z` })) });
  s.shortlists.push({ id: 'sl-demo-2', accountId: mgr.id, name: "New Year's Eve", items: inCat('bartending').slice(0, 2).map((p) => ({ profileId: p.id, note: '', addedAt: '2026-11-21T12:00:00Z' })) });
  // Busy days: every profile has a few Fridays and Saturdays already taken over the next months (fixed pattern).
  [...s.profiles.values()].forEach((p, i) => {
    for (let k = 0; k < 26; k++) {
      const d = new Date(Date.UTC(2026, 10, 27 + k * 7)); // Fridays from Nov 27, 2026
      const mark = (date: string) => s.busy.set(busyId(p.id, date), { profileId: p.id, date });
      if ((k + i) % 4 === 0) mark(d.toISOString().slice(0, 10));
      if ((k + i * 3) % 5 === 0) { d.setUTCDate(d.getUTCDate() + 1); mark(d.toISOString().slice(0, 10)); }
    }
  });
  // The team's own persona, for the results screen (added last so every other id stays the same).
  addAccount('Demo: team (admin)', tpa, 'c-tpa').isAdmin = true;
  // One open invite link per front end; more are made from the results screen.
  for (const fe of ['pro', 'artist', 'nightlife', 'local', 'linked'] as const) s.invites.push({ code: `${fe}-open`, frontend: fe, label: 'Open link', createdAt: '2026-11-23T12:00:00Z' });
  addLessons(s, inCat);
  // Their "Speaks Spanish" details become the profile's languages, as for a stored database.
  upgradeLanguages(s);
  return s;
}

// Lessons: some talent also teach their craft. Added after everything else, with fixed ids and no random draws, so
// the rest of the seed stays exactly as it was. Fictional people and prices, like the rest of the seed.
type LessonSeed = {
  cat: string; title: string; about: string; level: LessonInfo['level']; ages: LessonInfo['ages']; where: LessonInfo['where'];
  opts: [name: string, dollars: number, minutes: number, lesson: LessonOption, includes: string[]][];
  /** Group classes to put on the calendar, in days from today. */
  classes?: { inDays: number; time: string }[];
};
const LESSONS: LessonSeed[] = [
  { cat: 'wedding-photography', title: 'Photography lessons', about: 'Learn your camera off auto: light, composition and editing. Bring the camera you have.', level: 'Beginner', ages: 'Adults', where: ['studio', 'student'],
    opts: [['One lesson', 85, 60, { type: 'single', count: 1 }, ['1 hour, one to one', 'Your own camera']], ['Pack of 4', 300, 60, { type: 'pack', count: 4 }, ['4 one-hour lessons', 'Edit review between lessons']], ['Camera basics workshop', 45, 120, { type: 'group', count: 1, seats: 8 }, ['2 hours', 'Up to 8 people', 'Practice shoot outside']]],
    classes: [{ inDays: 6, time: '10:00' }, { inDays: 20, time: '10:00' }] },
  { cat: 'club-dj', title: 'DJ lessons', about: 'Beatmatching, transitions and reading a room, on club gear. Beginners welcome.', level: 'All levels', ages: 'Adults', where: ['studio'],
    opts: [['One lesson', 70, 60, { type: 'single', count: 1 }, ['1 hour on CDJs or controller']], ['Pack of 5', 300, 60, { type: 'pack', count: 5 }, ['5 one-hour lessons', 'Record a mix at the end']], ['Intro to DJing', 40, 90, { type: 'group', count: 1, seats: 6 }, ['90 minutes', 'Up to 6 people', 'Hands on the decks']]],
    classes: [{ inDays: 9, time: '18:30' }] },
  { cat: 'beats', title: 'Music production lessons', about: 'Make beats from scratch in FL Studio or Ableton: drums, sampling, mixing.', level: 'Beginner', ages: 'Adults', where: ['studio', 'online'],
    opts: [['One lesson', 60, 60, { type: 'single', count: 1 }, ['1 hour, in the studio or online']], ['Pack of 4', 220, 60, { type: 'pack', count: 4 }, ['4 one-hour lessons', 'Finish one beat together']]] },
  { cat: 'solo-artists', title: 'Guitar and voice lessons', about: 'Acoustic guitar and singing for beginners and returning players.', level: 'All levels', ages: 'Adults', where: ['studio', 'student', 'online'],
    opts: [['One lesson', 50, 45, { type: 'single', count: 1 }, ['45 minutes']], ['Pack of 8', 360, 45, { type: 'pack', count: 8 }, ['8 lessons of 45 minutes', 'Practice plan']]] },
  { cat: 'bartending', title: 'Cocktail class', about: 'Shake, stir and build six classic cocktails. Ingredients included; 21 and over.', level: 'Beginner', ages: 'Adults', where: ['studio'],
    opts: [['Cocktail class', 55, 120, { type: 'group', count: 1, seats: 12 }, ['2 hours', 'Up to 12 people', 'Six cocktails']]],
    classes: [{ inDays: 4, time: '19:00' }, { inDays: 18, time: '19:00' }] },
  { cat: 'private-chef', title: 'Cooking class', about: 'Cook a three-course dinner together, then eat it. Small groups.', level: 'All levels', ages: 'Adults', where: ['studio'],
    opts: [['Cooking class', 75, 180, { type: 'group', count: 1, seats: 8 }, ['3 hours', 'Up to 8 people', 'Dinner included']]],
    classes: [{ inDays: 11, time: '18:00' }] },
];

function addLessons(s: Store, inCat: (slug: string) => ProfileRec[]) {
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  for (const L of LESSONS) {
    const p = inCat(L.cat)[0];
    if (!p) continue;
    const cat = categoryBySlug.get(L.cat)!;
    const id = `svc-les-${p.id}`;
    const packages = L.opts.map(([name, d, min, lesson, includes], i) => ({
      id: `pkg-les-${p.id}-${i}`, serviceId: id, tier: (['basic', 'standard', 'premium'] as const)[i]!, name, priceCents: d * 100, durationMin: min, includes, lesson,
    }));
    s.services.push({
      id, profileId: p.id, categoryId: cat.id, title: L.title, description: L.about, pricingMode: 'packages',
      fromCents: Math.min(...packages.map((x) => Math.round(x.priceCents / x.lesson.count))), attributes: {}, packages,
      kind: 'lesson', lesson: { level: L.level, ages: L.ages, where: L.where },
    });
    const group = packages.find((x) => x.lesson.type === 'group');
    const area = p.areaId ? areaById.get(p.areaId)?.name : null;
    for (const [k, c] of (L.classes ?? []).entries()) {
      if (!group) break;
      s.classes.push({ id: `cls-${p.id}-${k}`, profileId: p.id, serviceId: id, packageId: group.id, date: day(c.inDays), startTime: c.time,
        place: `${p.name}'s place${area ? ` in ${area}` : ''} (address in messages)`, seats: group.lesson.seats ?? 8, status: 'open', seedInDays: c.inDays });
    }
  }
}

export const DEMO_ACCOUNT_PREFIX = 'Demo:';
export type { Account, ProfileRec };
export const _test = { archs, away };
export type { RentalItem };
