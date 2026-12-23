import { describe, expect, it } from 'vitest';
import { CANCEL_POLICIES, FEEDBACK_KINDS, FEEDBACK_STATUSES, LANGUAGES, LESSON_AGES, LESSON_LEVELS, LESSON_WHERE, REPORT_REASONS } from '@tt/contract/core';
import { categories } from '../../api/src/seed/categories.ts';
import { buildBase } from '../../api/src/seed/base.ts';
import { DATA } from '../src/i18n/es/data.ts';

// Names that come from data and are shown to people, each looked up with tData(). A new category, perk, preset or
// label without a Spanish entry fails here.
const shown = (): Map<string, string> => {
  const out = new Map<string, string>();
  const add = (where: string, ...names: string[]) => { for (const n of names) out.set(n, where); };
  for (const c of categories) {
    add(`category ${c.slug}`, c.name);
    for (const a of c.attributes) add(`category detail ${a.key}`, a.label, ...(a.options ?? []));
  }
  for (const p of buildBase().plans) add(`plan ${p.code}`, p.name, ...p.perks);
  for (const p of Object.values(CANCEL_POLICIES)) add('cancellation preset', p.name);
  add('lesson level', ...LESSON_LEVELS);
  add('lesson ages', ...LESSON_AGES);
  add('lesson where', ...Object.values(LESSON_WHERE));
  add('report reason', ...Object.values(REPORT_REASONS));
  add('feedback kind', ...Object.values(FEEDBACK_KINDS));
  add('feedback status', ...Object.values(FEEDBACK_STATUSES));
  add('language', ...Object.values(LANGUAGES).map((l) => l.name));
  return out;
};

describe('names from data', () => {
  const names = shown();

  it('every name shown to people has a Spanish entry', () => {
    const missing = [...names].filter(([n]) => !(n in DATA)).map(([n, where]) => `${where}: ${n}`);
    expect(missing, 'add these to packages/contract/src/names-es.ts').toEqual([]);
  });

  it('every entry still names something (keeps the dictionary honest)', () => {
    const unused = Object.keys(DATA).filter((k) => !names.has(k));
    expect(unused, 'remove these from packages/contract/src/names-es.ts').toEqual([]);
  });

  it('no entry is left blank', () => {
    expect(Object.entries(DATA).filter(([, es]) => !es.trim()).map(([en]) => en)).toEqual([]);
  });

  it('the plan names stay as they are', () => {
    for (const p of buildBase().plans) expect(DATA[p.name]).toBe(p.name);
  });
});
