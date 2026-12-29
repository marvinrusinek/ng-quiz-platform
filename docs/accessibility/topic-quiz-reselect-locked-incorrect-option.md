# Topic Quiz: a locked incorrect option can be selected again with the keyboard (OPEN, found 2026-12-28)

**Status: FIXED locally (2026-12-28), awaiting Narrator verification and commit.** The original report follows. Separate from the Narrator rectangle issue (`narrator-rectangle-after-feedback-shift.md`). It predates the 2026-12-27 refactoring (the rule that protects the mouse path dates from the 2026-12-05 rename).

## What happens (TypeScript Quiz, Q1, single-answer)

1. Select incorrect option 2, then incorrect option 3. Option 2 is now "locked incorrect" (`locked-option incorrect-option`, red) and option 3 is the selection.
2. Press **ArrowUp** (or Shift+Tab / Down Arrow in Scan Mode followed by Space) onto the locked option 2.

Result (headless, real Material radios): the native radio group moves the selection to option 2 (`checked` is option 2) and the app **announces "Not this one, try again!" again**, as if it had been submitted a second time. The JavaScript guard (`lockedIncorrectOptionIds`) does not stop it.

## Why the mouse is protected and the keyboard is not

- `.incorrect-option { pointer-events: none !important }` (`option-item.component.scss`) is inherited by the option's input, label and ripple span, so a mouse click on a locked incorrect option never arrives. That is the only protection.
- Nothing is natively disabled (`disabled=false`, no `aria-disabled`, `tabindex=0`) on a wrong pick: single-answer disables the other options only after a CORRECT pick (`isSingleAnswerOptionDisabled`). A keyboard user can therefore focus and select a locked option; the browser's radio group does it natively.
- Verified: removing the `pointer-events` rule (DevTools override) makes mouse re-clicks behave like the keyboard path (re-selected and re-announced). So the guard is the CSS rule, not the logic.

## Not verified

- Whether the second submission changes the score, the verdict state, the dot colour or the `/check` traffic (only the selection and the announcement were observed).
- Multi-answer questions (checkboxes toggle rather than group-select, so the behaviour will differ).

## Constraints for any fix

- Native `disabled` on the selected/locked radio is not usable: disabling the focused radio makes Chrome drop focus to `<body>` and ArrowDown stops working (measured).
- Preserve native radio keyboard behaviour (arrows move and select; Tab leaves the group) and do not change option dimensions, spacing or feedback placement.
- A change handler guard that ignores a change onto a locked incorrect option AND restores the previous native `checked` state is the obvious direction; it needs a verdict/state check (not the answer key) and a unit test.
