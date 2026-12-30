import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { OptionItemComponent } from './option-item.component';
import { OptionItemFacts } from './helpers/option-item-facts';

/**
 * GOLDEN MATRIX of OptionItemComponent's presentation decisions (Phase 0 of the OptionItemComponent refactor).
 *
 * Each scenario describes a WORLD (the inputs, the per-instance state and what every service would answer) and records, for that world, what the real component
 * computes for every binding of its template, in the template's own order, over TWO change-detection passes (a decision can change per-instance state, so the
 * second pass is part of the contract):
 *
 *   cursor-not-allowed class, [checked], [ngClass], restored-instant, [style.background-color], [disabled], icon visible, icon text
 *
 * The expectations live in option-item.golden.json and were recorded from the component BEFORE the refactor. The refactor must reproduce them exactly: only
 * `makeItem` (the wiring of a world into a component) is allowed to change between phases. Regenerate (deliberately, never to make a test pass) with
 * OPTION_ITEM_GOLDEN=write.
 */

type Phase = 'idle' | 'incomplete' | 'resolved' | 'expired';

interface World {
  type: 'single' | 'multiple';
  optionText: string;
  optionIsCorrect: boolean;
  deferred: boolean;
  phase: Phase;
  own: boolean | null; // the verdict on THIS option when the player picked it
  isSelected: boolean;
  userHasClicked: boolean;
  wasSelected: boolean;
  highlightFlag: boolean | undefined; // option.highlight
  showIconFlag: boolean | undefined; // option.showIcon
  timer: 'none' | 'input' | 'stampedCorrect' | 'stampedWrong' | 'everExpired' | 'directExpired';
  resolution: 'none' | 'fullyCorrect' | 'fullyWrong' | 'partialRevisit';
  restored: undefined | 'correct' | 'incorrect' | 'unselected' | 'open';
  autoRevealed: boolean;
  flags: 'none' | 'multiComplete' | 'questionResolved';
  lockedIncorrect: boolean;
  bindingDisabled: boolean;
  selectedForQuestion: boolean; // the selection store holds this option
  inHistory: boolean;
  earlierWrong: boolean;
  declaredMulti: boolean | undefined;
  baseClasses: Record<string, boolean>;
  authCorrectElsewhere?: boolean; // another option's correct pick is on record (named scenarios only)
}

const Q_TEXT = 'Question one?';
const RIGHT = 'Right answer';
const WRONG = 'Wrong answer';

function baseWorld(): World {
  return {
    type: 'single', optionText: RIGHT, optionIsCorrect: true, deferred: false, phase: 'idle', own: null, isSelected: false, userHasClicked: false, wasSelected: false,
    highlightFlag: undefined, showIconFlag: undefined, timer: 'none', resolution: 'none', restored: undefined, autoRevealed: false, flags: 'none', lockedIncorrect: false,
    bindingDisabled: false, selectedForQuestion: false, inHistory: false, earlierWrong: false, declaredMulti: undefined, baseClasses: {}
  };
}

