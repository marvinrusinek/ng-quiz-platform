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

## Follow-up 2026-12-30 (architecture at 22b34c40; status: STILL OPEN, no application-side fix)

Same reproduction (TypeScript Quiz Q1, Scan Mode, Down Arrow then Space on consecutive incorrect options below one another). Nothing in the refactoring or the 22b34c40 release changed the feedback layout; the symptom is unchanged. Do not repeat anything listed above.

**New diagnostic: selection nudge (FAILED).** About 450 ms after a pick settles (after Chrome's corrected bounds and its second focus event), the document selection was changed with no focus change, no layout change and no new announcement: `caret` (collapse to the start of the picked option's label text) and `range` (select that text), with `none` as the control. Verified headless that layout, focus and the number of announcements were identical in all three modes. With Narrator (owner, Down Arrow through all three incorrect options): the rectangle stayed misplaced in every mode. A programmatic selection change does not make Narrator redraw. The diagnostic was removed (it lived only in `src/app/diagnostics/` plus a two-line import in `src/main.ts`, never committed).

**Measurements recap** (see the table above): Chromium exposes the corrected bounds about 50 ms after the shift and re-raises focus with the correct bounds about 350 ms later; Narrator does not redraw for either.

**Research.** No Chromium or Narrator bug report was found for a stale rectangle after a layout shift (the only near matches are Firefox bugs where UIA bounds are wrong, not stale). Narrator moves its Scan Mode caret with `ITextRangeProvider::Select` (Mozilla bug 1949920), but a page-initiated selection change did not make it redraw (above). Native UIA is the Chrome default since Chrome 138; the `UiAutomationProviderEnabled` policy can revert to the legacy provider through Chrome 146 and has not been tried. Reading Chromium's `AXPlatformNodeWin::NotifyAccessibilityEvent` shows UIA events are raised only through the Mojo-event-to-UIA mapping and only when a listener exists; the location-change mapping and `OnLocationChanges` could not be read, so whether Chromium raises ANY UIA event on a bounds change of a non-focused node is unconfirmed.

**Which side retains the stale rectangle?** The evidence points at Narrator: the corrected bounds are published and a second focus event with them arrives, and Narrator ignores both. What cannot be excluded without reading Chromium's location-change path is that Chromium raises no event Narrator listens to for a bounds change, so a client has nothing to act on. A draft upstream report for Microsoft and Chromium (steps, measurements, all failed diagnostics, asks) is in `Desktop\a11y-patches\upstream-bug-report-narrator-stale-rectangle-2026-12-30.md`.

**Cursor-arrival event log (2026-12-30, run by the owner; raw excerpt in `a11y-patches/narrator-arrival-log-2026-12-30.txt`).** A passive page-side log (window capture listeners for focusin, focusout, selectionchange, keydown, keyup, pointerdown, click, input, change, scroll) with the options' tops (CSS px) at each event, in the real TypeScript Quiz, Scan Mode, Down Arrow then Space on three consecutive incorrect options. Results:

| pick | tops at the first focus event | tops after the click | move of the picked option |
|---|---|---|---|
| option 2 (first) | 434 | 434 | none |
| option 3 (second) | 577 (stale) | 522 | up 55 px |
| option 4 (third) | 665 (stale) | 610 | up 55 px |

- **No DOM event at cursor arrival.** Between two picks (the Down Arrow to the next option and the wait before Space) the page received NOTHING: no focusin, selectionchange, keydown, pointer event or scroll. Narrator consumes the arrow keys and its Scan Mode cursor movement is invisible to the page.
- **At Space the sequence is:** focusout of the previous radio and focusin of the new radio 2-3 ms apart, then pointerdown and click 24-27 ms after the focusin, then input and change; the layout shift follows. So the first focus event always precedes the click by about 25 ms.
- Narrator's Space reaches the page as pointerdown + click (a simulated click), after a focus change.

