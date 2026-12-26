import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { trackQuizDocumentTitle } from './quiz-document-title';
import { topicQuizDocumentTitle } from '@shared/utils/topic-quiz-document-title';

/** The browser tab is titled for a Topic Quiz in progress and the previous title is put back when the owner is destroyed. */
describe('trackQuizDocumentTitle', () => {
  const ORIGINAL = 'Angular Quiz Platform';
  let milestone: ReturnType<typeof signal<string | undefined>>;
  let env: EnvironmentInjector;
  let destroyed = false;
  const destroyOwner = (): void => {
    if (!destroyed) env.destroy();
    destroyed = true;
  };

  beforeEach(() => {
    document.title = ORIGINAL;
    destroyed = false;
    milestone = signal<string | undefined>(undefined);
    env = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    runInInjectionContext(env, () => trackQuizDocumentTitle(() => milestone()));
  });

  afterEach(() => {
    destroyOwner();
    document.title = ORIGINAL;
  });

  it('never touches the title while no milestone is known (for example a deep link before the quiz resolves)', () => {
    TestBed.tick();
    expect(document.title).toBe(ORIGINAL);
  });

  it('titles the tab once the milestone is known', () => {
    milestone.set('Angular');
    TestBed.tick();
    expect(document.title).toBe(topicQuizDocumentTitle('Angular'));
  });

  it('follows a quiz-to-quiz change within the same owner', () => {
    milestone.set('Angular');
    TestBed.tick();
    milestone.set('TypeScript');
    TestBed.tick();
    expect(document.title).toBe(topicQuizDocumentTitle('TypeScript'));
  });

  it('puts back the title that was there BEFORE the owner first changed it, not an intermediate quiz title', () => {
    milestone.set('Angular');
    TestBed.tick();
    milestone.set('TypeScript');
    TestBed.tick();

    destroyOwner();

    expect(document.title).toBe(ORIGINAL);
  });

  it('restores nothing when it never changed the title', () => {
    document.title = 'Something else';
    destroyOwner();
    expect(document.title).toBe('Something else');
  });
});