/** Wires a world into the real component exactly as the existing option-item specs do (prototype + the fields the component reads). */
function makeItem(w: World): OptionItemComponent {
  const c = Object.create(OptionItemComponent.prototype) as any;
  const ports: any = {};
  const option: any = { text: w.optionText, optionId: 7 };
  if (w.highlightFlag !== undefined) option.highlight = w.highlightFlag;
  if (w.showIconFlag !== undefined) option.showIcon = w.showIconFlag;
  if (w.autoRevealed) option._autoRevealedCorrect = true;
  if (w.restored) option._restoredFromVerdict = w.restored;
  const binding: any = {
    option, index: 0, isSelected: w.isSelected, disabled: w.bindingDisabled, cssClasses: { ...w.baseClasses }, optionIcon: 'base-icon', optionCursor: w.lockedIncorrect ? 'not-allowed' : 'default',
    _autoRevealedCorrect: w.autoRevealed || undefined
  };
  if (w.timer === 'stampedCorrect' || w.timer === 'stampedWrong') binding._timerExpiredStamped = true;

  c.binding = () => binding;
  c.option = () => option;
  c.optionId = () => 7;
  c.displayIndex = () => 0;
  c.type = () => w.type;
  c.currentQuestionIndex = () => 0;
  c.timerExpired = () => w.timer === 'input';
  c.lockedIncorrect = () => w.lockedIncorrect;
  c.shouldResetBackground = () => false;
  c.sharedOptionConfig = () => ({ option: w.highlightFlag === undefined ? undefined : option, isOptionSelected: w.isSelected });
  c.state = {
    wasSelected: w.wasSelected,
    userHasClicked: w.userHasClicked,
    wasTimerExpired: false,
    directTimerExpired: w.timer === 'directExpired',
    directTimerExpiredForIndex: w.timer === 'directExpired' ? 0 : -1,
    lastQuestionIndex: 0
  };
  c.cdRef = { markForCheck: () => undefined };
  c.optionUI = { emit: () => undefined };

  ports.feedbackPolicy = { isDeferred: () => w.deferred };
  ports.optionService = { getOptionDisplayText: () => w.optionText, getOptionAccessibleName: () => 'Option: ' + w.optionText };
  ports.quizService = {
    quizId: 'quiz-a',
    currentQuestionIndex: 0,
    getCurrentQuestionIndex: () => 0,
    getQuestionsInDisplayOrder: () => [{ questionText: Q_TEXT }],
    questions: [{ questionText: Q_TEXT }],
    resolveActiveQuestionIndex: (i: number) => (typeof i === 'number' && i >= 0 ? i : 0)
  };
  const correctTexts = w.optionIsCorrect ? [RIGHT] : ['Some other right answer'];
  const selectedVerdicts = new Map<string, boolean>();
  if (w.own !== null) selectedVerdicts.set(w.optionText, w.own);
  if (w.authCorrectElsewhere) selectedVerdicts.set('Another correct answer', true);
  ports.verdicts = {
    verdictFor: () => ({ phase: w.phase, correctOptionTexts: w.phase === 'resolved' || w.phase === 'expired' ? correctTexts : [], selectedVerdicts }),
    verdictForOption: (_q: string, _t: string, text: string) => (text === w.optionText ? w.own : null)
  };
  const revealed = new Set<string>(w.optionIsCorrect ? [RIGHT] : ['Some other right answer']);
  ports.questionResolution = {
    resolveQuestionState: () => ({
      fullyResolvedCorrect: w.resolution === 'fullyCorrect',
      fullyResolvedWrong: w.resolution === 'fullyWrong',
      revealedCorrectOptionTexts: revealed,
      selectedVerdicts: w.resolution === 'partialRevisit' && w.own !== null ? selectedVerdicts : new Map<string, boolean>(),
      earlierPickVerdicts: new Map<string, boolean>(),
      isMultiAnswer: w.type === 'multiple'
    }),
    isEarlierWrongSinglePick: () => w.earlierWrong,
    isOptionInRevealedCorrectSet: (o: any, set: ReadonlySet<string>) => !!o?.text && set.has(o.text),
    selectedVerdictForOption: (o: any, m: ReadonlyMap<string, boolean>) => (o?.text && m.has(o.text) ? m.get(o.text) : undefined)
  };
  ports.resolutionState = { isMultiAnswerComplete: () => w.flags === 'multiComplete', isQuestionResolved: () => w.flags === 'questionResolved' };
  const selections = w.selectedForQuestion ? [{ text: w.optionText, selected: true, highlight: true, showIcon: true, displayIndex: 0, optionId: 7, questionIndex: 0 }] : [];
  ports.selectedOptionService = {
    hasRevisitDisplay: () => w.resolution === 'partialRevisit',
    wasTextSelectedOnLastVisit: () => w.resolution === 'partialRevisit' && w.own !== null,
    wasOptionSelectedForQuestion: () => w.inHistory,
    selectedOptionsMapSig: () => new Map<number, any[]>(selections.length ? [[0, selections]] : []),
    uiSelectedTextsForQuestion: () => new Set<string>(w.selectedForQuestion ? [w.optionText.toLowerCase()] : []),
    _selectionHistory: new Map<number, any[]>(w.inHistory ? [[0, [{ text: w.optionText }]]] : []),
    getSelectedOptionsForQuestion: () => selections,
    getRefreshBackup: () => []
  };
  ports.timerState = {
    isStamped: () => w.timer === 'stampedCorrect' || w.timer === 'stampedWrong',
    isStampedCorrect: () => w.timer === 'stampedCorrect',
    isExpiredForQuestion: () => w.timer === 'input' || w.timer === 'everExpired' || w.timer === 'directExpired',
    hasQuestionEverExpired: () => w.timer === 'everExpired' || w.timer === 'input'
  };
  ports.typeRegistry = { isMultiAnswer: () => w.declaredMulti };
  c.ports = ports;
  c.selectedOptionService = ports.selectedOptionService;
  c.factsService = { ports, create: (i: any, st: any, r: any) => new OptionItemFacts(ports, i, st, r) };
  return c as OptionItemComponent;
}

