import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Timer-expiry explanation, Narrator contract (Topic Quiz).
 *
 * The question heading must never be a live region (its role changing at expiry made Narrator read Option 1 after the
 * explanation), and the explanation must be ONE reading stop in ONE rectangle, not one per wrapped line: the visible heading is
 * hidden from assistive technology and a single exposed text node (the verified exposed-text pattern) carries the same text.
 */
describe('quiz.component.html: the timer-expiry explanation is one exposed text node', () => {
  const dir = join(
    process.cwd(),
    'src/app/features/topic-quiz/session/pages/quiz'
  );
  const html = readFileSync(join(dir, 'quiz.component.html'), 'utf8');
  const ts = readFileSync(join(dir, 'progression-view.ts'), 'utf8');
  const heading = /<h3\s[^>]*#qText[\s\S]*?><\/h3>/.exec(html)![0];

  it('the heading has no role, aria-live or aria-atomic binding of any kind', () => {
    expect(heading).not.toMatch(/role|aria-live|aria-atomic/);
  });

  it('while the explanation is live, the visible heading is aria-hidden and marked as the visible copy', () => {
    expect(heading).toContain(
      `[attr.aria-hidden]="timeoutExplanationSpoken() ? 'true' : null"`
    );
    expect(heading).toContain(
      `[attr.data-intro-visible]="timeoutExplanationSpoken() ? '' : null"`
    );
    expect(heading).toContain('data-intro-font-ref');
    expect(heading).toContain('tabindex="-1"'); // still a programmatic target, never a Tab stop
  });

  it('exactly one exposed text node carries the explanation, right after the heading, only while it is live', () => {
    // Exactly one exposed node is bound to the explanation. The only other exposed node on the page is the footer progress percentage.
    expect(html.match(/\[aqpIntroExposedText\]="spoken"/g)).toHaveLength(1);
    expect(html.match(/aqpIntroExposedText/g)).toHaveLength(2);
    expect(html).toContain(`[aqpIntroExposedText]="progress + '% complete'"`);
    expect(html).toMatch(
      /<\/h3>[\s\S]*?@if \(timeoutExplanationSpoken\(\); as spoken\) \{\s*<span \[aqpIntroExposedText\]="spoken" exposedTextMode="cover"><\/span>/
    );
  });

  it("the spoken text is limited to a LIVE expiry of the CURRENT question (never a stale or previous question's)", () => {
    // The derivation lives in the progression view model (progression-view.ts); the component only exposes it under the same name.
    const block =
      /const timeoutExplanationSpoken = computed<string>\(\(\) => \{[\s\S]*?\}\);/.exec(
        ts
      )![0];
    expect(block).toContain('explanation.index === d.currentQuestionIndex()');
    expect(block).toContain('liveTimerExpiry()');
    expect(
      readFileSync(join(dir, 'quiz.component.ts'), 'utf8')
    ).toContain(
      'readonly timeoutExplanationSpoken = this.progression.timeoutExplanationSpoken;'
    );
  });
});
