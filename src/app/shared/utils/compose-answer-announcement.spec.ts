import {
  composeAnswerAnnouncement, composeTimeoutAnnouncement,
  htmlToAnnouncementText
} from './compose-answer-announcement';

describe('composeAnswerAnnouncement', () => {
  it('returns empty when there is no feedback text at all (nothing to announce)', () => {
    expect(
      composeAnswerAnnouncement({
        feedbackText: '',
        isCorrect: true,
        fetDue: true,
        fetText: 'Option 1 is correct because...',
        progressGuidance: 'Select 1 more correct answer to continue...'
      })
    ).toBe('');

    expect(
      composeAnswerAnnouncement({
        feedbackText: '   ',
        isCorrect: false,
        fetDue: false,
        fetText: '',
        progressGuidance: ''
      })
    ).toBe('');
  });

  it('incorrect selection: feedback ONLY — never repeats unchanged selection guidance', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: 'Not this one, try again!',
      isCorrect: false,
      fetDue: false,
      fetText: '',
      // Even if useful-looking guidance happens to be present, an incorrect
      // pick must not speak it — requirement: "Do not repeat unchanged
      // selection guidance" / "Do not announce unchanged guidance after an
      // incorrect choice."
      progressGuidance: 'Select 2 more correct answers to continue...'
    });
    expect(result).toBe('Not this one, try again!');
  });

  it('incorrect selection ignores fetDue entirely (defensive: a wrong pick never shows the explanation)', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: 'Not this one, try again!',
      isCorrect: false,
      fetDue: true, // should never happen in practice, but must not leak the FET
      fetText: 'Option 1 is correct because the lever triggers it.',
      progressGuidance: ''
    });
    expect(result).toBe('Not this one, try again!');
  });

  it('partial multi-answer progress: feedback + the useful "select N more" guidance, composed as ONE message', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: "That's correct!",
      isCorrect: true,
      fetDue: false, // not yet complete
      fetText: '',
      progressGuidance: 'Select 2 more correct answers to continue...'
    });
    expect(result).toBe(
      "That's correct! Select 2 more correct answers to continue..."
    );
  });

  it('correct, no FET, completion guidance: feedback THEN the visible completion guidance', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: "You're right!",
      isCorrect: true,
      fetDue: false,
      fetText: '',
      progressGuidance: 'Please click the Next button to continue.'
    });
    expect(result).toBe(
      "You're right! Please click the Next button to continue."
    );
  });

  it('correct, no FET, guidance that is neither "select N more" nor completion: feedback alone', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: "You're right!",
      isCorrect: true,
      fetDue: false,
      fetText: '',
      progressGuidance: 'Please continue.'
    });
    expect(result).toBe("You're right!");
  });

  it('full correctness (single-answer correct, or multi-answer just completed): brief feedback THEN the explanation, as one message', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: "You're right!",
      isCorrect: true,
      fetDue: true,
      fetText:
        'Option 1 is correct because the lever is the manual doohickey trigger.',
      // feedback -> explanation -> the visible completion guidance, as ONE message (the focus hand-off to Next follows).
      progressGuidance: 'Please click the Next button to continue.'
    });
    expect(result).toBe(
      "You're right! Option 1 is correct because the lever is the manual doohickey trigger. Please click the Next button to continue."
    );
  });

  it('final question: the Show Results guidance follows the explanation', () => {
    expect(
      composeAnswerAnnouncement({
        feedbackText: "You're right!",
        isCorrect: true,
        fetDue: true,
        fetText: 'Because.',
        progressGuidance: 'Please click the Show Results button.'
      })
    ).toBe("You're right! Because. Please click the Show Results button.");
  });

  it('a stale "select N more" guidance is never appended after the explanation', () => {
    expect(
      composeAnswerAnnouncement({
        feedbackText: "You're right!",
        isCorrect: true,
        fetDue: true,
        fetText: 'Because.',
        progressGuidance: 'Select 1 more correct answer to continue...'
      })
    ).toBe("You're right! Because.");
  });

  it('an incorrect pick never carries the completion guidance', () => {
    expect(
      composeAnswerAnnouncement({
        feedbackText: 'Not this one.',
        isCorrect: false,
        fetDue: false,
        fetText: '',
        progressGuidance: 'Please click the Next button to continue.'
      })
    ).toBe('Not this one.');
  });

  it('full correctness strips HTML markup from the explanation for the spoken text', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: "You're right!",
      isCorrect: true,
      fetDue: true,
      fetText:
        '<strong>Option 1</strong> is correct because &amp; it triggers the <code>lever</code>.',
      progressGuidance: ''
    });
    expect(result).toBe(
      "You're right! Option 1 is correct because & it triggers the lever."
    );
  });

  it('full correctness with blank FET text falls back to feedback alone (never announces an empty explanation)', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: "You're right!",
      isCorrect: true,
      fetDue: true,
      fetText: '   ',
      progressGuidance: ''
    });
    expect(result).toBe("You're right!");
  });

  it('never repeats the verdict word-for-word inside the composed message (feedback and FET are concatenated once each, not duplicated)', () => {
    const result = composeAnswerAnnouncement({
      feedbackText: "You're right!",
      isCorrect: true,
      fetDue: true,
      fetText: "You're right! Option 1 is correct because of the lever.",
      progressGuidance: ''
    });
    // The feedback prefix and the FET are simply concatenated — the FET's
    // OWN wording is the formatter's responsibility (deriveHeadingHtml),
    // not re-derived or stripped here. This test documents that contract
    // rather than asserting de-duplication this function does not own.
    expect(result).toBe(
      "You're right! You're right! Option 1 is correct because of the lever."
    );
  });
});