const sortedTrue = (o: Record<string, boolean> | undefined) => Object.entries(o ?? {}).filter(([, v]) => v).map(([k]) => k).sort();

/** One change-detection pass over the template's bindings, in template order. */
function pass(item: any) {
  const out: any = {};
  out.cursorNotAllowed = item.isNotAllowedCursor();
  out.checked = item.isNativelyChecked();
  out.classes = sortedTrue(item.getOptionClasses());
  out.restoredInstant = item.isRestoredFromVerdict();
  out.color = item.getOptionBackgroundColor();
  out.disabled = item.isDisabled();
  out.showIcon = item.shouldShowIcon();
  out.icon = out.showIcon ? item.getOptionIcon() : null;
  return out;
}

function record(w: World) {
  const item = makeItem(w) as any;
  try {
    return { pass1: pass(item), pass2: pass(item) };
  } catch (err: unknown) {
    return { error: String((err as Error)?.message ?? err) };
  }
}

// ── scenarios ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rnd: () => number, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

function sampled(count: number): Array<[string, World]> {
  const rnd = mulberry32(20261230);
  const out: Array<[string, World]> = [];
  for (let i = 0; i < count; i++) {
    const w = baseWorld();
    w.type = pick(rnd, ['single', 'multiple'] as const);
    w.optionIsCorrect = pick(rnd, [true, false] as const);
    w.optionText = w.optionIsCorrect ? RIGHT : WRONG;
    w.deferred = rnd() < 0.06;
    w.phase = pick(rnd, ['idle', 'incomplete', 'resolved', 'expired'] as const);
    w.own = w.optionIsCorrect ? pick(rnd, [null, true] as const) : pick(rnd, [null, false] as const);
    w.isSelected = rnd() < 0.4;
    w.userHasClicked = rnd() < 0.4;
    w.wasSelected = rnd() < 0.3;
    w.highlightFlag = pick(rnd, [undefined, true, false] as const);
    w.showIconFlag = pick(rnd, [undefined, true, false] as const);
    w.timer = pick(rnd, ['none', 'none', 'input', 'stampedCorrect', 'stampedWrong', 'everExpired', 'directExpired'] as const);
    w.resolution = pick(rnd, ['none', 'none', 'fullyCorrect', 'fullyWrong', 'partialRevisit'] as const);
    w.restored = pick(rnd, [undefined, undefined, undefined, 'correct', 'incorrect', 'unselected', 'open'] as const);
    w.autoRevealed = rnd() < 0.08;
    w.flags = pick(rnd, ['none', 'none', 'multiComplete', 'questionResolved'] as const);
    w.lockedIncorrect = rnd() < 0.1;
    w.bindingDisabled = rnd() < 0.25;
    w.selectedForQuestion = rnd() < 0.35;
    w.inHistory = rnd() < 0.25;
    w.earlierWrong = rnd() < 0.1;
    w.declaredMulti = pick(rnd, [undefined, true, false] as const);
    w.baseClasses = pick<Record<string, boolean>>(rnd, [{}, { 'locked-option': true }, { 'correct-option': true }, { 'incorrect-option': true }, { 'disabled-option': true }]);
    out.push(['sample-' + String(i).padStart(3, '0'), w]);
  }
  return out;
}

