import type { Category, CategoryAttribute, CategoryGroup } from '@tt/contract';

const genres: CategoryAttribute = { key: 'genre', label: 'Genre', type: 'enum', options: ['Hip hop', 'Latin', 'House', 'EDM', 'Open format', 'R&B'] };
const ownGear: CategoryAttribute = { key: 'own_gear', label: 'Brings own equipment', type: 'bool' };
const photoStyle: CategoryAttribute = { key: 'style', label: 'Style', type: 'enum', options: ['Classic', 'Documentary', 'Editorial', 'Moody'] };
const drone: CategoryAttribute = { key: 'drone', label: 'Drone shots', type: 'bool' };
const bilingual: CategoryAttribute = { key: 'spanish', label: 'Speaks Spanish', type: 'bool' };
const cuisine: CategoryAttribute = { key: 'cuisine', label: 'Cuisine', type: 'enum', options: ['Latin', 'Caribbean', 'BBQ', 'Mediterranean', 'Vegan', 'Southern'] };

type Node = [slug: string, name: string, attrs?: CategoryAttribute[], children?: Node[]];

const tree: [CategoryGroup, Node[]][] = [
  ['creative', [
    ['photography', 'Photography', [photoStyle, drone, bilingual], [
      ['wedding-photography', 'Wedding'], ['event-photography', 'Events and parties'],
      ['portrait-photography', 'Portraits and headshots'], ['nightlife-photography', 'Nightlife'],
      ['product-photography', 'Product and food'],
    ]],
    ['videography', 'Videography', [drone, bilingual], [
      ['wedding-video', 'Wedding films'], ['music-video', 'Music videos'],
      ['event-video', 'Event recaps'], ['social-video', 'Reels and social content'],
    ]],
    ['music-production', 'Music production', [genres], [
      ['beats', 'Beats'], ['mixing-mastering', 'Mixing and mastering'], ['recording-studio', 'Studio time'],
    ]],
    ['design', 'Graphic design', [], [['flyers', 'Flyers and promo'], ['branding', 'Logos and branding']]],
    ['beauty', 'Makeup and hair', [bilingual], [['bridal-makeup', 'Bridal'], ['editorial-makeup', 'Shoots and editorial']]],
  ]],
  ['nightlife', [
    ['djs', 'DJs', [genres, ownGear, bilingual], [
      ['club-dj', 'Club'], ['wedding-dj', 'Weddings'], ['private-event-dj', 'Private events'],
    ]],
    ['promoters', 'Promoters', [], [['club-promoter', 'Club nights'], ['event-promoter', 'Concerts and events']]],
    ['hosts', 'Hosts and MCs', [bilingual]],
    ['management', 'Artist management', []],
    ['live-music', 'Live music', [genres], [['bands', 'Bands'], ['solo-artists', 'Solo artists']]],
    ['venues', 'Venues', [], [['clubs', 'Clubs and lounges'], ['event-spaces', 'Event spaces']]],
  ]],
  ['vendor', [
    ['catering', 'Food and catering', [cuisine], [['food-trucks', 'Food trucks'], ['private-chef', 'Private chefs']]],
    ['bartending', 'Bartending', []],
    ['rentals', 'Equipment rental', [], [['audio-rental', 'Audio'], ['lighting-rental', 'Lighting'], ['camera-rental', 'Cameras']]],
    ['decor', 'Decor and event rentals', []],
    ['photo-booths', 'Photo booths', []],
  ]],
];

export const categories: Category[] = [];
let sort = 0;
for (const [group, nodes] of tree) {
  const walk = (n: Node, parentId: string | null, inherited: CategoryAttribute[]) => {
    const [slug, name, attrs = [], children = []] = n;
    const all = [...inherited, ...attrs];
    categories.push({ id: `cat-${slug}`, parentId, slug, name, group, sort: sort++, attributes: all });
    for (const c of children) walk(c, `cat-${slug}`, all);
  };
  for (const n of nodes) walk(n, null, []);
}

export const categoryBySlug = new Map(categories.map((c) => [c.slug, c]));

/** A category and every category under it. */
export function descendants(id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) if (c.parentId && out.has(c.parentId) && !out.has(c.id)) { out.add(c.id); grew = true; }
  }
  return out;
}
