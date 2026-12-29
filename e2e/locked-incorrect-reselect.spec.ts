import { test, expect, Page } from '@playwright/test';
import { quizData, startQuizViaUi, advanceToQuestion } from './helpers';
import { ANNOUNCER_MODES, announcerCount, announcerMode, announcerText, useAnnouncerMode } from './support/announcer';

/**
 * An incorrect option that was already attempted cannot be selected again during the same attempt, by ANY input: the mouse, the keyboard
 * (native radio arrow keys), Narrator's Space (a UI Automation default action: focus, then click) or a stray change event.
 *
 * It is the previous pick that is locked (natively disabled), never the focused one, so focus is not lost, and it stays in the
 * accessibility tree for review. Re-selecting it used to submit it again: a new /check, the feedback box moved back under it and its
 * feedback was announced again. See docs/accessibility/topic-quiz-reselect-locked-incorrect-option.md.
 */
const doohickeys = quizData.find((q: any) => (q.quizId || q.id) === 'fixture-doohickeys');
const SINGLE = [0, 2, 3, 4].filter(
  (i) => doohickeys.questions[i].options.filter((o: any) => o.correct === true || o.correct === 'true').length === 1
);

// A single-answer question with at least TWO incorrect options (the others have just one).
const QIDX = SINGLE.find(
  (i) => doohickeys.questions[i].options.filter((o: any) => !(o.correct === true || o.correct === 'true')).length >= 2
)!;

async function reachSingleAnswer(page: Page): Promise<{ wrong: number[] }> {
  const qIdx = QIDX;
  await startQuizViaUi(page, 'fixture-doohickeys', /fixture doohickeys/i);
  if (qIdx > 0) await advanceToQuestion(page, doohickeys, qIdx + 1);
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  const wrong: number[] = doohickeys.questions[qIdx].options
    .map((o: any, i: number) => (o.correct === true || o.correct === 'true' ? -1 : i))
    .filter((i: number) => i >= 0);
  expect(wrong.length).toBeGreaterThanOrEqual(2);
  return { wrong };
}

const inputState = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.option-row input')].map((i) => ({
      checked: (i as HTMLInputElement).checked,
      disabled: (i as HTMLInputElement).disabled
    }))
  );

for (const mode of ANNOUNCER_MODES) {
  test.describe(`a locked incorrect option cannot be selected again [${mode}]`, () => {
    test.beforeEach(async ({ page }) => {
      await useAnnouncerMode(page, mode);
    });

    test('the earlier incorrect pick is locked while the current pick keeps focus; mouse, Narrator-style activation and keyboard cannot re-select it', async ({
      page
    }) => {
      let checks = 0;
      page.on('request', (r) => {
        if (/\/check(\?|$)/.test(r.url())) checks++;
      });
      const { wrong } = await reachSingleAnswer(page);
      const [first, second] = wrong;

      await page.locator('.option-row').nth(first).click();
      await page.waitForTimeout(1_000);
      await page.locator('.option-row').nth(second).click();
      await page.waitForTimeout(1_200);

      const afterPicks = await inputState(page);
      expect(afterPicks[first].disabled, 'the earlier incorrect pick is locked').toBe(true);
      expect(afterPicks[second].disabled, 'the current pick is never locked (focus would be lost)').toBe(false);
      expect(afterPicks[second].checked).toBe(true);
      expect(await page.evaluate(() => document.activeElement?.tagName), 'focus stays on the current pick').toBe('INPUT');
      // still in the accessibility tree: every option keeps its name
      expect(await page.locator('.option-row input[aria-label]').count()).toBe(doohickeys.questions[QIDX].options.length);

      const checksBefore = checks;
      const announcedBefore = await announcerCount(page);
      const textBefore = await announcerText(page);
      const feedbackBefore = await page.locator('.feedback-below-option').boundingBox();

      // mouse
      const box = await page.locator('.option-row').nth(first).boundingBox();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      // Narrator-style default action: focus, then click
      await page.evaluate((i) => {
        const input = document.querySelectorAll('.option-row input')[i] as HTMLInputElement;
        input.focus();
        input.click();
      }, first);
      await page.waitForTimeout(1_200);

      const afterAttempts = await inputState(page);
      expect(afterAttempts[first].checked, 'the locked option was not selected').toBe(false);
      expect(afterAttempts[second].checked, 'the current pick is still the selection').toBe(true);
      expect(checks, 'no new /check request').toBe(checksBefore);
      if (announcerMode() === 'ariaNotify') expect(await announcerCount(page), 'nothing announced').toBe(announcedBefore);
      expect(await announcerText(page), 'no feedback replayed').toBe(textBefore);
      const feedbackAfter = await page.locator('.feedback-below-option').boundingBox();
      expect(feedbackAfter?.y, 'the feedback box did not move back under the earlier pick').toBe(feedbackBefore?.y);

      // keyboard: native arrow keys skip the locked option, so it is never checked
      await page.locator('.option-row').nth(second).locator('input').focus();
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(250);
        expect((await inputState(page))[first].checked, `${key} never selects the locked option`).toBe(false);
      }
    });

    test('the lock belongs to the attempt: a reload starts the question with nothing locked', async ({ page }) => {
      const { wrong } = await reachSingleAnswer(page);
      await page.locator('.option-row').nth(wrong[0]).click();
      await page.waitForTimeout(1_000);
      await page.locator('.option-row').nth(wrong[1]).click();
      await page.waitForTimeout(1_200);
      expect((await inputState(page))[wrong[0]].disabled).toBe(true);

      // The lock lives in memory for the current attempt (it is also cleared on a question change and on Restart; Restart was checked by hand).
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
      const afterReload = await inputState(page);
      expect(afterReload.every((s) => !s.disabled || s.checked === false)).toBe(true);
    });
  });
}