/** The named situations the app's behaviour is built around (the existing specs and the e2e journeys). */
function named(): Array<[string, World]> {
  const mk = (name: string, f: (w: World) => void): [string, World] => { const w = baseWorld(); f(w); return [name, w]; };
  const wrong = (w: World) => { w.optionIsCorrect = false; w.optionText = WRONG; };
  return [
    mk('pristine single right', () => undefined),
    mk('pristine single wrong', wrong),
    mk('pristine multiple right', (w) => { w.type = 'multiple'; }),
    mk('live correct click (single)', (w) => { Object.assign(w, { phase: 'incomplete', own: true, isSelected: true, userHasClicked: true, wasSelected: true, selectedForQuestion: true, highlightFlag: true, showIconFlag: true }); }),
    mk('live wrong click (single)', (w) => { wrong(w); Object.assign(w, { phase: 'incomplete', own: false, isSelected: true, userHasClicked: true, wasSelected: true, selectedForQuestion: true, highlightFlag: true, showIconFlag: true }); }),
    mk('earlier wrong pick, now another option selected', (w) => { wrong(w); Object.assign(w, { phase: 'incomplete', earlierWrong: true, inHistory: true, highlightFlag: true, showIconFlag: true }); }),
    mk('locked incorrect option', (w) => { wrong(w); Object.assign(w, { lockedIncorrect: true, phase: 'incomplete', own: false, inHistory: true, highlightFlag: true, showIconFlag: true, baseClasses: { 'incorrect-option': true } }); }),
    mk('auto-revealed correct', (w) => { Object.assign(w, { autoRevealed: true, highlightFlag: true, showIconFlag: true }); }),
    mk('live timer expiry, unselected correct', (w) => { Object.assign(w, { timer: 'input', phase: 'expired' }); }),
    mk('live timer expiry, selected wrong', (w) => { wrong(w); Object.assign(w, { timer: 'input', phase: 'expired', own: false, isSelected: true, wasSelected: true }); }),
    mk('expiry on arrival (authorized reveal), correct', (w) => { Object.assign(w, { timer: 'everExpired', phase: 'expired' }); }),
    mk('expiry on arrival (authorized reveal), picked wrong', (w) => { wrong(w); Object.assign(w, { timer: 'everExpired', phase: 'expired', own: false }); }),
    mk('timer stamped correct', (w) => { Object.assign(w, { timer: 'stampedCorrect' }); }),
    mk('timer stamped wrong, selected', (w) => { wrong(w); Object.assign(w, { timer: 'stampedWrong', isSelected: true }); }),
    mk('revisit fully resolved correct: the right option', (w) => { Object.assign(w, { resolution: 'fullyCorrect', phase: 'resolved', own: true }); }),
    mk('revisit fully resolved correct: a wrong option never clicked', (w) => { wrong(w); Object.assign(w, { resolution: 'fullyCorrect', phase: 'resolved' }); }),
    mk('revisit fully resolved correct: a wrong option clicked earlier', (w) => { wrong(w); Object.assign(w, { resolution: 'fullyCorrect', phase: 'resolved', inHistory: true }); }),
    mk('revisit fully resolved wrong', (w) => { wrong(w); Object.assign(w, { resolution: 'fullyWrong', phase: 'incomplete', own: false }); }),
    mk('revisit partial multiple: picked correct', (w) => { Object.assign(w, { type: 'multiple', resolution: 'partialRevisit', phase: 'incomplete', own: true }); }),
    mk('revisit partial multiple: picked wrong', (w) => { wrong(w); Object.assign(w, { type: 'multiple', resolution: 'partialRevisit', phase: 'incomplete', own: false }); }),
    mk('restored correct', (w) => { Object.assign(w, { restored: 'correct', phase: 'resolved', own: true }); }),
    mk('restored incorrect', (w) => { wrong(w); Object.assign(w, { restored: 'incorrect', phase: 'incomplete', own: false }); }),
    mk('restored unselected', (w) => { Object.assign(w, { restored: 'unselected', bindingDisabled: true }); }),
    mk('restored open', (w) => { Object.assign(w, { restored: 'open' }); }),
    mk('multi-answer complete: an unselected option is disabled', (w) => { wrong(w); Object.assign(w, { type: 'multiple', flags: 'multiComplete', declaredMulti: true }); }),
    mk('multi-answer complete: a selected option stays enabled', (w) => { Object.assign(w, { type: 'multiple', flags: 'multiComplete', declaredMulti: true, isSelected: true, selectedForQuestion: true, own: true }); }),
    mk('single answered correct: the other options are disabled', (w) => { wrong(w); Object.assign(w, { phase: 'incomplete', selectedForQuestion: false }); }),
    mk('single question resolved', (w) => { wrong(w); Object.assign(w, { flags: 'questionResolved', phase: 'resolved', bindingDisabled: true }); }),
    mk('feedback deferred (interview mode)', (w) => { Object.assign(w, { deferred: true, selectedForQuestion: true }); }),
    mk('declared multiple but input type single', (w) => { wrong(w); Object.assign(w, { declaredMulti: true, flags: 'multiComplete' }); }),
    // the suppressed-highlight colour branches (nothing clicked, highlight explicitly off)
    mk('multiple, unselected, multi-answer complete: grey', (w) => { wrong(w); Object.assign(w, { type: 'multiple', flags: 'multiComplete', declaredMulti: true, highlightFlag: false }); }),
    mk('multiple, unselected, multi-answer complete, my text IS in the selection: not grey', (w) => { Object.assign(w, { type: 'multiple', flags: 'multiComplete', declaredMulti: true, highlightFlag: false, selectedForQuestion: true }); }),
    mk('multiple, unselected, question resolved, wrong option: grey', (w) => { wrong(w); Object.assign(w, { type: 'multiple', flags: 'questionResolved', highlightFlag: false }); }),
    mk('single, not selected, wrong, clicked earlier by flags: red', (w) => { wrong(w); Object.assign(w, { highlightFlag: false, showIconFlag: true }); }),
    mk('single, not selected, wrong, clicked earlier by history: red', (w) => { wrong(w); Object.assign(w, { highlightFlag: false, inHistory: true }); }),
    mk('single, not selected, wrong, disabled: grey', (w) => { wrong(w); Object.assign(w, { highlightFlag: false, lockedIncorrect: true }); }),
    mk('single, not selected, wrong, an authorized correct pick elsewhere, clicked earlier by flags: red', (w) => { wrong(w); Object.assign(w, { highlightFlag: false, showIconFlag: true, authCorrectElsewhere: true, phase: 'incomplete' }); }),
    mk('single, not selected, wrong, an authorized correct pick elsewhere, clicked earlier by history: red', (w) => { wrong(w); Object.assign(w, { highlightFlag: false, inHistory: true, authCorrectElsewhere: true, phase: 'incomplete' }); }),
    mk('single, not selected, wrong, an authorized correct pick elsewhere, never clicked: grey (disabled)', (w) => { wrong(w); Object.assign(w, { highlightFlag: false, authCorrectElsewhere: true, phase: 'incomplete' }); }),
    mk('single, not selected, nothing authorized yet: neutral', (w) => { wrong(w); Object.assign(w, { highlightFlag: false, phase: 'idle' }); }),
    mk('single, not selected, an authorized correct pick exists elsewhere', (w) => { wrong(w); Object.assign(w, { highlightFlag: false, phase: 'incomplete', selectedForQuestion: false }); })
  ];
}

