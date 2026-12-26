import { DestroyRef, effect, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';

import { topicQuizDocumentTitle } from '@shared/utils/topic-quiz-document-title';

/**
 * Titles the browser tab for a Topic Quiz in progress, and puts the previous title back when the caller is destroyed.
 *
 * Call it once, in an injection context (a constructor). `milestone` is read inside an effect, so a genuine quiz-to-quiz change updates the
 * title rather than leaving a stale one. The milestone is the public catalog name already shown on the Introduction page and the Quiz Selection
 * tile (read from the root-singleton selected-quiz signal, so no extra network call); it can never expose an answer or explanation.
 * Only the title that was genuinely there before THIS caller first changed it is restored; nothing is restored if it never changed it.
 */
export function trackQuizDocumentTitle(milestone: () => string | undefined): void {
  const documentTitle = inject(Title);
  let originalTitle: string | null = null;

  effect(() => {
    const name = milestone();
    if (!name) return;
    const next = topicQuizDocumentTitle(name);
    if (documentTitle.getTitle() === next) return;
    if (originalTitle === null) originalTitle = documentTitle.getTitle();
    documentTitle.setTitle(next);
  });

  inject(DestroyRef).onDestroy(() => {
    if (originalTitle !== null) {
      documentTitle.setTitle(originalTitle);
      originalTitle = null;
    }
  });
}