**What this settles.** (1) There is no application-side signal that Narrator's cursor has moved onto the next option, so the previous feedback box cannot be collapsed before Space; any collapse can only happen at the focus event (already tried and failed) or later. (2) Together with the earlier results (a layout that is already final at the focus event, ~25 ms before the click, still gives a misplaced rectangle; Chromium publishes the corrected bounds ~50 ms after the shift and re-raises focus ~350 ms later; blur/focus, selection changes and announcement changes do nothing) the best-supported reading is that Narrator draws its rectangle from the position at the moment its cursor LANDS on the element (about 3 s earlier in this capture, with the old box still in place) and does not redraw for any later bounds change, focus event or selection change. That is a Narrator behaviour (with, possibly, Chromium not raising a UIA event that announces the bounds change). The one inference not directly measured is the bounds carried by the first UIA focus event in the failed focusin experiment (the recorder was not attached then).

**Status: STILL OPEN as an upstream issue; no viable application-side fix remains** except layout changes that keep the picked option from moving (spacers, a shared reserved feedback area, retained feedback), all rejected. The temporary diagnostics (selection nudge, arrival logger) are removed. A detailed upstream report for Microsoft and Chromium is in `a11y-patches/upstream-bug-report-narrator-stale-rectangle-2026-12-30.md`. Do not repeat: spacers, retained or shared feedback, blur/refocus, focusin collapse, aria-disabled, pointer-events, announcement suppression, selection nudge, cursor-arrival logging.

## Investigation 2026-12-31 (architecture at 9edea387; status: STILL OPEN, no application-side fix, layout unchanged)

Browsers on the test machine: Chrome 159.0.8154.113, Edge 159.0.4402.78; no browser policies set. Same reproduction as above (TypeScript Quiz Q1, Scan Mode, Down Arrow then Space on consecutive incorrect options below each other).

- **Firefox: discontinued.** Narrator does not draw its rectangle around the quiz options in Firefox, so there is nothing to compare.
- **Legacy UIA provider (Chrome): INCONCLUSIVE.** An isolated Chrome instance (throw-away profile, no policy or registry change) was started with `--disable-features=UiaProvider` and the rectangle was still misplaced beneath the second and third incorrect picks. It could not be confirmed that Chrome 159 honours that switch (only the process command line was verified; a read-only UIA probe could not see page content without Narrator running), so a provider dependency is neither confirmed nor excluded. The binaries contain `IsUiaProviderEnabled` / `UiaProviderEnabled` (policy name as found in chrome.dll and msedge.dll). Edge could not be isolated (a separate `--user-data-dir` launch joined the running Edge), so it was not tested. Do not repeat without a way to read the active provider.
- **Angular Material structure:** a lab page (`a11y-patches/narrator-rect-lab.html`: plain native radio, Material-like markup, native radio with a stretched input) shows the same 59 px upward shift of the second pick in headless Chrome; the Narrator result on it was not reported. Interview mode (native radios) already showed the same symptom class (`9d69a537`), which points away from Angular Material.
- **Native radios inside the real quiz:** not feasible as a narrow diagnostic (see 2026-12-28); a proxy radio cannot change Chrome's focus-then-click order.
- **New idea, layout-only check (not shipped): timed collapse of the old feedback box.** Hiding each inline feedback box about 1.2 s after it appears (DevTools snippet `a11y-patches/narrator-timed-collapse-snippet.js`) makes the picked option not move when the next pick follows later than that (headless, live quiz: 0 px instead of 55 px; an immediate next pick still moves 55 px). The Narrator result was not reported, and the behaviour would change the visible feedback lifetime, so nothing was adopted.
- Upstream draft updated with these findings and browser versions: `a11y-patches/upstream-bug-report-narrator-stale-rectangle-2026-12-30.md` (not filed).

Temporary browser profiles and probe scripts from this investigation were removed; kept for reference: the lab page, the timed-collapse snippet and its headless validator, and `launch-provider-test.ps1`.

## Investigation 2027-01-02: Narrator's rectangle measured directly; scroll compensation tried and REJECTED (status: STILL OPEN)

Narrator's own highlight is a top-level window (class `HighlightCursorClass`, owned by Narrator.exe) and was read with GetWindowRect while synthesized keys drove Scan Mode in isolated Chrome and Edge windows (harness, logs and tables kept OUTSIDE the repository in `Desktop\a11y-patches\narrator-live-2027-01-02`). Measured facts:

