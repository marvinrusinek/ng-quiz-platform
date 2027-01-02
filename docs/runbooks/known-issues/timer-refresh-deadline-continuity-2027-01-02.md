# A refresh continues a question's original 30 second deadline (FIXED 2027-01-02, pending release)

## Symptom
Multi-answer question (Directives / Dependency Injection): let several seconds pass, select ONE correct option, refresh. The timer came back at 0:30 (measured 0:19 before, 0:29 after) while the pick, the "Select 2 more correct answers" guidance and the score were restored. The same happened to an unanswered question.

## Cause: pre-existing, not a regression
The Topic Quiz backend is stateless: `POST /questions/start` signs `{quizId, questionText, startedAt, expiresAt}` and remembers nothing. `TopicQuizAttemptService` kept the receipt and deadline in memory only, so a refresh asked for a NEW receipt and got a new 30 seconds. (A question that had already EXPIRED before the refresh was already handled: TODO #81.)

## Fix (Option A, owner-approved 2027-01-02)
`topic-quiz-attempt.service.ts` keeps each question's signed receipt and its local-clock deadline in THIS TAB's `sessionStorage` (key `topicQuizQuestionReceipts:v1:<quizId>`) and replays them after a refresh instead of calling `/questions/start`:
- never `localStorage`; one record per quiz, bound to the ACTIVE attempt id (`currentAttemptId`, which survives a refresh and changes with every new attempt), one entry per canonical question text; nothing is kept when there is no attempt id;
- an entry is ignored when it is damaged, belongs to another attempt, has a deadline implausibly far ahead (> 2 min), or its readable payload does not name this quiz and question; unavailable storage degrades to the old behaviour (a new receipt);
- dropped by `clear()` (every start, restart and reset), and when the attempt is finalized (Show Results);
- the server stays the authority: the replayed receipt carries its own signed deadline and `/check` still decides expiry against the server clock; receipts are never logged;
- the attempt receipt is still requested on load (the finalization proof needs it), exactly as before.
The existing invariant test "never writes the receipt to browser storage" is UNCHANGED and still passes: it runs with no active attempt id, where nothing is stored.

## Client-side attempt isolation is NOT server-side receipt binding
Two different things, easy to confuse:
- **Client-side attempt isolation (this fix):** the browser stores the kept receipts under the quiz id and the active `currentAttemptId` and refuses to replay them for another quiz, another attempt, or a question they do not name. It is a convenience and hygiene rule of the client (so a new attempt never inherits an old deadline). It is not a security control: the client can be edited by its user, and the stored entry is only as trustworthy as the tab.
- **Server-side receipt binding (unchanged, the only authority):** the signed question receipt is bound by the server to the QUIZ and the QUESTION (and carries its own deadline); it is NOT bound to an attempt (its payload has no attempt id). Only `/questions/start` requires an attempt receipt. `/check` verifies the signature, the quiz and the question, and decides expiry against the server clock.
So the attempt id in the browser key never reaches, and is never checked by, the server.

## What this does and does not do
It restores deadline CONTINUITY during normal use (refresh, typed URL, background tab, repeated refreshes). It does NOT prevent a deliberate new receipt: anyone can still call `POST /attempts` and `POST /questions/start` (no authentication, no server-side record) or clear the tab's storage. Preventing that needs server-side state (Option B: an idempotent per-attempt question start, a new table, Node AND Spring, a stable attempt id): deferred.

## Existing receipt limitations (recorded separately, unchanged by this fix)
- A receipt has NO maximum age: `verifyQuestionReceipt` never checks how old it is, so a receipt stays valid for `/check` indefinitely.
- No replay restriction: no nonce, no one-time use; the only throttle is the `/check` rate limiter.
- A question receipt is bound to the quiz and the question, NOT to an attempt (its payload has no attempt id); only `/questions/start` requires an attempt receipt.
- The readable payload is a capability, not a credential: holding it grants only what waiting out the question already grants (the reveal after its own deadline).
- Because the server keeps no record, it cannot tell a first start from a later one.

## Interview Mode
Unaffected: its timer is server-backed (sessions with `expires_at`, `remainingSeconds` on resume) and uses none of this.

## Tests
`topic-quiz-attempt-refresh.spec.ts` (jest: original deadline, repeated refreshes, replayed receipt on `/check`, refresh after the deadline, sessionStorage only, cross-quiz, another attempt, no attempt, mismatched, damaged/implausible, unavailable storage, clear) and `e2e/timer-refresh-deadline.spec.ts` (unanswered, partial multi-answer incl. completing it, typed URL, background tab, restart, storage location). Refresh after expiry stays covered by `answer-state-refresh.spec.ts`.
