// Scripted "AI search": reads a plain-English request into filters with keyword rules.
// The real version sends the query to a model that returns the same shape.
import type { Store } from './store.ts';
import { LANGUAGES, type LanguageCode } from '@tt/contract';
import { localeOf, nameIn, tr, type Lang } from './i18n.ts';

/** A language's name in another language ("español", "criollo haitiano"); its English name if the platform has none. */
const languageIn = (l: Lang, code: LanguageCode): string => {
  try { return new Intl.DisplayNames([localeOf(l)], { type: 'language' }).of(code) ?? LANGUAGES[code].name; } catch { return LANGUAGES[code].name; }
};

export interface Interpretation {
  category?: string; maxPriceCents?: number; attrs: Record<string, string>; area?: string;
  /** They want someone who works in this language. */
  lang?: LanguageCode;
  /** The day they need someone (YYYY-MM-DD); busy talent drop out. */
  date?: string;
  sort?: 'price' | 'rating' | 'nearest';
  verified?: boolean; hasDeal?: boolean;
  /** They want to learn: only people who teach. */
  lessons?: boolean;
  /** Another city named ("in Miami"): search around it. */
  cityId?: string;
  leftover: string; summary: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DAYS: [RegExp, number][] = [
  [/sundays?|domingo/, 0], [/mondays?|lunes/, 1], [/tuesdays?|martes/, 2], [/wednesdays?|mi[eé]rcoles/, 3],
  [/thursdays?|jueves/, 4], [/fridays?|viernes/, 5], [/saturdays?|s[aá]bado/, 6],
];

/** A day named in the request, from `now` (Tampa's date). Returns the date and the words to strip. */
export function findDate(q: string, now: Date): { date: string; words: RegExp } | null {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
  const plus = (n: number) => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return d; };
  const future = (m: number, day: number) => { let d = new Date(Date.UTC(today.getUTCFullYear(), m, day, 12)); if (d < today) d = new Date(Date.UTC(today.getUTCFullYear() + 1, m, day, 12)); return d; };
  let m: RegExpExecArray | null;
  if ((m = /\b(tonight|today|hoy|esta noche)\b/.exec(q))) return { date: iso(today), words: new RegExp(m[0]) };
  if ((m = /\b(tomorrow|ma[nñ]ana)\b/.exec(q))) return { date: iso(plus(1)), words: new RegExp(m[0]) };
  if ((m = /new year'?s eve|\bnye\b|nochevieja|fin de a[nñ]o/.exec(q))) return { date: iso(future(11, 31)), words: new RegExp(m[0].replace(/'/g, "'?")) };
  if ((m = /\b(\d{1,2})\/(\d{1,2})\b/.exec(q)) && Number(m[1]) <= 12) return { date: iso(future(Number(m[1]) - 1, Number(m[2]))), words: new RegExp(m[0].replace('/', '\\/')) };
  if ((m = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(st|nd|rd|th)?\\b`).exec(q))) return { date: iso(future(MONTHS.indexOf(m[1]!), Number(m[2]))), words: new RegExp(m[0].replace('.', '\\.')) };
  if ((m = new RegExp(`\\b(\\d{1,2})\\s+de\\s+(${MESES.join('|')})\\b`).exec(q))) return { date: iso(future(MESES.indexOf(m[2]!), Number(m[1]))), words: new RegExp(m[0]) };
  if ((m = /\b(this|next)?\s*weekend|este fin de semana\b/.exec(q))) { const k = (6 - today.getUTCDay() + 7) % 7 + (m[1] === 'next' && today.getUTCDay() !== 6 ? 7 : 0); return { date: iso(plus(k)), words: new RegExp(m[0]) }; }
  for (const [re, dow] of DAYS) {
    const hit = new RegExp(`\\b(this |next |el |este |pr[oó]ximo )?(${re.source})\\b`).exec(q);
    if (hit) { const k = (dow - today.getUTCDay() + 7) % 7 + (/next|pr[oó]ximo/.test(hit[1] ?? '') && (dow - today.getUTCDay() + 7) % 7 < 7 ? 7 : 0); return { date: iso(plus(k % 14)), words: new RegExp(hit[0]) }; }
  }
  return null;
}

// Most specific first.
const CATEGORY_WORDS: [RegExp, string][] = [
  [/wedding (photo|photographer)s?|fot[oó]graf[oa]s? (de|para) (la |mi )?boda/, 'wedding-photography'],
  [/(video|vide[oó]grafo|filmaci[oó]n) (de|para) (la |mi )?boda/, 'wedding-video'],
  [/\bdj\b.*\bboda\b/, 'wedding-dj'],
  [/wedding (video|videographer|film)s?/, 'wedding-video'],
  [/wedding dj|dj for (a|my) wedding/, 'wedding-dj'],
  [/music video/, 'music-video'],
  [/reels?|tiktok|social (media|content)/, 'social-video'],
  [/head ?shots?|portraits?|retratos?|fotos? de perfil/, 'portrait-photography'],
  [/(club|nightlife) (photo|photographer)s?/, 'nightlife-photography'],
  [/(birthday|party|event) (photo|photographer)s?|fot[oó]graf[oa]s? (de|para) (la |mi |un |una )?(fiesta|evento|cumplea[nñ]os|quincea[nñ]era|quince)/, 'event-photography'],
  [/photo ?booth|360/, 'photo-booths'],
  [/photo(grapher|graphy)?s?\b|fot[oó]graf[oa]s?|fotograf[ií]a|\bfotos\b/, 'photography'],
  [/video(grapher|graphy)?s?\b|vide[oó]graf[oa]s?/, 'videography'],
  [/beats?|producer|productor(a|es)?( musical| de m[uú]sica)?/, 'beats'],
  [/mix(ing)?|master(ing)?|mezcla|masterizaci[oó]n/, 'mixing-mastering'],
  [/studio|estudio( de grabaci[oó]n)?/, 'recording-studio'],
  [/flyers?/, 'flyers'],
  [/logo|branding/, 'branding'],
  [/make ?up|hair|maquillaje|peinado/, 'beauty'],
  [/\bdjs?\b/, 'djs'],
  [/promoters?|promotor(a|es)?/, 'promoters'],
  [/\bhost|\bmc\b|animador(a|es)?|presentador(a|es)?|maestro de ceremonias/, 'hosts'],
  [/manager|management/, 'management'],
  [/band|singer|live music|banda|cantante|m[uú]sica en vivo|grupo musical|mariachi/, 'live-music'],
  [/food truck/, 'food-trucks'],
  [/chef|cociner[oa]/, 'private-chef'],
  [/cater(ing|er)|food|comida/, 'catering'],
  [/bartender|bar(tending)?\b|cantinero/, 'bartending'],
  [/speakers?|subs?\b|sound system|audio|bocinas|sonido/, 'audio-rental'],
  [/lights?|lighting|luces/, 'lighting-rental'],
  [/camera|lens|c[aá]maras?|lentes?/, 'camera-rental'],
  [/decor|balloon|globos/, 'decor'],
];

// "bilingual", "que hable español", "speaks Portuguese": the language filter (PRD-4). Each whole phrase leaves the query.
const lang = (words: string) => new RegExp(`\\b(?:que hable |who speaks |speaks |speaking |in |en )?(?:${words})\\b`, 'g');
const LANG_WORDS: [RegExp, LanguageCode][] = [
  [lang('spanish|espa[nñ]ol|biling[uü]al|biling[uü]e'), 'es'], [lang('portuguese|portugu[eê]s'), 'pt'],
  [lang('haitian creole|creole|krey[oò]l|cr[eé]ole'), 'ht'], [lang('french|fran[cç]ais|franc[eé]s'), 'fr'],
  [lang('italian|italiano'), 'it'], [lang('arabic|[aá]rabe'), 'ar'], [lang('chinese|mandarin|cantonese|chino'), 'zh'],
  [lang('vietnamese|vietnamita'), 'vi'], [lang('russian|ruso'), 'ru'], [lang('tagalog|filipino'), 'tl'],
  [lang('german|alem[aá]n'), 'de'], [lang('english|ingl[eé]s'), 'en'],
];

const ATTR_WORDS: [RegExp, string, string][] = [
  [/drone/, 'drone', 'true'],
  [/own (gear|equipment|sound)/, 'own_gear', 'true'],
  [/reggaet[oó]n|latin|salsa/, 'genre', 'Latin'],
  [/hip ?hop|\brap\b/, 'genre', 'Hip hop'],
  [/\bhouse\b/, 'genre', 'House'],
  [/\bedm\b/, 'genre', 'EDM'],
  [/r&b|rnb/, 'genre', 'R&B'],
  [/documentary/, 'style', 'Documentary'],
  [/editorial/, 'style', 'Editorial'],
  [/moody/, 'style', 'Moody'],
];

/** `l`: the language the summary of what was understood is written in (names of places and categories stay as they are). */
export function interpret(query: string, s: Store, now = new Date(), l: Lang = 'en'): Interpretation {
  let q = query.toLowerCase();
  const attrs: Record<string, string> = {};
  const said: string[] = [];

  // When, how to sort, and must-haves come first, so their words don't get read as anything else.
  const when = findDate(q, now);
  if (when) q = q.replace(when.words, ' ');
  let sort: Interpretation['sort'];
  for (const [re, v] of [[/cheapest|cheap|affordable|lowest price|barat[oa]s?|econ[oó]mic[oa]/, 'price'], [/best rated|top rated|highest rated|\bbest\b|\btop\b|mejor(es)?/, 'rating'], [/closest|nearest|near me|nearby|cerca( de m[ií])?/, 'nearest']] as const) {
    if (re.test(q)) { sort = v; q = q.replace(re, ' '); break; }
  }
  const verified = /\bverified\b|verificad[oa]s?/.test(q) || undefined; if (verified) q = q.replace(/\bverified\b|verificad[oa]s?/, ' ');
  const hasDeal = /\b(deals?|discount|on sale|oferta|descuento)\b/.test(q) || undefined; if (hasDeal) q = q.replace(/\b(deals?|discount|on sale|oferta|descuento)\b/, ' ');
  const LEARN = /\b(lessons?|class(es)?|courses?|workshops?|tutor(ing)?|coach(ing)?|teach(es|er|ing)?( me)?|learn( how)?( to)?|clases?|cursos?|taller(es)?|aprender( a)?|ense[nñ]a(r|me)?)\b/g;
  const lessons = LEARN.test(q) || undefined; if (lessons) q = q.replace(LEARN, ' ');
  let cityId: string | undefined;
  for (const c of s.cities.filter((x) => !x.launched)) {
    const re = new RegExp(`\\b(${[c.name.toLowerCase(), ...(c.slug === 'new-york' ? ['nyc', 'ny'] : [])].join('|')})\\b`);
    if (re.test(q)) { cityId = c.id; q = q.replace(re, ' '); break; }
  }

  let category: string | undefined;
  for (const [re, slug] of CATEGORY_WORDS) {
    if (re.test(q)) { category = slug; q = q.replace(re, ' '); break; }
  }
  // "under $2k", "up to 1,500", "hasta $2 mil", "menos de 1.500", "máximo 800 dólares".
  const money = /\b(?:under|below|less than|max|up to|budget(?: of)?|hasta|menos de|por debajo de|no m[aá]s de|m[aá]ximo(?: de)?|presupuesto(?: de)?)\s*(?:us)?\$?\s*(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k\b|mil\b)?(?:\s*(?:d[oó]lares|dollars|bucks))?/.exec(q);
  let maxPriceCents: number | undefined;
  if (money) {
    maxPriceCents = Number(money[1]!.replace(/[.,]/g, '')) * (money[2] ? 1000 : 1) * 100;
    q = q.replace(money[0], ' ');
  }
  let lang: LanguageCode | undefined;
  for (const [re, code] of LANG_WORDS) { re.lastIndex = 0; if (re.test(q)) { lang ??= code; q = q.replace(re, ' '); } }
  for (const [re, k, v] of ATTR_WORDS) if (re.test(q)) { attrs[k] = v; q = q.replace(re, ' '); }
  let area: string | undefined;
  // "Ybor City", "ybor", "st pete", "hyde park": the name, the slug as words, or the name without "City".
  // Longest first, so "downtown st pete" is St. Pete, not Tampa's Downtown.
  const names = s.areas.flatMap((a) => [...new Set([a.name.toLowerCase(), a.slug.replace(/-/g, ' '), a.name.toLowerCase().replace(/ city$/, '')])]
    .map((n) => ({ slug: a.slug, re: new RegExp(`\\b${n.replace(/\./g, '\\.?')}\\b`) })))
    .sort((x, y) => y.re.source.length - x.re.source.length);
  const hit = names.find((n) => n.re.test(q));
  if (hit) { area = hit.slug; q = q.replace(hit.re, ' '); }

  const cat = category ? s.categories.find((c) => c.slug === category) : undefined;
  if (lessons) said.push(tr(l, 'lessons'));
  if (cat) said.push(cat.parentId ? `${nameIn(l, s.categories.find((c) => c.id === cat.parentId)!.name)}: ${nameIn(l, cat.name)}` : nameIn(l, cat.name));
  if (area) said.push(tr(l, 'in {area}', { area: s.areas.find((a) => a.slug === area)!.name }));
  if (maxPriceCents) said.push(tr(l, 'up to {amount}', { amount: `$${(maxPriceCents / 100).toLocaleString('en-US')}` }));
  for (const [k, v] of Object.entries(attrs)) said.push(k === 'genre' || k === 'style' ? nameIn(l, v) : k === 'own_gear' ? tr(l, 'brings own gear') : tr(l, 'drone'));
  if (lang) said.push(tr(l, 'speaks {language}', { language: l === 'en' ? LANGUAGES[lang].name : languageIn(l, lang) }));
  if (cityId) said.push(tr(l, 'based in {city}', { city: s.cities.find((c) => c.id === cityId)!.name }));
  if (when) said.push(tr(l, 'free on {day}', { day: new Date(`${when.date}T12:00:00Z`).toLocaleDateString(localeOf(l), { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) }));
  if (verified) said.push(tr(l, 'verified'));
  if (hasDeal) said.push(tr(l, 'with a deal'));
  if (sort) said.push(sort === 'price' ? tr(l, 'cheapest first') : sort === 'rating' ? tr(l, 'best rated first') : tr(l, 'closest first'));

  const STOP = /\b(i|need|a|an|the|for|my|me|in|near|who|does|do|with|and|or|looking|find|someone|tampa|some|good|best|this|that|on|at|to|of|can|is|are|want|please|saturday|sunday|friday|tonight|weekend|party|birthday|wedding|quincea[nñ]era|quince|quinces|boda|fiesta|cumplea[nñ]os|para|de|la|el|mi|un|una|busco|necesito|que|people|guests|personas|\d+)\b/g;
  const leftover = q.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(STOP, ' ').replace(/\s+/g, ' ').trim();
  return { category, maxPriceCents, attrs, lang, area, date: when?.date, sort, verified, hasDeal, lessons, cityId, leftover: '', summary: said.length ? said.join(', ') : `“${query}”`, ...(category ? {} : { leftover }) };
}