- **Arrival is correct.** After Down Arrow the rectangle surrounds the option exactly (4 px outside its UI Automation bounds), for radio and checkbox, in Chrome and Edge.
- **The rectangle never redraws.** At Space on a second or third pick below the previous one, the option moves up by one feedback box (138 px = 55 css px). Chromium publishes the corrected bounds (before or just after the first focus event, depending on browser and control) and re-raises focus with them; the rectangle stays at the arrival position, 134 px below the option. Stale Chromium bounds are therefore NOT the cause; Narrator draws once at cursor arrival and does not redraw for a bounds change or a repeated focus event of the same element.
- **The rectangle is a static screen overlay:** a 1 px and a 40 px scroll did not move it while the option bounds moved by 100 px; only a cursor move (or focus moving to another element) redraws it.
- **Scroll compensation** (keep the picked option still ON SCREEN by scrolling by the shift) made the rectangle correct in every combination (Chrome and Edge, single and multi-answer, within 1 px) when the page had scroll room, and was implemented as a localhost demonstration. **The owner's manual test in a normal maximized Chrome window FAILED** (second and third incorrect selections still misplaced): a maximized window has no scroll room (scrollTop 0, page fits), so the only compensation available is none. **Rejected; the demonstration was removed.** Any scroll-based approach needs scrollTop >= one feedback box at the moment of the pick.
- **Separate observation (not investigated):** the first Down Arrow after the FIRST selection of a single-answer question did not move the cursor in the harness (two presses needed; one press after later selections).

Do not repeat: reserved spacers, retained or shared feedback, blur/refocus, focusin collapse, aria-disabled, pointer-events, announcement suppression, selection nudge, cursor-arrival logging, timed collapse, scroll compensation.

### Follow-up 2027-01-02: growing top spacer and page-side redraw triggers (status: STILL OPEN, upstream)

- **Top spacer above the question content** (a layout-level equivalent of scroll compensation that needs no scroll room): headless geometry was correct at maximized sizes (the picked option moved 0 px instead of -55 px), but a blank band of about 55 px appeared between the card header and the Score / Question / Timer row at every shifting pick, growing with each later pick. **Rejected** (blank bands, content displacement); never implemented in the product.
- **Page-side redraw triggers**, each applied about 0.7 s after Space on the second and third picks and restored afterwards, with Narrator's own highlight window measured against the option's published bounds: aria-busy on the options group, tabindex toggle, one-frame `visibility:hidden`, one-frame `content-visibility:hidden`, same-value ARIA rewrite. **None made Narrator redraw**: in every valid row the rectangle stayed exactly where it was. Layout, scroll position and keyboard focus were unchanged and every attribute was restored.
- **Partial coverage, disclosed:** only **17 of the 40 planned runs** (5 triggers x 2 browsers x 2 control types x 2 picks) produced valid highlight data. Narrator stopped repeatedly during the batch and the batch was stopped early. Valid: Chrome single-answer, all five triggers, both picks (10); Chrome multi-answer, second pick, aria-busy / tabindex / visibility (3); Edge single-answer, same-value ARIA, both picks (2); Edge multi-answer, aria-busy, both picks (2, one an outlier in which focus moved elsewhere during the run). Not covered: most Edge combinations and two Chrome multi-answer triggers. Speech (duplicates, interruptions) and visible flicker were not measurable.
- The measurements (Narrator's highlight window read directly; corrected UI Automation bounds published, sometimes before the first focus event; highlight static under scrolling) are in the upstream report draft for Microsoft and Chromium, kept outside the repository with the harness and raw logs (`Desktop\a11y-patches`: `upstream-bug-report-narrator-stale-rectangle-2026-12-30.md`, `narrator-live-2027-01-02`). It has **not been filed**.
- A separate, smaller finding (an extra reading stop on the options group after the first selection) is documented in `options-group-reading-stop-after-selection.md`.

**The Narrator rectangle TODO stays OPEN.** Do not repeat: reserved spacers, retained or shared feedback, blur/refocus, focusin collapse, aria-disabled, pointer-events, announcement suppression, selection nudge, timed collapse, scroll compensation, a top spacer, or the five page-side redraw triggers above.