const SCENARIOS: Array<[string, World]> = [...named(), ...sampled(320)];
const GOLDEN = join(__dirname, 'option-item.golden.json');

describe('OptionItemComponent golden matrix (the presentation decisions, in template order, two passes)', () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);

  const recorded: Record<string, unknown> = {};
  for (const [name, world] of SCENARIOS) recorded[name] = record(world);

  if (process.env['OPTION_ITEM_GOLDEN'] === 'write') {
    it('WRITES the golden file (never used to make a failing test pass)', () => {
      writeFileSync(GOLDEN, JSON.stringify(recorded, null, 1));
      expect(Object.keys(recorded).length).toBe(SCENARIOS.length);
    });
    return;
  }

  const golden: Record<string, any> = JSON.parse(readFileSync(GOLDEN, 'utf8'));

  it('has exactly the recorded scenarios', () => {
    expect(Object.keys(recorded)).toEqual(Object.keys(golden));
  });

  it('no scenario throws', () => {
    expect(Object.entries(recorded).filter(([, v]: any) => v.error).map(([k]) => k)).toEqual([]);
  });

  it.each(SCENARIOS.map(([name]) => name))('%s', (name) => {
    expect(recorded[name]).toEqual(golden[name]);
  });

  it('the recorded matrix exercises every visible outcome class (so it can actually catch a regression)', () => {
    const all = Object.values(golden).flatMap((v: any) => [v.pass1, v.pass2]).filter(Boolean);
    const seen = (f: (p: any) => unknown) => new Set(all.map(f));
    expect([...seen((p) => p.icon)].sort()).toEqual(['base-icon', 'check', 'close', null].sort());
    expect(seen((p) => p.color).size).toBeGreaterThanOrEqual(4); // null, correct green, incorrect red, disabled grey
    expect(seen((p) => p.disabled).size).toBe(2);
    expect(seen((p) => p.checked).size).toBe(2);
    expect(seen((p) => p.restoredInstant).size).toBe(2);
    const classes = new Set(all.flatMap((p) => p.classes));
    for (const c of ['correct-option', 'incorrect-option', 'selected-option', 'highlighted', 'selected', 'disabled-option']) expect(classes.has(c)).toBe(true);
  });
});

