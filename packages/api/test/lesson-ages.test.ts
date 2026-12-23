// Lessons are for adults only at launch: a lesson can't be saved for another age, and lessons stored for another
// age become lessons for adults when the store loads, once.
import { describe, expect, it } from 'vitest';
import { LESSON_AGES_OPEN, LessonInfoSchema } from '@tt/contract';
import { buildBase } from '../src/seed/base.ts';
import { buildSeed } from '../src/seed/people.ts';
import { upgradeLessonAges } from '../src/store.ts';

describe('lessons for adults only', () => {
  it('saves a lesson for adults and refuses one for kids, teens or all ages', () => {
    const lesson = (ages: string) => LessonInfoSchema.safeParse({ level: 'Beginner', ages, where: ['studio'] }).success;
    expect(lesson('Adults')).toBe(true);
    for (const ages of ['Kids', 'Teens', 'All ages']) expect(lesson(ages)).toBe(false);
    expect(LESSON_AGES_OPEN).toEqual(['Adults']);
  });

  it('a lesson stored for teens or all ages is for adults after load, once', () => {
    const s = buildSeed();
    const [a, b] = s.services.filter((x) => x.lesson);
    a!.lesson!.ages = 'Teens';
    b!.lesson!.ages = 'All ages';
    expect(upgradeLessonAges(s)).toBe(true);
    expect([a!.lesson!.ages, b!.lesson!.ages]).toEqual(['Adults', 'Adults']);
    expect(upgradeLessonAges(s)).toBe(false);
  });

  it('the seed and the production start offer lessons to adults only', () => {
    for (const s of [buildSeed(), buildBase()]) expect(upgradeLessonAges(s)).toBe(false);
  });
});
