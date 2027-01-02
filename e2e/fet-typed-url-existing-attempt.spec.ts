import { test, expect, type Page } from '@playwright/test';
import { HEADING, NEXT_BTN, answerQuestionCorrectly, correctRowsForHeading, diQuiz, startQuizViaUi, tsQuiz, waitForQuestionReady } from './helpers';

/**
 * A typed / pasted URL (a full page load of type `navigate`) inside an attempt that is still in progress in this tab restores the answered state like a reload
 * (TODO #80) and now also the explanation of a question that was answered correctly, exactly as Previous and a reload show it. The November 22 rule (a direct
 * entry opens on the question text) still applies to everything else: a fresh tab, a question that was not answered correctly, an unanswered question.
 */
const FET = /correct because/i;
const heading = (page: Page): Promise<string> => page.locator(HEADING).first().innerText();

async function openTyped(page: Page, url: string): Promise<string[]> {
  const checks: string[] = [];
  page.on('request', (r) => {
    if (/\/check/.test(r.url())) checks.push(r.url());
  });
  await page.goto(url);
  await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(1500); // the restore has nothing to wait for but the first render: this is the settle used by the other typed-URL specs
  return checks;
}

test('THE BUG: answer Q1 correctly, go to Q2, type the Q1 URL: the explanation is shown, as after Previous, with no verdict request', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  await answerQuestionCorrectly(page, tsQuiz, 1);
  await expect(page.locator(HEADING).first()).toHaveText(FET);
  const q1 = page.url();
  await page.locator(NEXT_BTN).click();
  await expect(page).toHaveURL(/\/2$/);
  const checks = await openTyped(page, q1);
  await expect(page.locator(HEADING).first(), 'a typed URL to a correctly answered question of the attempt in progress').toHaveText(FET);
  expect(checks, 'restoring the explanation makes no verdict request').toEqual([]);
  // the restored state is intact: the correct option is locked in, Next is available
  await expect(page.locator(NEXT_BTN)).toBeEnabled();
});

// Non-adjacent backward URL navigation (reported after the first fix): the restore must depend on the TARGET question's own stored verdict, not on the question visited last.
for (const target of [1, 2, 3]) {
  test(`answer Q1, Q2 and Q3 correctly, stand on Q4, type the URL of Q${target}: its explanation is shown (no verdict request)`, async ({ page }) => {
    await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
    for (let q = 1; q <= 3; q++) {
      await answerQuestionCorrectly(page, tsQuiz, q);
      await page.locator(NEXT_BTN).click();
      await expect(page).toHaveURL(new RegExp(`/${q + 1}$`));
    }
    await waitForQuestionReady(page, tsQuiz, 4);
    const checks = await openTyped(page, page.url().replace(/\/4$/, `/${target}`));
    await expect(page.locator(HEADING).first(), `Q${target} reached by a typed URL from Q4`).toHaveText(FET);
    expect(checks, 'restoring the explanation makes no verdict request').toEqual([]);
  });
}

test('Q2 to Q1 by a typed URL shows the explanation of Q1', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  await answerQuestionCorrectly(page, tsQuiz, 1);
  await page.locator(NEXT_BTN).click();
  await expect(page).toHaveURL(/\/2$/);
  await waitForQuestionReady(page, tsQuiz, 2);
  await openTyped(page, page.url().replace(/\/2$/, '/1'));
  await expect(page.locator(HEADING).first()).toHaveText(FET);
});

test('wrong first, then correct: the typed URL shows the explanation too', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  const rows = page.locator('.option-row');
  await waitForQuestionReady(page, tsQuiz, 1);
  const correct = await correctRowsForHeading(rows, tsQuiz, await heading(page));
  const wrong = [...Array(await rows.count()).keys()].find((i) => !correct.includes(i))!;
  await rows.nth(wrong).click();
  await expect(rows.nth(wrong)).toHaveClass(/incorrect-option/);
  await expect(page.locator(HEADING).first(), 'a wrong pick keeps the question text').not.toHaveText(FET);
  await rows.nth(correct[0]).click();
  await expect(page.locator(HEADING).first()).toHaveText(FET);
  const q1 = page.url();
  await page.locator(NEXT_BTN).click();
  await expect(page).toHaveURL(/\/2$/);
  await openTyped(page, q1);
  await expect(page.locator(HEADING).first()).toHaveText(FET);
});

test('a completed multi-answer question: the typed URL shows the explanation', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-gadgets', /fixture gadgets/i);
  const rows = page.locator('.option-row');
  await rows.first().waitFor({ state: 'visible', timeout: 20_000 });
  await rows.nth(0).click(); // Q1 (any pick resolves it)
  await expect(page.locator(NEXT_BTN)).toBeEnabled();
  await page.locator(NEXT_BTN).click();
  await expect(page).toHaveURL(/\/2$/);
  await answerQuestionCorrectly(page, diQuiz, 2); // Q2 is the multi-answer question: every correct option
  await expect(page.locator(HEADING).first()).toHaveText(FET);
  const q2 = page.url();
  await page.locator(NEXT_BTN).click();
  await expect(page).toHaveURL(/\/3$/);
  await openTyped(page, q2);
  await expect(page.locator(HEADING).first()).toHaveText(FET);
});

test('NOT restored: a partly answered multi-answer question still opens on the question text', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-gadgets', /fixture gadgets/i);
  const rows = page.locator('.option-row');
  await rows.first().waitFor({ state: 'visible', timeout: 20_000 });
  await rows.nth(0).click();
  await page.locator(NEXT_BTN).click();
  await expect(page).toHaveURL(/\/2$/);
  const { heading: h2 } = await waitForQuestionReady(page, diQuiz, 2);
  const corrects = await correctRowsForHeading(rows, diQuiz, h2);
  await rows.nth(corrects[0]).click(); // only ONE of the two correct options
  await expect(rows.nth(corrects[0])).toHaveClass(/correct-option/);
  const q2 = page.url();
  await openTyped(page, q2);
  await expect(page.locator(HEADING).first(), 'partial multi-answer').not.toHaveText(FET);
});

test('NOT restored: an unanswered question opens on the question text, with nothing selected', async ({ page }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  await answerQuestionCorrectly(page, tsQuiz, 1);
  await page.locator(NEXT_BTN).click();
  await expect(page).toHaveURL(/\/2$/);
  await waitForQuestionReady(page, tsQuiz, 2);
  await openTyped(page, page.url());
  await expect(page.locator(HEADING).first()).not.toHaveText(FET);
  await expect(page.locator('.option-row.selected-option, .option-row.correct-option, .option-row.incorrect-option')).toHaveCount(0);
});

test('NOT restored: a fresh tab (no attempt in progress there) opens the same answered question on the question text', async ({ page, context }) => {
  await startQuizViaUi(page, 'fixture-widgets', /fixture widgets/i);
  await answerQuestionCorrectly(page, tsQuiz, 1);
  await expect(page.locator(HEADING).first()).toHaveText(FET);
  const q1 = page.url();
  const fresh = await context.newPage(); // its own sessionStorage: no progression record, so a fresh start
  await fresh.goto(q1);
  await fresh.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
  await fresh.waitForTimeout(1500);
  await expect(fresh.locator(HEADING).first(), 'a fresh tab opens on the question text (the November 22 rule for entries with no attempt in progress)').not.toHaveText(FET);
});
