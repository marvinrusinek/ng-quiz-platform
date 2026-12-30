# Topic Quiz: the Narrator rectangle is misplaced after consecutive incorrect selections (OPEN, 2026-12-27)

**Status: outstanding accessibility issue, no code workaround shipped.** Reproduced in **Chrome and Microsoft Edge** with Windows Narrator. It **predates** the 2026-12-27 refactoring (QuizService, QuizDotStatusService, QuizComponent).

## Reproduction (Windows Narrator, Scan Mode, Topic Quiz Q1)

1. Down Arrow to an incorrect option, press **Space** to select it. The rectangle correctly surrounds the option.
2. Down Arrow to another incorrect option **below** the first, press **Space**. The rectangle appears directly **beneath** that option instead of around it.
3. Repeat for a third incorrect option: the same misplaced rectangle.

Only the second and later picks that are *below* the previous pick are affected. Picks above the previous one, and the first pick, are correct.

## What actually happens (DOM focus versus Narrator's cursor)

- **Down Arrow moves only Narrator's reading cursor.** DOM focus does not move and Chrome raises no UI Automation focus event.
- **Space does the work.** Narrator performs the control's default action; Chrome then **focuses the radio first** (a UIA FOCUS event), and only afterwards performs the click that selects it. The page's selection handler then removes the feedback box under the previously picked option and shows the new one, so every option below the old box slides **up** by the height of one feedback box.
- DOM behaviour is correct throughout: the right radio holds focus, the right radio is checked, the old box is removed and the new box appears under the selected option. The announcement (`ariaNotify`) is spoken once.

## UI Automation measurements (Chrome, passive recorder, screen px, 138 px = one feedback box)

