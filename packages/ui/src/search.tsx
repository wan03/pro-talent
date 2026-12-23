// Search: the AI box (plain English) and the filtered list. Results outside the radius show as previews.
import { moment, useWhere } from './feedback.tsx';
import { useEffect, useState } from 'preact/hooks';
import { LANGUAGES, LANGUAGE_CODES, isLanguage, type Category, type SearchResult } from '@tt/contract/core';
import { languageLabel } from './languages.tsx';
import { get, track } from './api.ts';
import { go, useRoute, useSession, useTitle } from './app.tsx';
import { Empty, Loading, Problem, TalentRow, date, money, useLoad } from './parts.tsx';

export function AiBox({ big, initial = '' }: { big?: boolean; initial?: string }) {
  const s = useSession();
  const [q, setQ] = useState(initial);
  useEffect(() => setQ(initial), [initial]);
  return (
    <form class={`ai-box ${big ? 'big' : ''}`} onSubmit={(e) => { e.preventDefault(); if (q.trim()) go('/search', { ask: q.trim() }); }}>
      <span class="ai-spark" aria-hidden>✦</span>
      <input value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder="Describe what you need: a bilingual wedding photographer under $2k" aria-label="Describe what you need" />
      <button class="btn">Search</button>
      {big && <div class="ai-examples">
        {s.brand.examples.map((x) => <button type="button" class="chip" onClick={() => go('/search', { ask: x })}>{x}</button>)}
      </div>}
    </form>
  );
}

const SORTS = [['best', 'Best match'], ['rating', 'Top rated'], ['nearest', 'Nearest'], ['price', 'Lowest price']] as const;

