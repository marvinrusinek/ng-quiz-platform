import { test, expect, Page } from '@playwright/test';
import { startQuizViaUi } from './helpers';

/**
 * The quiz footer's progress percentage is ONE Narrator reading stop: the visible "(N% complete)" is hidden from assistive technology and
 * the group exposes a single text node with the same figure (IntroExposedTextDirective, the pattern of the Results score ring). A plain
 * span was not announced when arrowing through the footer.
 *
 * Browser-level assertions prove the MARKUP only (what is in the accessibility tree, and that the figure always matches the bar and the
 * visible text); whether Narrator speaks it needs a manual Narrator pass.
 */
async function read(page: Page) {
  return page.evaluate(() => {
    const group = document.querySelector('.progress-inline') as HTMLElement;
    const visible = group.querySelector('[data-intro-visible]') as HTMLElement;
    const exposed = group.querySelector('.intro-exposed-text') as HTMLElement;
    const hiddenFromAt = (el: Element) => {
      for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
        if (e.getAttribute('aria-hidden') === 'true') return true;
      }
      return false;
    };
    return {
      role: group.getAttribute('role'),
      visibleText: (visible.textContent ?? '').replace(/\s+/g, ' ').trim(),
      visibleHidden: hiddenFromAt(visible),
      exposedText: exposed.textContent ?? '',
      exposedHidden: hiddenFromAt(exposed),
      bar: document.querySelector('.quiz-progress')!.getAttribute('aria-valuenow')
    };
  });
}

const figure = (s: string) => (s.match(/\d+/) ?? [''])[0];

test.describe('quiz footer progress percentage is one exposed text node', () => {
  test('the figure is exposed once, hidden duplicate, and always equals the visible text and the bar', async ({ page }) => {
    await startQuizViaUi(page, 'fixture-doohickeys', /fixture doohickeys/i);
    await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });

    const first = await read(page);
    expect(first.role).toBe('group');
    expect(first.visibleHidden, 'the visible "(N% complete)" is hidden from assistive technology').toBe(true);
    expect(first.exposedHidden, 'the exposed node is in the accessibility tree').toBe(false);
    expect(first.exposedText).toMatch(/^\d+% complete$/);
    expect(figure(first.exposedText)).toBe(figure(first.visibleText));
    expect(figure(first.exposedText)).toBe(first.bar);

    // An answer moves the percentage; the three must still agree (auto-retrying, no fixed wait).
    await page.locator('.option-row').first().click();
    await expect
      .poll(async () => {
        const s = await read(page);
        return figure(s.exposedText) === figure(s.visibleText) && figure(s.exposedText) === s.bar && Number(s.bar) > 0;
      })
      .toBe(true);
  });

  test('the footer row exposes the sentence in the accessibility tree and not the parenthesised copy', async ({ page }) => {
    await startQuizViaUi(page, 'fixture-doohickeys', /fixture doohickeys/i);
    await page.locator('.option-row').first().waitFor({ state: 'visible', timeout: 20_000 });
    const tree = await page.locator('.footer-row-2').ariaSnapshot();
    expect(tree).toMatch(/group: \d+% complete/);
    expect(tree).not.toContain('(');
  });
});