Recorder: `a11y-patches/uia-bounds/Bounds.cs` (read-only; subscribes to UIA focus and selection events and polls each radio's `BoundingRectangle` every ~30 ms). Raw log: `a11y-patches/uia-bounds/run-repro-2026-12-27.log`.

| Step | Event | Option's UIA rectangle (y) |
|---|---|---|
| Space on option 2 (first pick) | FOCUS radio 2 | 1307, correct and never moves (options 3, 4 move down 138 when the box appears) |
| Space on option 3 (second pick) | FOCUS radio 3 (t = 0) | **1665 (stale)**: option 3 is still pushed down by the box under option 2 |
| | bounds change (t + 50 ms) | 1665 to **1527** (old box removed) |
| | second FOCUS radio 3 (t + 333 ms) | **1527 (correct)** |
| Space on option 4 (third pick) | FOCUS radio 4 (t = 0) | **1885 (stale)** |
| | bounds change (t + 44 ms) | 1885 to **1747** |
| | second FOCUS radio 4 (t + 355 ms) | **1747 (correct)** |

## Conclusion

- **Chrome publishes the corrected bounds within about 50 ms** of the layout shift, and re-raises a focus event with the correct rectangle about 330 to 355 ms later.
- The **first** focus event, raised when Chrome focuses the radio before the click, carries the **pre-shift** position (exactly one feedback-box height too low). Narrator draws its rectangle from that, and **does not redraw** on the later bounds change or the repeated focus event for the same element. The misplaced rectangle is therefore Narrator retaining an outdated rectangle, triggered by a layout shift that follows the focus by about 50 ms.
- The page cannot change the order Chrome uses for Narrator's default action (focus, then click), and a selection by Space on an already-focused option shifts the layout after focus by definition.

## Diagnostics and alternatives tried (all rejected or inconclusive)

- **Reserved spacers: worked.** Keeping an invisible spacer of the old box's height under every previously picked option made the picked option never move, and Narrator's rectangle was correct on consecutive picks (single and multi-answer). **Rejected visually**: blank gaps accumulate under previously selected options (60 px each, up to three on a four-option question).
- **One shared feedback area under all options (reserved height): worked** (no option moved after the first pick) but **rejected**: feedback must stay directly beneath the selected option.
- **Synchronous anchor clearing: no-op.** The old anchor is already cleared in the same task as the selection; the stale bounds come from the focus event preceding that task, not from an asynchronous hop.
- **Predictive ArrowDown handler: not applicable and not implemented.** Down Arrow never moves DOM focus in this flow.
- **Suppressing the automatic Next focus** was only a diagnostic for the announcement (the focus transfer was cutting off the end of the message); it is unrelated to the rectangle and was removed again.
- A `focusin`-triggered collapse of the old box was considered and **not implemented**: focus alone is not a selection, so it would remove feedback when focus merely moves.

## Why it predates today's refactoring

- The feedback markup and styles (`shared-option.component.html` / `.scss`, `feedback/`) have not changed since **2026-12-05** (the `play` to `session` rename); `feedback-below-option` was introduced before that.
- The only 2026-12-27 commits that touch these directories (`0065fa91`, `c068cec8`) change which verdict helper is called, not the layout or the feedback anchor logic.
- The same 577 to 522 px layout jump (the picked option sliding up by one feedback box on a second incorrect pick) was measured on the build deployed from `4d1a4056`, which has none of this session's accessibility changes.

## What was kept (announcement improvements, uncommitted at the time of writing)

- **Correct, completed answer:** `ariaNotify` carries feedback, then the explanation (FET), then the visible completion guidance ("Please click the Next button to continue." / "Please click the Show Results button."), as ONE message, at **high priority**; the automatic focus hand-off to Next, the pulse and the user-moved-focus guard are unchanged. Incorrect and partial ("select N more") feedback keep normal priority.
- **Redundant reading stop removed:** the inline feedback box (`div.feedback-below-option`) is `aria-hidden="true"`. It is the same text that is announced through `ariaNotify` or the live region, so Down Arrow no longer stops on it between options. The feedback stays visible, directly beneath the selected option.
- Tests: `compose-answer-announcement.spec.ts`, `answer-announcement-coordinator.service.spec.ts` (priority), `e2e/a11y-topic-quiz-live-regions.spec.ts` (guidance spoken last, once, in both announcer modes).

## Open questions / not yet verified

- Narrator confirmation of the correct-answer sequence (feedback, FET, selection message, Next Question) with the high priority and the automatic Next focus together.
- A separate, older observation: after a wrong pick followed by the correct one, `ariaNotify` is called three times (two short "You're right!" messages and the full one). The deployed build does the same.

## If this is revisited

The only options that keep the rectangle correct change the layout (reserved space under previously picked options, or one reserved feedback area under all options); both were rejected above. A real fix would need Narrator to redraw after a bounds change or a repeated focus event, or Chrome to focus after the page's selection handler has run.

## Additional diagnostics, 2026-12-28 (all negative; none changes the rectangle)

Each was run against the real TypeScript Quiz, Q1, with Narrator Scan Mode, Down Arrow then Space on consecutive incorrect options, and removed afterwards.

- **Suppressing the incorrect-answer `ariaNotify`**: rectangle still misplaced. The announcement's timing is not the cause.
- **Locking mode**: the selected incorrect radio is NOT natively disabled and has no `aria-disabled` today, and its `mat-radio-button` and `input` are the same DOM nodes before and after the pick (no node replacement). Adding `aria-disabled="true"` to the selected incorrect input (UIA `IsEnabled=false`, focus and layout unchanged): rectangle still misplaced. Native `disabled` was measured only headless and is unusable anyway (Chrome drops focus to `<body>`, ArrowDown stops working).
- **`pointer-events` override** (DevTools CSS, `.incorrect-option` rows back to `auto`): rectangle still misplaced. It also re-opened mouse re-submission of a locked option (see `topic-quiz-reselect-locked-incorrect-option.md`).
- **Native-radio pattern (as in InterviewOptionsComponent)**: not feasible as a narrow diagnostic. The group and form value depend on `@ContentChildren(MatRadioButton)`; about 53 SCSS lines target Material markup (`mat-radio-button`, `mdc-radio`, `mdc-form-field`); `aqpHighlightOption` is applied to the Material host. A native branch would be a rewrite of the option rendering, not a diagnostic.
- **Structure comparison (Chromium accessibility tree)**: Topic Quiz option = `radiogroup > (ignored) > (ignored) > generic[mat-radio-button] > LabelText > (ignored) > radio`, input stretched over the row (610x54 inside a 614x58 row, `position:absolute; opacity:0`). Interview/Weak Areas = a native `input` inside a `label`, also stretched over the row (`_option-list.scss`); UIA bounds equal the row in both. Equivalent for Narrator's purposes.
- **Precedent** (`interview-fullscreen-save-status-layout.md`, commit `9d69a537`): Interview full-screen had the SAME symptom class. The "Saving…" line shifted every option by 19.8px at selection, Narrator drew its rectangle at the old position, and the cure (owner-verified) was reserving the line's height. Interview windowed and Weak Areas never shift the picked option, which is why they never showed the problem.
- **Renderer timing**: the page settles within one task (focus, click, change, Angular render, layout shift in about 17 ms, first painted frame already correct). The stale position is in what Chromium's accessibility layer exposes at the focus event.

The only approaches that corrected the rectangle (spacers, a shared feedback area, retained feedback under earlier picks) change layout and were rejected; the blur/focus refresh was tried and did not help in Narrator.

## Diagnostic 2026-12-29: collapse the previous feedback box on `focusin` (FAILED, no code change)

**Hypothesis.** Narrator draws its rectangle only from the FIRST UIA focus event for the element and ignores later bounds changes and repeated focus on the same element (consistent with the blur/focus refresh failing). If Narrator's Space is two separate UIA calls (SetFocus, then Select, about 50 ms apart), hiding the old box synchronously when the radio receives focus would put the picked option at its final position BEFORE Chrome publishes that first focus event.

**Layout part: confirmed headless.** With a page-side capturing `focusin` listener (never committed; `a11y-patches/narrator-focusin-diagnostic-snippet.js`) that hid every `.feedback-below-option` outside the focused row, the rows read `[346, 434, 522, 610]` from inside the focus event itself (versus `[346, 434, 577, 665]` before). After the click the picked option stayed at 522, the new box appeared under it, option 2 was locked and exactly one box remained (`a11y-patches/probe-focusin-collapse.js`).

**Narrator result: failed.** The owner pasted the snippet into the DevTools console of the TypeScript Quiz and repeated Down Arrow + Space on the first, second and third incorrect options. The second and third rectangles were still misplaced. The snippet was removed afterwards (a tab reload; nothing was ever in the repository).

**Recorder note.** The passive recorder (`uia-bounds/run-focusin-diag-2026-12-29.log`) was attached to a Chrome window whose active content was other pages: it reported 0 radio/checkbox elements throughout and holds no quiz data. The first-FOCUS bounds for this experiment were therefore NOT measured; the negative result rests on the owner's Narrator observation. A repeat with the recorder attached to the window that shows the quiz would show whether Chrome published the corrected bounds in the first FOCUS event (which would mean Narrator itself does not use it) or whether the first event still carried stale bounds (which would mean the focus event is built from cached, pre-update bounds).

**What this rules out.** Making the layout final at the moment of focus, from the page, does not correct the rectangle. Together with every earlier result, the only things that ever corrected it are changes that keep the picked option from moving at all (reserved space, a shared area, retained feedback), all rejected on visual grounds.

**Status: the Narrator rectangle TODO stays OPEN.** No workaround is shipped. Do not repeat the focusin collapse, spacer, retained-feedback or blur/focus experiments.