export function SearchScreen() {
  const s = useSession();
  const { query } = useRoute();
  const ask = query.get('ask') ?? '';
  const category = query.get('category') ?? '';
  const sort = query.get('sort') ?? 'best';
  const maxPrice = query.get('maxPrice') ?? '';
  const lang = query.get('lang') ?? '';
  const others = query.get('preview') === '1';
  const titleCat = s.ref.categories.find((c) => c.slug === category);
  const parent = titleCat?.parentId ? s.ref.categories.find((c) => c.id === titleCat.parentId) : undefined;
  useTitle(titleCat ? (parent ? `${parent.name}: ${titleCat.name}` : titleCat.name) : ask ? `“${ask}”` : 'Find talent');
  const [showFilters, setShowFilters] = useState(false);
  const attrs = [...query.entries()].filter(([k]) => k.startsWith('attr.'));
  const set = (k: string, v: string | undefined) => {
    const next = Object.fromEntries(query.entries()) as Record<string, string | undefined>;
    next[k] = v; delete next.ask;
    if (k === 'category') for (const key of Object.keys(next)) if (key.startsWith('attr.')) delete next[key];
    go('/search', next);
  };

  const res = useLoad<SearchResult>(() => {
    track(s.brand.frontend, 'search', ask ? { ai: true, query: ask } : { category });
    return ask ? get.aiSearch(ask) : get.search(Object.fromEntries(query.entries()));
  }, [query.toString()]);

  const cat = s.cat(category);
  const interp = res.data?.interpreted;
  const day = interp?.date ?? query.get('date') ?? undefined;
  useEffect(() => { try { if (day) sessionStorage.setItem('tt.date', day); } catch { /* */ } }, [day]);
  const roots = s.ref.categories.filter((c) => !c.parentId);
  const locals = res.data?.results.filter((r) => r.access === 'local') ?? [];
  useWhere({
    screen: 'search',
    label: ['Search', ask ? `“${ask}”` : cat?.name ?? 'all talent', query.get('lessons') === '1' ? 'lessons only' : '', res.data ? `${locals.length} near you` : 'loading'].filter(Boolean).join(' · '),
    ids: category ? { category } : {},
    state: { ask: ask || null, sort, maxPrice: maxPrice || null, lessons: query.get('lessons') === '1', date: query.get('date'), filters: attrs.map(([k, v]) => `${k.slice(5)}=${v}`).join(',') || null, results: res.data ? locals.length : null, interpreted: interp?.text ?? null },
  });
  const previews = res.data?.results.filter((r) => r.access === 'preview') ?? [];

  return (
    <div class="search-page">
      <AiBox initial={ask} />
      {interp && (
        <div class="interp">
          <span class="ai-spark" aria-hidden>✦</span> Looking for <b>{interp.text}</b>
          <button class="link" onClick={() => go('/search', {
            category: interp.category, maxPrice: interp.maxPriceCents ? String(interp.maxPriceCents / 100) : undefined,
            ...Object.fromEntries(Object.entries(interp.attrs ?? {}).map(([k, v]) => [`attr.${k}`, v])), lang: interp.lang, area: interp.area,
            date: interp.date, verified: interp.verified ? '1' : undefined, deal: interp.hasDeal ? '1' : undefined, sort: interp.sort, lessons: interp.lessons ? '1' : undefined,
            preview: interp.cityId ? '1' : undefined,
          })}>Adjust filters</button>
        </div>
      )}
      <button class="btn ghost sm filters-btn" onClick={() => setShowFilters(!showFilters)}>
        {showFilters ? 'Hide filters' : `Filters${cat ? ` · ${cat.name}` : ''}${attrs.length + (maxPrice ? 1 : 0) ? ` · ${attrs.length + (maxPrice ? 1 : 0)} more` : ''}`}
      </button>
      <div class="search-cols">
        <aside class={`filters ${showFilters ? 'show' : ''}`}>
          <div class="f-block">
            <label class="check"><input type="checkbox" checked={query.get('lessons') === '1'} onChange={(e) => set('lessons', e.currentTarget.checked ? '1' : undefined)} /> <b>Lessons</b></label>
            <span class="muted sm">Talent who teach: one-to-one, packs and group classes.</span>
          </div>
          <div class="f-block">
            <b>Category</b>
            <button class={`f-opt ${!category ? 'on' : ''}`} onClick={() => set('category', undefined)}>Everything</button>
            {roots.map((r) => <CategoryOption root={r} current={category} onPick={(slug) => set('category', slug)} />)}
          </div>
          <div class="f-block">
            <b>Budget</b>
            <div class="row">
              <span class="muted">Up to $</span>
              <input class="input sm" inputMode="numeric" value={maxPrice} placeholder="any" onChange={(e) => set('maxPrice', e.currentTarget.value.replace(/\D/g, '') || undefined)} />
            </div>
          </div>
          <div class="f-block">
            <label class="field"><b>Speaks</b>
              <select class="input sm" value={lang} onChange={(e) => set('lang', e.currentTarget.value || undefined)}>
                <option value="">Any language</option>
                {LANGUAGE_CODES.map((x) => <option value={x}>{languageLabel(x)}</option>)}
              </select>
            </label>
          </div>
          {cat && cat.attributes.length > 0 && (
            <div class="f-block">
              <b>Details</b>
              {cat.attributes.map((a) => {
                const cur = query.get(`attr.${a.key}`) ?? '';
                return a.type === 'bool'
                  ? <label class="check"><input type="checkbox" checked={cur === 'true'} onChange={(e) => set(`attr.${a.key}`, e.currentTarget.checked ? 'true' : undefined)} /> {a.label}</label>
                  : <label class="field"><span class="muted sm">{a.label}</span>
                      <select class="input sm" value={cur} onChange={(e) => set(`attr.${a.key}`, e.currentTarget.value || undefined)}>
                        <option value="">Any</option>{a.options?.map((o) => <option>{o}</option>)}
                      </select>
                    </label>;
              })}
            </div>
          )}
          <div class="f-block">
            <b>Free on</b>
            <input class="input sm" type="date" value={query.get('date') ?? ''} onChange={(e) => set('date', e.currentTarget.value || undefined)} aria-label="Free on" />
            <label class="check"><input type="checkbox" checked={query.get('verified') === '1'} onChange={(e) => set('verified', e.currentTarget.checked ? '1' : undefined)} /> Verified only</label>
            <label class="check"><input type="checkbox" checked={query.get('deal') === '1'} onChange={(e) => set('deal', e.currentTarget.checked ? '1' : undefined)} /> Has a deal</label>
          </div>
          <div class="f-block">
            <label class="check"><input type="checkbox" checked={others} onChange={(e) => set('preview', e.currentTarget.checked ? '1' : undefined)} /> Also show other cities</label>
            <span class="muted sm">Outside {s.me.viewer.radiusMi} miles you can look, not book, unless you have Passport.</span>
          </div>
        </aside>

        <section class="results">
          <div class="results-head">
            <h1>{query.get('lessons') === '1' && !ask ? `Lessons${cat ? `: ${cat.name}` : ''}` : cat ? cat.name : ask ? 'Results' : 'All talent'}{!res.loading && res.data ? <span class="muted"> · {locals.length} near you</span> : null}</h1>
            {!ask && <select class="input sm" value={sort} onChange={(e) => set('sort', e.currentTarget.value)} aria-label="Sort">
              {SORTS.map(([v, l]) => <option value={v}>{l}</option>)}
            </select>}
          </div>
          {(attrs.length > 0 || maxPrice || lang || query.get('date') || query.get('verified') || query.get('deal') || query.get('lessons')) && !ask && (
            <div class="active-filters">
              {query.get('lessons') && <button class="chip on" onClick={() => set('lessons', undefined)}>Lessons ×</button>}
              {query.get('date') && <button class="chip on" onClick={() => set('date', undefined)}>Free on {date(query.get('date')!)} ×</button>}
              {query.get('verified') && <button class="chip on" onClick={() => set('verified', undefined)}>Verified ×</button>}
              {query.get('deal') && <button class="chip on" onClick={() => set('deal', undefined)}>Has a deal ×</button>}
              {maxPrice && <button class="chip on" onClick={() => set('maxPrice', undefined)}>Up to {money(Number(maxPrice) * 100)} ×</button>}
              {isLanguage(lang) && <button class="chip on" onClick={() => set('lang', undefined)}>Speaks {LANGUAGES[lang].name} ×</button>}
              {attrs.map(([k, v]) => <button class="chip on" onClick={() => set(k, undefined)}>{cat?.attributes.find((a) => `attr.${a.key}` === k)?.label}{v === 'true' ? '' : `: ${v}`} ×</button>)}
            </div>
          )}
          {res.loading && <Loading />}
          {res.error ? <Problem error={res.error} retry={res.reload} /> : null}
          {res.data && (
            <>
              {locals.length === 0 && previews.length === 0 && <Empty title="Nobody matches yet">Try fewer filters{day ? ' or another day' : ''}, or tell a friend who does this to join.</Empty>}
              <div class="list">{locals.map((p) => <TalentRow p={p} />)}</div>
              {previews.length > 0 && (
                <>
                  <h2 class="sub">In other cities</h2>
                  <p class="muted sm">You can look at these. Booking and messaging need Passport, or the talent's own Passport for your city.</p>
                  <div class="list">{previews.map((p) => <TalentRow p={p} />)}</div>
                </>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function CategoryOption({ root, current, onPick }: { root: Category; current: string; onPick: (slug: string) => void }) {
  const s = useSession();
  const kids = s.ref.categories.filter((c) => c.parentId === root.id);
  const open = current === root.slug || kids.some((k) => k.slug === current);
  return (
    <>
      <button class={`f-opt ${current === root.slug ? 'on' : ''}`} onClick={() => onPick(root.slug)}>{root.name}</button>
      {open && kids.map((k) => <button class={`f-opt kid ${current === k.slug ? 'on' : ''}`} onClick={() => onPick(k.slug)}>{k.name}</button>)}
    </>
  );
}
