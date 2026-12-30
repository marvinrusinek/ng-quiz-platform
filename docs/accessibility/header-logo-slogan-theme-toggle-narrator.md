# Quiz Selection header: logo, slogan and theme toggle with Windows Narrator

Released as `322325bb` (gh-pages `d0ece91`, rollback tag `gh-pages-rollback-2026-12-13c-before-322325bb`).
TODO #7 (logo and slogan) and TODO #6 (theme toggle) are both completed and verified by the owner with Narrator (announcements,
Narrator rectangles and the toggle's rounded focus rectangle).

## What Narrator does now

Scan Mode Down Arrow from the top of `/quiz`:

1. The logo, once, with one rectangle around the logo.
2. The slogan "Learn • Practice • Assess • Improve", as one phrase with one rectangle.
3. The theme toggle, "Dark Mode, button" in the light theme and "Light Mode, button" in the dark theme.

Up Arrow goes back the same way. The logo is not a Tab stop; the first Tab stop is still the toggle.

## Root causes and fixes

### Logo (a bare leading image)

- Chrome's UI Automation puts an image that is the first content of the document **outside the document text range**
  (`RangeFromChild(img).CompareEndpoints(Start, DocumentRange, Start)` was -1; the document text began at the slogan). Narrator stepping
  from that image into the slogan beside it read the logo mixed with fragments of the slogan ("graphic L graphic Learn Practice Assess
  graphic Improve").
- The Certificate page's logo is fine because real text ("← Interview History") precedes it in the document.
- Chrome always writes a newline after an image in the text, so any character placed next to the image (zero-width space, word joiner,
  before or after it) becomes its own paragraph and an **extra Narrator stop**. Do not use a hidden character.
- Fix: the logo wrapper `.qd-brand__name` has `tabindex="-1"` (never a Tab stop, never focused by code) so Narrator moves focus onto it,
  the same technique as the hero heading (see `hamburger-menu-navigation.md`). Its `:focus-visible` outline is suppressed, scoped to that
  wrapper, so the browser outline does not overlap Narrator's rectangle. With it the logo is inside the document text and the next
  Down Arrow is the slogan.

### Slogan

- The words and bullets are the visible copy (`aria-hidden`, `data-intro-visible`, `&bull;` separators, coloured inline spans). One
  transparent text node holding the whole phrase is laid over it with `IntroExposedTextDirective` in `clone` mode (the same typography,
  the certificate statement's approach).
- The earlier `cover` + single-row overlay scaled the font and letter-spacing; Narrator read it in fragments.
- Inline-block words are separate Scan Mode stops (the hero heading words are), so the visible words are plain `display: inline` spans
  and the entrance animation plays on the whole slogan, not word by word.
- Exposing the coloured spans directly (a single visible paragraph, no overlay) also failed in Narrator although UIA reported one Line.

### Header entrance animations (logo and slogan)

- `animation-fill-mode: both` left the finished animation applying `transform: matrix(1,0,0,1,0,0)` to the logo wrapper and the slogan
  for as long as the page was open. The two elements Narrator mishandled were exactly the two with that transform. Now `backwards`
  (the end state equals the natural style, so nothing changes visually). This alone fixed the slogan announcement.
- Disabling the logo animation entirely made no difference to the logo.

### Theme toggle ("Button S")

- An icon-only button with only an `aria-label` has a UIA Line of one character ("S"). The button now also holds its name as real
  text, the hamburger trigger label's visually-hidden rule (`.qd-menu__trigger-label`) positioned inside the circle, and the aria-label,
  tooltip and text are all the same string ("Dark Mode" / "Light Mode", the mode it switches to). Equal strings stop Material's tooltip
  adding an `aria-describedby` duplicate.
- Rejected for the toggle: a transparent full-size or horizontally scaled overlay (Narrator rectangle never complete), an unpositioned
  visually-hidden label (its text range runs out of the button).

## Measurements and tools

- Chrome UIA checks used: document text and `RangeFromChild` position, Line and Paragraph units from the document start, enclosing
  element and bounding rectangles. A single UIA Line is NOT proof that Narrator behaves; every fix here was confirmed by the owner.
- Passive recorders: `Desktop\a11y-focus-recorder\focus.exe`, `focus2.exe` (adds the selected line's text and bounds, structure and
  property changes) and `dom-recorder.js`. Narrator moves DOM focus onto focusable elements (Star on GitHub, Menu, the hero heading) and
  only moves its text selection for plain text and unfocusable controls.

## Related open issue

Issue #18 (`issue-18-narrator-image-repeat.md`): a topic image is sometimes announced several times. The leading-image finding above is a
possible related mechanism but is not proven for that page.

## Logo entrance: GSAP (TODO #21)

The header logo's entrance is GSAP (`features/quiz-selection/pages/quiz-selection/logo-entrance.ts`, wired in `quiz-selection.component.ts`), replacing the CSS
`animation: slideUp 0.5s ease-out backwards` that used to sit on `.qd-brand__name`. The shared `slideUp` keyframes stay (the Results card uses them), and the slogan's
CSS entrance is untouched.

- **What animates:** the `<img class="qd-brand__img">` inside the wrapper, never the focusable wrapper `.qd-brand__name` (the element Narrator moves focus onto, whose box is
  its rectangle). Measured in the real page: the wrapper's transform stays `none` and its width constant for the whole entrance. When it ends nothing is left on the image
  (`clearProps`: no opacity, no transform, not even an identity matrix, the failure mode recorded above for `animation-fill-mode: both`). `tabindex="-1"`, the alt text and the
  slogan overlay are unchanged.
- **Configuration:** scale 0.85 to 1, opacity to 1, **850 ms, `power2.out`** (changed from `power3.inOut` on 2026-12-29, see "Logo smoothness" below), centred (`transformOrigin: 50% 50%`). No bounce, rotation or overshoot.
- **Plays once** per component instance: not on theme changes, the hamburger menu, search / sort / filter or the image preview dialog (none of them recreates the header).
  `prefers-reduced-motion` (the app's animation preference): no entrance and no GSAP warm-up. The tween is killed and the image cleared on destroy.
- **LCP:** the LCP element on `/quiz` is the hero `<h1>` (measured on desktop and phone, dev server and the live build), not the logo, so the fade cannot affect LCP.
- **Never hidden while GSAP loads, never blank.** If GSAP can be used before the logo's first paint, the entrance runs from opacity 0. If GSAP arrives after the logo has
  already painted (the usual case when the API answers faster than the GSAP chunk downloads), the same 850 ms ease runs from a gentler start (scale 0.92, opacity 0.7: a 3 px,
  30 % step) so there is no abrupt shrink or blink. If GSAP cannot be loaded the logo simply shows.

### Why the start timing looks the way it does (findings)

- `afterNextRender` fires about 90 ms AFTER the browser has painted the logo (component DOM is created in one task, the first change-detection tick comes later), so the
  start is queued as a microtask in the constructor's task instead, with the first render hook as a fallback.
- `await import('gsap')` settles after the first frame even when the chunk is already loaded, so the component also reads the module synchronously (`gsapIfLoaded()`) once an
  early fetch has finished. `main.ts` calls `warmGsap()` at bootstrap, only when the page being opened is Quiz Selection (`isQuizSelectionPath`), so no other page pays for it.
- GSAP renders a new tween's first frame lazily (next tick); `lazy: false` writes the starting state at once so no frame can show the logo at full size before it starts.
- Locally the entrance usually takes the gentle path (the API is faster than the chunk); on a real network with a slower API the clean opacity-0 path should be more common.
  The earlier variant that SKIPPED the entrance when GSAP was late made it invisible in practice, which is why the gentle path exists.

Tests: `logo-entrance.spec.ts` (both paths, the end state with nothing left, GSAP failure, cancel / cleanup, the base-path logic) and the logo block in
`quiz-selection.component.spec.ts` (the image is animated once and never the wrapper, no replay on theme changes or repeated change detection, reduced motion).

## Slogan entrance: word by word (local 2026-12-29, awaiting the owner's visual and Narrator check)

The slogan ("Learn • Practice • Assess • Improve") used to enter as one piece (a CSS slide, `qd-word-in`) and its accent bar with a CSS fade. It is now revealed word by word by GSAP, on the SAME timeline as the logo entrance (`playLogoEntrance(..., slogan)`; `slogan-entrance.ts`).

- **Schedule** (unit-tested against the real timeline): the logo tween at 0 (850 ms); the first word at 0.85 + 0.2 = 1.05 s (200 ms after the logo entrance ends); then one word every 500 ms (1.05, 1.55, 2.05, 2.55 s); each word fades in and rises `0.4em` over 350 ms (`power2.out`, no overshoot). A bullet is animated with the word that FOLLOWS it (`Learn | • Practice | • Assess | • Improve`). The accent bar before the slogan fades in with the first word (GSAP tweens the `--qd-bar-o` custom property, because a pseudo-element cannot be targeted).
- **Once per page load**: the first Quiz Selection render claims it (`claimSloganEntrance`, a module flag); a later render of the page after a route navigation shows the slogan at once (no class, no timeline). A full reload is a new page load and plays it again. The logo entrance itself is unchanged and still plays whenever the page is created.
- **No flash, no blink, never stuck hidden**: the words are hidden by `.qd-slogan-pending` on the component host, added in the constructor (before the first paint) and removed imperatively in the same task as the inline styles are cleared. It is released however the sequence ends: completion, the component being destroyed (a route change), GSAP failing to load, a missing tagline, or a 5 s safety timer (cleared on destroy). So a late GSAP does not blink and a missing GSAP does not hide the slogan. Under `prefers-reduced-motion` nothing is added and nothing animates (and the single play is not used up).
- **Layout**: a transform does not apply to an inline box, so the words are `inline-block` only while the sequence runs and `display` is cleared at the end. Measured in the real app: the actual text (Range rects) is at identical coordinates inline and inline-block, the tagline and brand boxes are identical before, during and after, and nothing is left inline at the end (words compute to `inline`, opacity 1, transform `none`; no `style` attribute on the logo, tagline or words).
- **Narrator**: unchanged by construction. The visible coloured copy stays `aria-hidden`; the ONE exposed text node (`aqpIntroExposedText`, mode clone) still carries "Learn • Practice • Assess • Improve" and is never hidden or animated. The words are still never exposed as separate nodes. **Narrator was not run for this change**: it needs the owner's check (Down Arrow from the logo: one stop for the whole slogan, one rectangle, also on the first load while the words are still appearing).
- **Removed**: the CSS `animation` on `.qd-brand__tagline` and `.qd-brand__tagline::before` (the `qd-word-in` / `qd-hero-fade` keyframes stay; other elements use them).
- **Tests**: `slogan-entrance.spec.ts` (constants, grouping, the one-per-load claim, the timeline schedule and targets, inline-block only while animating, nothing left at the end, GSAP failure, destroy before and during), the logo and slogan blocks of `quiz-selection.component.spec.ts` (pending from the first moment, ends clean, no replay on a later render, reduced motion, destroy releases the state and clears the safety timer; the stylesheet has no slogan animation and has the pending rules), `logo-entrance.spec.ts` unchanged and passing.

### Logo smoothness (local 2026-12-29, awaiting the owner's visual check)

Measured per frame in the real app (headless, `a11y-patches/probe-logo-smooth.js`, also with a 4x CPU slowdown). The shared timeline does NOT change the logo's values: the logo tween is the same tween on the same GSAP ticker, frame by frame. What made it look rough:

- **The ease.** `power3.inOut` hardly moved for the first quarter of the time (opacity 0.700 to 0.712 at 25 %), then rushed, then crawled: a stall followed by a pop. Now `power2.out` (850 ms unchanged, so the slogan schedule is unchanged): it moves from the first frame (0.87 at 25 %) and decelerates. A unit test pins the shape (moves at once, every step smaller than the last, no overshoot).
- **Re-rasterising every frame.** With `will-change: auto` Chrome re-rasterised and resampled the image at each interim scale and ended with a different raster path on the last frame (identity matrix to `none`). The logo is now promoted to its own layer only while it animates (`will-change: opacity, transform`, `force3D: true`, set just before the tween) and everything, `will-change` included, is cleared in the same task as the tween ends. The end state is unchanged: nothing is left inline.
- **Extra first-frame work.** The slogan used to write `display` on 7 spans and render 7 tweens at creation, in the logo's first frame. Now nothing is written when the timeline is built (`immediateRender: false`; the pending class already shows the words and the bar at 0); a word group becomes inline-block only when its own turn starts.

Measured before to after (1x): the first frames no longer sit still at the start value; 1 frame over 25 ms instead of 2; page-load layout and style-recalculation time lower (93 and 99 ms, from 117 and 136 ms). Final size, position and appearance are unchanged. Once per load, Narrator (the wrapper is never transformed, the logo `alt` and `tabindex` are untouched) and reduced motion (no `will-change`, no tween) are unchanged.

**Not fixed, by design: frame drops while the app is bootstrapping.** At 4x CPU slowdown 3 frames still take over 50 ms (one 130 to 150 ms) because Angular is rendering the page on the main thread, and a GSAP tween runs on the main thread too. Only a compositor-driven animation (the Web Animations API) would be immune. It is a larger change to the approved logo flow and tests and was not made; see the project notes if it is wanted.
