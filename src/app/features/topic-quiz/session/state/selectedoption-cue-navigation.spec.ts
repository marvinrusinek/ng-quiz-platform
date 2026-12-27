/**
 * The REAL navigation hook: leaving a question (the displayed question index changes) stops the previous question's answer cue.
 * Built through the DI container with the real QuizService and SelectedOptionService; only the audio player is a spy.
 */
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';

import { QuizService } from '@features/topic-quiz/session/data/quiz.service';
import { SoundPlayerService } from '@features/topic-quiz/session/services/sound/sound-player.service';

import { SelectedOptionService } from './selectedoption.service';

function boot() {
  localStorage.clear();
  sessionStorage.clear();
  const sound = {
    stopCues: jest.fn(),
    playAuthorizedVerdict: jest.fn(),
    captureRun: jest.fn(() => () => true),
    resetAuthorizedVerdictSounds: jest.fn(),
    play: jest.fn(),
    preload: jest.fn()
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => null } }, params: of({}) } },
      { provide: SoundPlayerService, useValue: sound }
    ]
  });
  const quiz = TestBed.inject(QuizService);
  TestBed.inject(SelectedOptionService); // constructing it installs the subscription under test
  sound.stopCues.mockClear(); // ignore the initial emission
  return { quiz, sound };
}

describe('SelectedOptionService — navigation stops the previous question\'s answer cue', () => {
  it('moving to another question stops the cue', () => {
    const { quiz, sound } = boot();
    quiz.currentQuestionIndex = 1;
    expect(sound.stopCues).toHaveBeenCalledTimes(1);
  });

  it('Previous (moving back) stops it too', () => {
    const { quiz, sound } = boot();
    quiz.currentQuestionIndex = 2;
    quiz.currentQuestionIndex = 1;
    expect(sound.stopCues).toHaveBeenCalledTimes(2);
  });

  it('re-publishing the SAME index does not stop a cue that is still the current question\'s', () => {
    const { quiz, sound } = boot();
    quiz.currentQuestionIndex = 1;
    sound.stopCues.mockClear();
    quiz.currentQuestionIndex = 1;
    expect(sound.stopCues).not.toHaveBeenCalled();
  });
});