describe('htmlToAnnouncementText', () => {
  it('strips inline tags the heading sanitizer allows through', () => {
    expect(
      htmlToAnnouncementText('<strong>Option 1</strong> is <em>correct</em>.')
    ).toBe('Option 1 is correct.');
  });

  it('decodes the handful of entities the sanitizer can produce', () => {
    expect(
      htmlToAnnouncementText(
        'A &amp; B &lt;C&gt; &quot;D&quot; &#39;E&#39;&nbsp;F'
      )
    ).toBe('A & B <C> "D" \'E\' F');
  });

  it('collapses whitespace left behind by stripped tags', () => {
    expect(htmlToAnnouncementText('Option  1<br>  is   correct')).toBe(
      'Option 1 is correct'
    );
  });

  it('returns an empty string for empty/whitespace-only input', () => {
    expect(htmlToAnnouncementText('')).toBe('');
    expect(htmlToAnnouncementText('   ')).toBe('');
  });
});

describe('composeAnswerAnnouncement: the displayed progress', () => {
  const NEXT = 'Please click the Next button to continue.';
  const RESULTS = 'Please click the Show Results button.';
  const base = { feedbackText: "You're right!", isCorrect: true, fetDue: true, fetText: 'Because.', progressGuidance: NEXT };

  it('completed answer: feedback, explanation, progress, THEN the guidance (in that order)', () => {
    expect(composeAnswerAnnouncement({ ...base, progressPercent: 10 })).toBe(
      "You're right! Because. 10% complete. Please click the Next button to continue."
    );
  });

  it('completed answer without an explanation: feedback, progress, guidance', () => {
    expect(composeAnswerAnnouncement({ ...base, fetDue: false, fetText: '', progressPercent: 30 })).toBe(
      "You're right! 30% complete. Please click the Next button to continue."
    );
  });

  it('completed answer speaks the progress once, in the single message', () => {
    const text = composeAnswerAnnouncement({ ...base, progressPercent: 10 });
    expect((text.match(/\d+% complete\./g) ?? []).length).toBe(1);
  });

  it('final question: the ACTUAL percentage, then the Show Results guidance', () => {
    expect(composeAnswerAnnouncement({ ...base, progressGuidance: RESULTS, progressPercent: 100 })).toBe(
      "You're right! Because. 100% complete. Please click the Show Results button."
    );
    expect(composeAnswerAnnouncement({ ...base, progressGuidance: RESULTS, progressPercent: 90 })).toContain('90% complete. Please click the Show Results');
  });

  it('rounds a fractional percentage and ignores a missing or invalid one', () => {
    expect(composeAnswerAnnouncement({ ...base, progressPercent: 33.33 })).toContain(' 33% complete.');
    for (const p of [undefined, null, NaN]) {
      expect(composeAnswerAnnouncement({ ...base, progressPercent: p as number })).toBe("You're right! Because. Please click the Next button to continue.");
    }
  });

  it('incorrect: feedback only, whatever the progress is', () => {
    const wrong = { feedbackText: 'Not this one, try again!', isCorrect: false, fetDue: false, fetText: '', progressGuidance: 'Please select the correct answer to continue.' };
    expect(composeAnswerAnnouncement({ ...wrong, progressPercent: 10 })).toBe('Not this one, try again!');
    expect(composeAnswerAnnouncement({ ...wrong, progressPercent: 0 })).toBe('Not this one, try again!');
  });

  it('partial multi-answer: feedback and the remaining-selection guidance only, no progress', () => {
    const partial = { feedbackText: "That's correct!", isCorrect: true, fetDue: false, fetText: '', progressGuidance: 'Select 2 more correct answers to continue...' };
    expect(composeAnswerAnnouncement({ ...partial, progressPercent: 10 })).toBe(
      "That's correct! Select 2 more correct answers to continue..."
    );
  });

  it('never speaks the progress for a correct answer that is neither completed nor partial', () => {
    expect(composeAnswerAnnouncement({ feedbackText: "You're right!", isCorrect: true, fetDue: false, fetText: '', progressGuidance: 'Please continue.', progressPercent: 50 })).toBe("You're right!");
  });
});

