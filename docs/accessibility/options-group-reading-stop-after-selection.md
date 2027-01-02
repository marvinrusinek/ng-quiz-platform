# Narrator Scan Mode: an extra reading stop on the options group after the first selection (observation, 2027-01-02, NOT investigated further)

**Status: open observation, separate from the Narrator rectangle issue** (`narrator-rectangle-after-feedback-shift.md`). No code change; the cause and the spoken output are unknown.

## What was seen
Harness: isolated Chrome and Edge windows on the live TypeScript quiz (single-answer), Windows Narrator Scan Mode, Down Arrow and Space synthesized with `keybd_event`, Narrator's own highlight window (`HighlightCursorClass`) read every 20 ms.

- After the **first** selection (Space on an option), the **first** Down Arrow did not put Narrator's highlight on the next option. The highlight became a **tall rectangle around the whole options group** (for example top 799, bottom 1520 while each option is about 140 px tall; the element under it is the radiogroup, name "Select one option").
- The **second** Down Arrow then moved the highlight onto the next option. After the second and third selections one Down Arrow was enough. Chrome multi-answer needed one press each time.
- Counts of Down presses before the highlight reached the next option: Chrome radio 2, 1, 1; Edge radio 2, 1; Chrome checkbox 1, 1.
- An early version of this note called the first press "swallowed"; that was wrong: the cursor moves to the group container, so it is an **extra reading stop**, not a lost key.

## What is not known
- Whether Narrator reads anything at that stop (the group name, "Select one option", a selection or status message).
- Why it appears only after the first selection.
- Whether a real keyboard behaves the same as the synthesized keys.
A one-time check by ear (first Down Arrow after the first selection) would settle the first and third questions. Investigate separately from the rectangle issue; do not change the options markup for this without that check.
