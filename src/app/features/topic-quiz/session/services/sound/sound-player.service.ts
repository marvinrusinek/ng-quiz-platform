import {
  inject,
  injectAsync,
  Injector,
  runInInjectionContext,
  Service
} from '@angular/core';

import type { SoundService } from './sound.service';

import { swallow } from '@shared/utils/error-logging';

/** One try plus one retry. Sound is a nicety: after that the quiz simply stays silent (a reload tries again). */
const MAX_LOAD_ATTEMPTS = 2;

/**
 * The ONLY thing eager code may depend on for sound.
 *
 * `SoundService` pulls in the Howler audio library, so it must stay out of the initial bundle: it is imported here with a type-only
 * import and loaded on demand through Angular's `injectAsync()` (its own lazy chunk). Everything below is fire-and-forget: a sound can
 * never throw into, delay or block the quiz, its timers, navigation or answer selection.
 *
 *  - One loading operation is shared by every caller (`loading`); once loaded, cues play synchronously on the same tick as before.
 *  - A failed load is swallowed and retried once, on a later request; after that the quiz stays silent.
 *  - A cue that had to wait for the chunk is DROPPED if it is no longer relevant when the chunk arrives: a reset (new attempt) bumps
 *    `generation`, and the caller can pass `stillCurrent` (for example "still on the same question") for navigation.
 */
@Service()
export class SoundPlayerService {
  private readonly injector = inject(Injector);

  private resolveSound = this.createResolver();
  private service: SoundService | null = null;
  private loading: Promise<SoundService | null> | null = null;
  private attempts = 0;
  /** Bumped by every reset; a cue queued before it belongs to a previous attempt and is never played. */
  private generation = 0;

  /** Start loading (and so initialising) the audio layer ahead of the first cue. Safe to call any number of times. */
  preload(): void {
    void this.load();
  }

  play(soundName: string, stillCurrent?: () => boolean): void {
    this.enqueue((sound) => sound.play(soundName), stillCurrent);
  }

  /**
   * Verdict keys whose cue has already sounded in this run, or that belong to an answer given BEFORE this page load (a restored answer).
   * They are never sounded again. It lives here, not in `SoundService`, so recording a restored answer never loads the audio layer.
   * Cleared by a reset (a new run hears its answers again).
   */
  private readonly heardVerdictKeys = new Set<string>();

  /**
   * Record that this verdict's cue must not sound: the answer was restored (a refresh) or revisited, not given now. Loads nothing.
   */
  markVerdictHeard(key: string): void {
    if (key) this.heardVerdictKeys.add(key);
  }

  playAuthorizedVerdict(
    key: string,
    isCorrect: boolean,
    stillCurrent?: () => boolean
  ): void {
    if (this.heardVerdictKeys.has(key)) return;
    this.enqueue((sound) => {
      // Remembered only when the cue really runs (still current, same run), so a late verdict that was dropped can still sound later.
      this.heardVerdictKeys.add(key);
      sound.playAuthorizedVerdict(key, isCorrect);
    }, stillCurrent);
  }

  /**
   * Stop the answer cues that are playing right now. A no-op until the audio layer has loaded: nothing can be
   * playing before then, and stopping must never be the reason Howler is fetched.
   */
  stopCues(): void {
    try {
      this.service?.stopCues();
    } catch (err: unknown) {
      swallow('sound-player.service#stopCues', err);
    }
  }

  /**
   * Capture the current run. The returned check is false once a reset (Restart / new attempt) has happened, so a
   * verdict that was submitted in one run can never sound in the next.
   */
  captureRun(): () => boolean {
    const generation = this.generation;
    return () => generation === this.generation;
  }

  /** A new run must be able to hear its answers again; cues still waiting for the audio layer belong to the old run and are dropped. */
  resetAuthorizedVerdictSounds(): void {
    this.generation++;
    this.heardVerdictKeys.clear();
    try {
      this.service?.resetAuthorizedVerdictSounds();
    } catch (err: unknown) {
      swallow('sound-player.service#reset', err);
    }
  }

  private enqueue(
    action: (sound: SoundService) => void,
    stillCurrent?: () => boolean
  ): void {
    const generation = this.generation;
    const run = (sound: SoundService): void => {
      try {
        if (generation !== this.generation) return; // a reset happened while this cue was waiting
        if (stillCurrent && !stillCurrent()) return; // the user has moved on
        action(sound);
      } catch (err: unknown) {
        swallow('sound-player.service#play', err);
      }
    };

    if (this.service) {
      run(this.service);
      return;
    }
    void this.load().then((sound) => {
      if (sound) run(sound);
    });
  }

  private load(): Promise<SoundService | null> {
    if (this.service) return Promise.resolve(this.service);
    if (this.loading) return this.loading; // concurrent requests share ONE loading operation
    if (this.attempts >= MAX_LOAD_ATTEMPTS) return Promise.resolve(null);

    this.attempts++;
    this.loading = this.resolveSound()
      .then((sound) => {
        this.service = sound;
        return sound;
      })
      .catch((err: unknown) => {
        swallow('sound-player.service#load', err);
        this.loading = null;
        // injectAsync caches a rejected import for good, so a retry needs a fresh loader.
        this.resolveSound = this.createResolver();
        return null;
      });
    return this.loading;
  }

  private createResolver(): () => Promise<SoundService> {
    return runInInjectionContext(this.injector, () =>
      injectAsync(() => import('./sound.service').then((m) => m.SoundService))
    );
  }
}
