import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { API_BASE_URL } from '@core/tokens/api-base-url.token';
import { TopicQuizAttemptService } from './topic-quiz-attempt.service';

/**
 * A page REFRESH must not buy a question a new 30 seconds.
 *
 * The question receipt and its deadline used to live in memory only, so a refresh asked the (stateless) server for a NEW receipt and an unanswered or partially
 * answered question restarted at 0:30. The signed receipt carries its own deadline and `/check` authorizes from it alone, so it is kept in THIS TAB's session
 * storage, bound to the quiz and the ACTIVE attempt, and replayed after a refresh. Never localStorage; the server still decides expiry.
 */

const BASE = 'https://api.test/api';
const QUIZ = 'dependency-injection-advanced';
const OTHER_QUIZ = 'typescript';
const QUESTION = 'Which of these provide a value?';
const ATTEMPT = 'attempt-A';

/** A receipt shaped like the server's: readable base64url JSON + '.' + signature (the client never verifies the signature). */
function receiptFor(quizId: string, questionText: string, tag = 'r'): string {
  const payload = btoa(JSON.stringify({ v: 1, quizId, questionText, startedAt: 1, expiresAt: 30001, tag }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${payload}.sig`;
}

function startService(): { service: TopicQuizAttemptService; http: HttpTestingController } {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: BASE }]
  });
  return { service: TestBed.inject(TopicQuizAttemptService), http: TestBed.inject(HttpTestingController) };
}

function grantAttempt(http: HttpTestingController, quizId = QUIZ): void {
  http.expectOne(`${BASE}/quizzes/${quizId}/attempts`).flush({ attemptReceipt: 'attempt-receipt' });
}

function grantStart(http: HttpTestingController, quizId: string, questionText: string, receipt: string): void {
  grantAttempt(http, quizId);
  http.expectOne(`${BASE}/quizzes/${quizId}/questions/start`).flush({
    quizId, questionText, durationSeconds: 30, startedAt: 1000, expiresAt: 31000, questionReceipt: receipt
  });
}

describe('TopicQuizAttemptService: a refresh keeps the original question deadline', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    sessionStorage.setItem('currentAttemptId', ATTEMPT);
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2027-01-02T10:00:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
    sessionStorage.clear();
    localStorage.clear();
  });

  function firstLoad(receipt = receiptFor(QUIZ, QUESTION)): number {
    const first = startService();
    let original = 0;
    first.service.startQuestion(QUIZ, QUESTION).subscribe((t) => (original = t.deadlineMs));
    grantStart(first.http, QUIZ, QUESTION, receipt);
    return original;
  }

  it('after a refresh the question keeps its ORIGINAL deadline: no new /questions/start, the seconds spent refreshing count', () => {
    const original = firstLoad();
    expect(original).toBe(Date.now() + 30000);

    jest.setSystemTime(Date.now() + 12000); // the player picks one option, then refreshes
    const second = startService();
    let restored = 0;
    second.service.startQuestion(QUIZ, QUESTION).subscribe((t) => (restored = t.deadlineMs));
    grantAttempt(second.http); // an attempt receipt is still requested, but NO /questions/start
    second.http.expectNone(`${BASE}/quizzes/${QUIZ}/questions/start`);

    expect(restored).toBe(original);
    expect(restored - Date.now()).toBe(18000);
    expect(second.service.issuedDeadline(QUIZ, QUESTION)).toBe(original);
  });

  it('repeated refreshes keep the SAME deadline every time', () => {
    const original = firstLoad();
    for (let i = 0; i < 3; i++) {
      jest.setSystemTime(Date.now() + 4000);
      const s = startService();
      let d = 0;
      s.service.startQuestion(QUIZ, QUESTION).subscribe((t) => (d = t.deadlineMs));
      grantAttempt(s.http);
      s.http.expectNone(`${BASE}/quizzes/${QUIZ}/questions/start`);
      expect(d).toBe(original);
    }
  });

  it('the replayed receipt is the one sent with /check (the server checks the original signed deadline)', () => {
    const r = receiptFor(QUIZ, QUESTION, 'orig');
    firstLoad(r);
    const second = startService();
    let header = '';
    second.service
      .withQuestionReceipt(QUIZ, QUESTION, (h) => {
        header = h['X-Question-Receipt'];
        return [] as unknown as never;
      })
      .subscribe({ error: () => undefined });
    grantAttempt(second.http);
    expect(header).toBe(r);
  });

  it('a refresh AFTER the deadline keeps the past deadline (expired on arrival), never a new 30 seconds', () => {
    firstLoad();
    jest.setSystemTime(Date.now() + 45000);
    const second = startService();
    let restored = 0;
    second.service.startQuestion(QUIZ, QUESTION).subscribe((t) => (restored = t.deadlineMs));
    grantAttempt(second.http);
    expect(restored).toBeLessThan(Date.now());
  });

  it('receipts are kept in sessionStorage only, never in localStorage', () => {
    firstLoad();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.getItem(`topicQuizQuestionReceipts:v1:${QUIZ}`)).not.toBeNull();
  });

  it('cross-quiz isolation: another quiz never replays this quiz\'s receipt', () => {
    firstLoad();
    const s = startService();
    s.service.startQuestion(OTHER_QUIZ, QUESTION).subscribe();
    grantStart(s.http, OTHER_QUIZ, QUESTION, receiptFor(OTHER_QUIZ, QUESTION, 'other'));
  });

  it('a different question of the same quiz starts its own receipt', () => {
    firstLoad();
    const s = startService();
    s.service.startQuestion(QUIZ, 'Another question').subscribe();
    grantStart(s.http, QUIZ, 'Another question', receiptFor(QUIZ, 'Another question'));
  });

  it('stale: a NEW attempt (another attempt id) never replays the previous attempt\'s receipt', () => {
    firstLoad();
    sessionStorage.setItem('currentAttemptId', 'attempt-B');
    const s = startService();
    s.service.startQuestion(QUIZ, QUESTION).subscribe();
    grantStart(s.http, QUIZ, QUESTION, receiptFor(QUIZ, QUESTION, 'fresh'));
  });

  it('no active attempt: nothing is kept and nothing is replayed', () => {
    sessionStorage.removeItem('currentAttemptId');
    firstLoad();
    expect(sessionStorage.getItem(`topicQuizQuestionReceipts:v1:${QUIZ}`)).toBeNull();
  });

  it('mismatched: a kept receipt that names another question or quiz is ignored', () => {
    sessionStorage.setItem(
      `topicQuizQuestionReceipts:v1:${QUIZ}`,
      JSON.stringify({
        attemptId: ATTEMPT,
        questions: { [QUESTION.toLowerCase()]: { receipt: receiptFor(OTHER_QUIZ, 'Something else'), deadlineMs: Date.now() + 10000 } }
      })
    );
    const s = startService();
    s.service.startQuestion(QUIZ, QUESTION).subscribe();
    grantStart(s.http, QUIZ, QUESTION, receiptFor(QUIZ, QUESTION));
  });

  it('damaged or implausible entries are ignored (a new receipt is requested)', () => {
    sessionStorage.setItem(`topicQuizQuestionReceipts:v1:${QUIZ}`, '{"not json');
    const a = startService();
    a.service.startQuestion(QUIZ, QUESTION).subscribe();
    grantStart(a.http, QUIZ, QUESTION, receiptFor(QUIZ, QUESTION));

    sessionStorage.setItem(
      `topicQuizQuestionReceipts:v1:${QUIZ}`,
      JSON.stringify({ attemptId: ATTEMPT, questions: { [QUESTION.toLowerCase()]: { receipt: receiptFor(QUIZ, QUESTION), deadlineMs: Date.now() + 3_600_000 } } })
    );
    const b = startService();
    b.service.startQuestion(QUIZ, QUESTION).subscribe();
    grantStart(b.http, QUIZ, QUESTION, receiptFor(QUIZ, QUESTION, 'again'));
  });

  it('unavailable storage: the question simply starts again, nothing throws', () => {
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const s = startService();
    s.service.startQuestion(QUIZ, QUESTION).subscribe();
    grantStart(s.http, QUIZ, QUESTION, receiptFor(QUIZ, QUESTION));
    get.mockRestore();
    set.mockRestore();
  });

  it('a restart or a new attempt (clear) drops the kept receipts: the question starts a full new countdown', () => {
    const first = startService();
    first.service.startQuestion(QUIZ, QUESTION).subscribe();
    grantStart(first.http, QUIZ, QUESTION, receiptFor(QUIZ, QUESTION));
    first.service.clear();
    expect(sessionStorage.getItem(`topicQuizQuestionReceipts:v1:${QUIZ}`)).toBeNull();

    const second = startService();
    second.service.startQuestion(QUIZ, QUESTION).subscribe();
    grantStart(second.http, QUIZ, QUESTION, receiptFor(QUIZ, QUESTION, 'new'));
  });
});