describe('OptionItemComponent: user events and the multi-answer disable side effect (not part of the golden matrix: they change state)', () => {
  it('onChanged marks the item as user-clicked and selected, and emits a change event with the input type', () => {
    const c = makeItem({ ...baseWorld(), type: 'multiple' }) as any;
    const emitted: any[] = [];
    c.optionUI = { emit: (e: any) => emitted.push(e) };
    const marks: number[] = [];
    c.cdRef = { markForCheck: () => marks.push(1) };
    const nativeEvent = { id: 'native' };
    c.onChanged(nativeEvent);
    expect([c.state.userHasClicked, c.state.wasSelected, marks.length]).toEqual([true, true, 1]);
    expect(emitted).toEqual([{ optionId: 7, displayIndex: 0, kind: 'change', inputType: 'checkbox', nativeEvent }]);
  });

  it('onContentClick stops propagation, marks the item clicked and emits a contentClick event (radio for a single-answer item)', () => {
    const c = makeItem(baseWorld()) as any;
    const emitted: any[] = [];
    c.optionUI = { emit: (e: any) => emitted.push(e) };
    c.cdRef = { markForCheck: () => undefined };
    const event = { stopPropagation: jest.fn() };
    c.onContentClick(event);
    expect(event.stopPropagation).toHaveBeenCalled();
    expect([c.state.userHasClicked, c.state.wasSelected]).toEqual([true, true]);
    expect(emitted).toEqual([{ optionId: 7, displayIndex: 0, kind: 'contentClick', inputType: 'radio', nativeEvent: event }]);
  });

  it('a complete multi-answer question disables (and deactivates) every option that is not part of the selection, and nothing else', () => {
    const apply = (w: Partial<World>, selected: boolean) => {
      const world = { ...baseWorld(), type: 'multiple' as const, declaredMulti: true, flags: 'multiComplete' as const, selectedForQuestion: selected, ...w };
      const c = makeItem(world) as any;
      c.applyMultiAnswerDisableState();
      const b = c.binding();
      return [b.disabled, b.option.active];
    };
    expect(apply({}, false)).toEqual([true, false]); // not selected: disabled, inactive
    expect(apply({}, true)).toEqual([false, undefined]); // part of the selection: untouched
    expect(apply({ flags: 'none' }, false)).toEqual([false, undefined]); // not complete: untouched
    expect(apply({ declaredMulti: false }, false)).toEqual([false, undefined]); // not a declared multi-answer question: untouched
  });
});
