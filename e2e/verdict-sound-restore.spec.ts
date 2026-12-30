import { test, expect, type Page } from '@playwright/test';
import { NEXT_BTN, PREV_BTN, startQuizViaUi, quizData } from './helpers';

/**
 * The correct / incorrect verdict cue belongs to an answer the player GIVES, never to one that is merely restored or revisited.
 *
 * Before the fix, a refresh emptied the in-memory "already sounded" set, and the restored answer was republished as if it were a new
 * selection: it was re-checked and its cue sounded again on the refresh and on every restored question that was visited afterwards.
 * Now only the click path (and Retry) is audible; a restored selection still gets its verdict (for painting) but stays silent.
 *
 * Cues are observed at Howler's `play`. After a reload Howler queues a cue until its audio has loaded and then calls `play` again
 * for the SAME cue, so a LIVE answer is asserted as "at least one", and silence as "none at all".
 */
const doohickeys = quizData.find((q: any) => (q.quizId || q.id) === 'fixture-doohickeys');
const isCorrect = (o: any): boolean => o.correct === true || o.correct === 'true';
const SINGLE = [0, 2, 3, 4].filter((i) => doohickeys.questions[i].options.filter(isCorrect).length === 1);

async function hookCues(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as any).__cues = [];
    let H: any;
    Object.defineProperty(window, 'Howl', {
      configurable: true,
      get: () => H,
      set: (v: any) => {
        H = v;
        const orig = v.prototype.play;
        v.prototype.play = function (...a: unknown[]) {
          (window as any).__cues.push(location.pathname.split('/').pop());
          return orig.apply(this, a);
        };
      }
    });
  });
}

const takeCues = async (page: Page): Promise<string[]> => {
  await page.waitForTimeout(2_000); // the verdict round trip and the cue
  return page.evaluate(() => {
    const w = window as any;
    const out = w.__cues.slice();
    w.__cues.length = 0;
    return out;
  });
};

async function refresh(page: Page): Promise<void> {
  await page.reload();
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(1_500);
}

test.describe('the verdict cue never replays for a restored or revisited answer', () => {
  test.beforeEach(async ({ page }) => {
    await hookCues(page);
    await startQuizViaUi(page, 'fixture-doohickeys', /fixture doohickeys/i);
    await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
    await page.waitForTimeout(1_000);
  });

  test('a live answer sounds; a refresh on the answered question is silent', async ({ page }) => {
    const q = SINGLE[0];
    expect(q, 'the first single-answer question is the opening one').toBe(0);
    const correct = doohickeys.questions[q].options.findIndex(isCorrect);

    await page.locator('.option-row').nth(correct).click();
    expect((await takeCues(page)).length, 'the live answer sounds').toBeGreaterThanOrEqual(1);

    await refresh(page);
    expect(await takeCues(page), 'the restored answer stays silent').toEqual([]);
  });

  test('revisiting a restored answered question after a refresh is silent, and a NEW answer afterwards still sounds', async ({ page }) => {
    const correct0 = doohickeys.questions[0].options.findIndex(isCorrect);
    await page.locator('.option-row').nth(correct0).click();
    await takeCues(page);
    await page.locator(NEXT_BTN).click();
    await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
    await takeCues(page);

    await refresh(page); // on the unanswered second question
    expect(await takeCues(page), 'a refresh on an unanswered question is silent').toEqual([]);

    // a NEW answer after the refresh still sounds (any option: the point is that a live pick is audible)
    await page.locator('.option-row').first().click();
    expect((await takeCues(page)).length, 'a new live answer after a refresh sounds').toBeGreaterThanOrEqual(1);

    // Previous to the restored, answered first question: its cue must not replay
    await page.locator(PREV_BTN).click();
    await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
    expect(await takeCues(page), 'the restored answered question stays silent when visited').toEqual([]);
  });

  test('revisits WITHOUT a refresh are silent too', async ({ page }) => {
    const correct0 = doohickeys.questions[0].options.findIndex(isCorrect);
    await page.locator('.option-row').nth(correct0).click();
    expect((await takeCues(page)).length).toBeGreaterThanOrEqual(1);

    await page.locator(NEXT_BTN).click();
    await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
    expect(await takeCues(page), 'arriving at an unanswered question is silent').toEqual([]);

    await page.locator(PREV_BTN).click();
    await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
    expect(await takeCues(page), 'returning to the answered question is silent').toEqual([]);
  });
});
