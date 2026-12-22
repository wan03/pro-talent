import type { Area, City, Venue } from '@tt/contract';

// Real geography. Centers are approximate neighborhood centers.
export const cities: City[] = [
  { id: 'c-tpa', slug: 'tampa', name: 'Tampa', state: 'FL', center: { lat: 27.9506, lng: -82.4572 }, launched: true },
  { id: 'c-stp', slug: 'st-petersburg', name: 'St. Petersburg', state: 'FL', center: { lat: 27.7676, lng: -82.6403 }, launched: true },
  { id: 'c-clw', slug: 'clearwater', name: 'Clearwater', state: 'FL', center: { lat: 27.9659, lng: -82.8001 }, launched: true },
  { id: 'c-orl', slug: 'orlando', name: 'Orlando', state: 'FL', center: { lat: 28.5384, lng: -81.3789 }, launched: false },
  { id: 'c-mia', slug: 'miami', name: 'Miami', state: 'FL', center: { lat: 25.7617, lng: -80.1918 }, launched: false },
  { id: 'c-nyc', slug: 'new-york', name: 'New York', state: 'NY', center: { lat: 40.7128, lng: -74.006 }, launched: false },
];

export const areas: Area[] = [
  { id: 'a-ybor', cityId: 'c-tpa', slug: 'ybor', name: 'Ybor City', center: { lat: 27.9606, lng: -82.437 } },
  { id: 'a-dt', cityId: 'c-tpa', slug: 'downtown', name: 'Downtown', center: { lat: 27.9506, lng: -82.4572 } },
  { id: 'a-chan', cityId: 'c-tpa', slug: 'channelside', name: 'Channelside', center: { lat: 27.944, lng: -82.451 } },
  { id: 'a-hts', cityId: 'c-tpa', slug: 'tampa-heights', name: 'Tampa Heights', center: { lat: 27.962, lng: -82.46 } },
  { id: 'a-sotp', cityId: 'c-tpa', slug: 'south-tampa', name: 'South Tampa', center: { lat: 27.918, lng: -82.49 } },
  { id: 'a-hyde', cityId: 'c-tpa', slug: 'hyde-park', name: 'Hyde Park', center: { lat: 27.938, lng: -82.476 } },
  { id: 'a-semh', cityId: 'c-tpa', slug: 'seminole-heights', name: 'Seminole Heights', center: { lat: 28.001, lng: -82.46 } },
  { id: 'a-west', cityId: 'c-tpa', slug: 'westshore', name: 'Westshore', center: { lat: 27.95, lng: -82.525 } },
  { id: 'a-bran', cityId: 'c-tpa', slug: 'brandon', name: 'Brandon', center: { lat: 27.9378, lng: -82.2859 } },
  { id: 'a-stpdt', cityId: 'c-stp', slug: 'downtown-st-pete', name: 'Downtown St. Pete', center: { lat: 27.7731, lng: -82.6400 } },
  { id: 'a-clwb', cityId: 'c-clw', slug: 'clearwater-beach', name: 'Clearwater Beach', center: { lat: 27.9776, lng: -82.8270 } },
  { id: 'a-orldt', cityId: 'c-orl', slug: 'downtown-orlando', name: 'Downtown Orlando', center: { lat: 28.5384, lng: -81.3789 } },
  { id: 'a-wynw', cityId: 'c-mia', slug: 'wynwood', name: 'Wynwood', center: { lat: 25.8005, lng: -80.1990 } },
  { id: 'a-brk', cityId: 'c-nyc', slug: 'brooklyn', name: 'Brooklyn', center: { lat: 40.6782, lng: -73.9442 } },
];

// Real places, names and kind only. Areas left null where not checked.
export const venues: Venue[] = [
  { id: 'v-pent', name: 'Penthouse', cityId: 'c-tpa', areaId: null, kind: 'Club', claimedProfileId: null },
  { id: 'v-john', name: "Johnson's", cityId: 'c-tpa', areaId: null, kind: 'Club', claimedProfileId: null },
  { id: 'v-ritz', name: 'The Ritz Ybor', cityId: 'c-tpa', areaId: 'a-ybor', kind: 'Event venue', claimedProfileId: null },
  { id: 'v-crow', name: 'Crowbar', cityId: 'c-tpa', areaId: 'a-ybor', kind: 'Music venue', claimedProfileId: null },
  { id: 'v-arm', name: 'Armature Works', cityId: 'c-tpa', areaId: 'a-hts', kind: 'Food hall and event space', claimedProfileId: null },
  { id: 'v-spark', name: 'Sparkman Wharf', cityId: 'c-tpa', areaId: 'a-chan', kind: 'Waterfront venue', claimedProfileId: null },
  { id: 'v-tth', name: 'Tampa Theatre', cityId: 'c-tpa', areaId: 'a-dt', kind: 'Theatre', claimedProfileId: null },
  { id: 'v-hpv', name: 'Hyde Park Village', cityId: 'c-tpa', areaId: 'a-hyde', kind: 'Outdoor shopping district', claimedProfileId: null },
];