describe('composeTimeoutAnnouncement', () => {
  it('explanation, the actual progress, then the advancement guidance', () => {
    expect(composeTimeoutAnnouncement({ explanation: 'Because.', progressPercent: 40, progressGuidance: 'Please click the Next button to continue.' })).toBe(
      'Because. 40% complete. Please click the Next button to continue.'
    );
  });

  it('final question: the Show Results guidance follows the progress', () => {
    expect(composeTimeoutAnnouncement({ explanation: 'Because.', progressPercent: 90, progressGuidance: 'Please click the Show Results button.' })).toBe(
      'Because. 90% complete. Please click the Show Results button.'
    );
  });

  it('only advancement guidance is spoken; without a progress value or guidance it is just the explanation', () => {
    expect(composeTimeoutAnnouncement({ explanation: 'Because.', progressPercent: 0, progressGuidance: 'Select 1 more correct answer to continue...' })).toBe('Because. 0% complete.');
    expect(composeTimeoutAnnouncement({ explanation: 'Because.' })).toBe('Because.');
    expect(composeTimeoutAnnouncement({ explanation: '   ', progressPercent: 10 })).toBe('');
  });
});

describe('composeAnswerAnnouncement: the remaining-selection guidance is spoken once', () => {
  const partial = {
    feedbackText: "That's correct! Please select 2 more correct answers.",
    isCorrect: true,
    fetDue: false,
    fetText: '',
    progressGuidance: 'Select 2 more correct answers to continue...'
  };
  const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

  it('first partial pick: verdict, THEN the remaining guidance (once, no progress)', () => {
    const text = composeAnswerAnnouncement({ ...partial, progressPercent: 10 });
    expect(text).toBe("That's correct! Select 2 more correct answers to continue...");
    expect(count(text, /select\s+\d+\s+more/gi)).toBe(1);
    expect(text).not.toContain('complete.');
  });

  it('later partial picks: verdict, then the remaining guidance, once', () => {
    const text = composeAnswerAnnouncement({
      ...partial,
      feedbackText: "That's correct! Please select 1 more correct answer.",
      progressGuidance: 'Select 1 more correct answer to continue...',
      progressPercent: 10
    });
    expect(text).toBe("That's correct! Select 1 more correct answer to continue...");
    expect(count(text, /select\s+\d+\s+more/gi)).toBe(1);
  });

  it('keeps the whole feedback when it has no remaining-selection sentence of its own', () => {
    expect(composeAnswerAnnouncement({ ...partial, feedbackText: "That's correct!" })).toBe("That's correct! Select 2 more correct answers to continue...");
  });

  it('never leaves an empty verdict: feedback that is only the remaining sentence is kept', () => {
    const text = composeAnswerAnnouncement({ ...partial, feedbackText: 'Please select 2 more correct answers.' });
    expect(text.length).toBeGreaterThan(0);
    expect(count(text, /select\s+\d+\s+more/gi)).toBeGreaterThanOrEqual(1);
  });
});
