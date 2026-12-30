/**
 * Is this page load an attempt that is STILL IN PROGRESS in this tab (so it restores like a refresh)? A pure function of the browser's navigation type and URL
 * plus two collaborators passed in, so it needs no DI. Extracted from SelectedOptionService.isExistingAttemptLoad, unchanged.
 *
 * TODO #80: a typed / pasted URL (or Back/Forward) is a full page load of type `navigate`, which the persistence layer treated as a FRESH start and wiped, so the
 * dots (and answers) of an attempt still in progress in this tab were lost. The attempt is identified by the EXISTING validated progression record (this quiz +
 * the current attempt id), read through QuizProgressionService. A fresh start (new tab, another quiz, Start/Restart, which clear the record or mint a new attempt
 * id) has no valid record, and a COMPLETED attempt (results reached) keeps its existing behaviour. The quiz id is parsed from the question route so it works under
 * any base href (localhost and the GitHub Pages sub-path alike). A reload is left to the existing reload handling.
 */
export function isExistingAttemptLoad(
  progression: { hasValidRecord(quizId: string): boolean },
  finalResults: { hasValidResultFor(quizId: string): boolean }
): boolean {
  try {
    const nav = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    const type = nav.length > 0 ? nav[0].type : '';
    if (type !== 'navigate' && type !== 'back_forward') return false;
    const match = /\/quiz\/question\/([^/?#]+)\/\d+/.exec(globalThis.location?.pathname ?? '');
    if (!match) return false;
    const quizId = decodeURIComponent(match[1]);
    if (!progression.hasValidRecord(quizId)) return false;
    return !finalResults.hasValidResultFor(quizId);
  } catch {
    return false;
  }
}
