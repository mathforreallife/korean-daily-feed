// "Answer by voice" controls shared by the speaking exercises (build step 6).
//
// The learner taps the mic and says the answer. The browser's ko-KR speech
// recognition checks it first; Gemini is the fallback (PLAN §5, §18). The
// logic is the pure reducer in lib/speech/machine.ts; this component owns the
// side effects:
// - the mic starts only inside a tap handler, synchronously, right after
//   cancelling TTS (iPhone rules, spec §3.6); it claims the mic first, so any
//   other session is aborted before this one opens;
// - the mic is released before anything is played (and any speak() call
//   aborts the session holding the mic, lib/audio/speak.ts);
// - leaving (unmount, "Can't speak now", answered) aborts the session, the
//   Gemini request and ignores any late result;
// - after the second miss it explains the mistake and plays the right
//   sentence, normal then slow (PLAN §18), unless listening is paused.
// - the audio session goes to 'play-and-record' only for the Gemini recorder,
//   never before the browser's recogniser (on iOS 27.2 that made every
//   recognition session deaf), and back to 'auto' once the mic is released;
// - in the Home Screen app, browser sessions that hear nothing at all twice in
//   a row make Gemini the engine for the page load when a key is usable
//   (WebKit 321436: the recogniser can start and never give a result).
// Hangul only: what was heard is shown as recognised, with lang="ko".
import { useContext, useEffect, useReducer, useRef, type MouseEvent, type ReactNode } from 'react';
import { playbackToken, speak, stopSpeaking } from '../../lib/audio/speak.ts';
import type { SpokenGrade } from '../../lib/grading/spoken.ts';
import { isPaused, useSettings } from '../../lib/settings/index.ts';
import { DEFAULT_RECOGNITION_MAX_MS, startBrowserRecognition } from '../../lib/speech/browserRecognizer.ts';
import { canRecord, SpeechEnvContext, type SpeechEnv } from '../../lib/speech/env.ts';
import { explainMistake, type ExplainPart } from '../../lib/speech/explain.ts';
import { DEFAULT_GEMINI_MODEL, transcribeWithGemini } from '../../lib/speech/gemini.ts';
import {
  breaksRecording,
  canSkip,
  canUseGemini,
  claimMic,
  clearsGeminiSession,
  disablesGemini,
  engineForTap,
  initialSpeakState,
  isBusy,
  isSilentFailure,
  MAX_SPEAK_TRIES,
  resultFor,
  speakReducer,
  triesLeft,
  type ActiveEngine,
  type ManualReason,
  type SpeakState,
} from '../../lib/speech/machine.ts';
import {
  GEMINI_NO_KEY_HINT,
  GEMINI_OFFER_LABEL,
  GEMINI_REFUSED_HINT,
  messageFor,
  SELF_GRADE_LABEL,
} from '../../lib/speech/messages.ts';
import { DEFAULT_RECORDING_MAX_MS, geminiMimeFor, startRecording } from '../../lib/speech/recorder.ts';
import {
  blockGemini,
  getSessionEngine,
  isGeminiBlocked,
  isRecordingBroken,
  markRecordingBroken,
  noteBrowserSilence,
  resetBrowserSilence,
  setSessionEngine,
  SILENT_SWITCH_AFTER,
} from '../../lib/speech/sessionEngine.ts';
import type { SpeechErrorCode } from '../../lib/speech/types.ts';
import { LEAVE_LESSON_CONFIRM, type ExerciseResult } from '../contract.ts';
import './SpeakControls.css';

const NORMAL_RATE = 0.9;
const SLOW_RATE = 0.6;
/**
 * A short beat between releasing the mic and the explain playback: iPhone
 * Safari needs a moment to move the audio back from the earpiece to the
 * loudspeaker after recording.
 */
export const EXPLAIN_PLAY_DELAY_MS = 350;

export interface SpeakControlsProps {
  /** Every accepted answer in Korean; the closest one is graded. */
  expected: string[];
  /** Called once, when the learner has answered (never in the practice variant). */
  onResult: (r: ExerciseResult) => void;
  /** True once the exercise is answered: the controls go read-only. */
  disabled: boolean;
  /** 'practice': a compact, ungraded mic (dialogue "say it" step). Default 'answer'. */
  variant?: 'answer' | 'practice';
  /** Practice variant: called with each graded try. */
  onPractice?(g: SpokenGrade): void;
  /** True while the mic is open or Gemini is checking (the exercise disables its own play buttons). */
  onBusyChange?(busy: boolean): void;
  /** Called in the mic tap, before the mic opens (e.g. the dialogue stops its own speech). */
  onBeforeMic?(): void;
}

interface Running {
  stop(): void;
  abort(): void;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

export function SpeakControls({
  expected,
  onResult,
  disabled,
  variant = 'answer',
  onPractice,
  onBusyChange,
  onBeforeMic,
}: SpeakControlsProps) {
  const env = useContext(SpeechEnvContext);
  const { settings } = useSettings();
  const apiKey = settings.geminiApiKey?.trim() ?? '';
  const model = settings.speechModel.trim() || DEFAULT_GEMINI_MODEL;
  const keyRefused = apiKey !== '' && isGeminiBlocked(apiKey, model);
  const hasKey = apiKey !== '' && !keyRefused;

  const [state, dispatch] = useReducer(speakReducer, null, () =>
    initialSpeakState({
      expected,
      variant,
      browserOk: env.recognitionCtor() !== null,
      canRecord: canRecord(env) && !isRecordingBroken(),
      hasKey,
      keyRefused,
      standalone: env.isStandalone(),
      isIOS: env.isIOS?.() ?? false,
      recordingBroken: isRecordingBroken(),
      sessionEngine: getSessionEngine(),
      disabled,
    }),
  );

  /** Bumped on every new session and on leave, so late results are ignored. */
  const generation = useRef(0);
  const running = useRef<Running | null>(null);
  const release = useRef<(() => void) | null>(null);
  const reported = useRef(false);
  /** Bumped to stop the explain playback (a new tap, leaving, answering). */
  const playGen = useRef(0);
  const autoPlayedAt = useRef(-1);
  /** True while the explain auto-play may still be speaking. */
  const autoPlaying = useRef(false);

  /** Lets go of the mic: the one-mic claim and, on iPhone, the record audio route. */
  function releaseMic() {
    release.current?.();
    release.current = null;
    env.setAudioSession?.('auto');
  }

  function abortSession() {
    generation.current++;
    const r = running.current;
    running.current = null;
    r?.abort();
    if (r) releaseMic();
  }

  /** Another mic took over, or the app is about to speak: stop this one quietly. */
  function preempted() {
    abortSession();
    dispatch({ type: 'CANCEL' });
  }

  function finishSession() {
    running.current = null;
    releaseMic();
  }

  /** Stops the explain auto-play (normal, then slow) if it is still going. */
  function stopAutoPlay() {
    playGen.current++;
    if (autoPlaying.current) {
      autoPlaying.current = false;
      stopSpeaking();
    }
  }

  // Leaving: drop the session and any late result, stop our playback.
  useEffect(
    () => () => {
      abortSession();
      if (playGen.current > 0) {
        playGen.current++;
        stopSpeaking();
      }
    },
    // abortSession only touches refs; running this on every render would abort the live session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    if (!disabled) return;
    abortSession();
    dispatch({ type: 'DISABLE' });
    // abortSession only touches refs; this must run only when `disabled` changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  useEffect(() => {
    dispatch({ type: 'CONTEXT', hasKey, keyRefused });
  }, [hasKey, keyRefused]);

  const busy = isBusy(state);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  // Answered (or left): the explanation must not go on playing over the feedback.
  useEffect(() => {
    if (state.phase === 'done') stopAutoPlay();
  }, [state.phase]);

  // Report once.
  useEffect(() => {
    if (state.phase !== 'done' || reported.current) return;
    const r = resultFor(state);
    if (!r) return;
    reported.current = true;
    onResult(r);
  }, [state, onResult]);

  // Practice: pass each graded try up.
  const lastPracticed = useRef<object | null>(null);
  useEffect(() => {
    if (state.variant !== 'practice' || !state.last || lastPracticed.current === state.last) return;
    lastPracticed.current = state.last;
    onPractice?.(state.last.grade);
  }, [state.variant, state.last, onPractice]);

  // After the second miss: play the right sentence once, normal then slow.
  // The mic is already released (the session resolved after it let go); a
  // short beat lets iPhone move the audio back to the loudspeaker. Any other
  // playback (the exercise's own buttons), a new tap or answering stops it.
  // While listening is paused nothing plays by itself: the buttons stay.
  const explainText = state.phase === 'explain' ? (state.last?.grade.best ?? '') : '';
  useEffect(() => {
    if (state.phase !== 'explain' || autoPlayedAt.current === state.tries || !explainText) return;
    autoPlayedAt.current = state.tries;
    if (isPaused('listening')) return;
    const mine = ++playGen.current;
    const live = () => playGen.current === mine;
    autoPlaying.current = true;
    env.setTimeout(() => {
      if (!live()) return;
      void (async () => {
        const first = speak(explainText, { rate: NORMAL_RATE });
        const token = playbackToken();
        await first;
        if (!live() || playbackToken() !== token) return;
        await speak(explainText, { rate: SLOW_RATE });
      })().finally(() => {
        if (live()) autoPlaying.current = false;
      });
    }, EXPLAIN_PLAY_DELAY_MS);
  }, [state.phase, state.tries, explainText, env]);

  function play(text: string, rate: number) {
    if (busy || !text) return;
    stopAutoPlay();
    void speak(text, { rate });
  }

  /** A Gemini-path error: what it means for later exercises on this page load. */
  function noteGeminiError(code: SpeechErrorCode) {
    if (disablesGemini(code)) blockGemini(apiKey, model);
    if (breaksRecording(code)) markRecordingBroken();
    if (clearsGeminiSession(code) && getSessionEngine() === 'gemini') setSessionEngine(null);
  }

  /**
   * A browser-path error. In the Home Screen app, two sessions in a row that
   * heard nothing at all make Gemini the engine for the rest of the page load
   * (when a key is usable): the recogniser may be the kind that starts and
   * never gives a result. Returns the silent run so far (0 when this one
   * heard something or failed another way, or outside the Home Screen app).
   */
  function noteBrowserError(code: SpeechErrorCode, heardSomething: boolean): number {
    if (!isSilentFailure(code, heardSomething)) {
      resetBrowserSilence();
      return 0;
    }
    if (!env.isStandalone()) return 0;
    const silent = noteBrowserSilence();
    // Switching starts a new silent run (sessionEngine.ts), so after a later
    // reset it again takes SILENT_SWITCH_AFTER in a row.
    if (silent >= SILENT_SWITCH_AFTER && hasKey && canRecord(env) && !isRecordingBroken()) setSessionEngine('gemini');
    return silent;
  }

  /** Opens the mic. Must run synchronously inside the tap handler. */
  function startMic(engine: ActiveEngine | null) {
    if (engine === null || running.current) return;
    onBeforeMic?.();
    // Cancel TTS (the prompt's auto-play, the explanation) before the mic opens.
    stopAutoPlay();
    env.stopSpeaking();
    const mine = ++generation.current;
    const stale = () => generation.current !== mine;
    // One mic at a time: abort any other session before this one starts.
    release.current = claimMic(preempted);

    if (engine === 'browser') {
      // Never 'play-and-record' here (iOS 27.2: the recogniser hears nothing).
      env.setAudioSession?.('auto');
      const ctor = env.recognitionCtor();
      if (!ctor) {
        releaseMic();
        return;
      }
      let heardSomething = false;
      // A fresh recogniser on every tap; the last one is aborted first (browserRecognizer.ts).
      const session = startBrowserRecognition(ctor, {
        maxMs: DEFAULT_RECOGNITION_MAX_MS,
        timers: env,
        onInterim: (text) => {
          heardSomething = true;
          if (!stale()) dispatch({ type: 'INTERIM', text });
        },
      });
      running.current = session;
      dispatch({ type: 'START', engine });
      void session.result.then((t) => {
        if (stale()) return;
        finishSession();
        if (t.ok) {
          resetBrowserSilence();
          dispatch({ type: 'RESULT', engine, transcripts: t.transcripts });
          return;
        }
        const silentRun = t.byUs ? 0 : noteBrowserError(t.error, heardSomething);
        dispatch({ type: 'ERROR', engine, error: t.error, byUs: t.byUs, heard: heardSomething, silentRun });
      });
      return;
    }

    // Gemini: record, release the mic, then upload. Gemini becomes the
    // page's engine once it has worked (sessionEngine.ts), or after the
    // browser heard nothing twice in a row in the Home Screen app.
    // 'play-and-record' for the recording only; releaseMic() sets 'auto'.
    env.setAudioSession?.('play-and-record');
    const recording = startRecording(env, {
      maxMs: DEFAULT_RECORDING_MAX_MS,
      onStarted: () => {
        if (!stale()) dispatch({ type: 'MIC_OPEN' });
      },
    });
    const controller = new AbortController();
    running.current = {
      stop: () => recording.stop(),
      abort: () => {
        recording.abort();
        controller.abort();
      },
    };
    dispatch({ type: 'START', engine });
    void recording.result.then(async (r) => {
      if (stale()) return;
      if (!r.ok) {
        finishSession();
        if (!r.byUs) noteGeminiError(r.error);
        dispatch({ type: 'ERROR', engine, error: r.error, byUs: r.byUs });
        return;
      }
      // The tracks are stopped: speech may use the loudspeaker again.
      env.setAudioSession?.('auto');
      dispatch({ type: 'RECORDED' });
      const t = await transcribeWithGemini(r.blob, geminiMimeFor(r.mimeType), {
        apiKey,
        model,
        fetch: env.fetch,
        signal: controller.signal,
        online: () => env.isOnline(),
      });
      if (stale()) return;
      finishSession();
      if (t.ok) {
        setSessionEngine('gemini');
        dispatch({ type: 'RESULT', engine, transcripts: t.transcripts });
        return;
      }
      if (!t.byUs) noteGeminiError(t.error);
      dispatch({ type: 'ERROR', engine, error: t.error, byUs: t.byUs });
    });
  }

  function done() {
    running.current?.stop();
    dispatch({ type: 'DONE_TAP' });
  }

  function cancel() {
    abortSession();
    dispatch({ type: 'CANCEL' });
  }

  function self(said: boolean) {
    if (state.phase === 'done') return;
    abortSession();
    stopAutoPlay();
    dispatch({ type: 'SELF', said });
  }

  const ui: Ui = {
    state,
    env,
    hasKey,
    model,
    startMic,
    done,
    cancel,
    self,
    play,
  };
  return state.variant === 'practice' ? <PracticeView {...ui} /> : <AnswerView {...ui} />;
}

// ── views ────────────────────────────────────────────────────────────────────

interface Ui {
  state: SpeakState;
  env: SpeechEnv;
  hasKey: boolean;
  model: string;
  startMic(engine: ActiveEngine | null): void;
  done(): void;
  cancel(): void;
  self(said: boolean): void;
  play(text: string, rate: number): void;
}

function MicIcon({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
      <path
        d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SpeakerIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
      <path d="M16 8.5a4.5 4.5 0 0 1 0 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** What was heard, as recognised (Hangul, or digits/Latin as they came). */
function Heard({ text, label = 'We heard:' }: { text: string; label?: string }) {
  return (
    <p className="speak-heard">
      <span className="speak-label">{label}</span>{' '}
      <span lang="ko" className="speak-heard-text">
        «{text}»
      </span>
    </p>
  );
}

const HANGUL_RUN = /([\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]+)/u;

/** English text with its Hangul letters and syllables marked lang="ko" (screen readers, the Korean font). */
function KoRuns({ text }: { text: string }) {
  const pieces = text.split(HANGUL_RUN);
  return (
    <>
      {pieces.map((p, i) =>
        i % 2 === 1 ? (
          <span key={i} lang="ko" className="ko">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
}

/** The right sentence with the sounds that were off highlighted. */
function DiffSentence({ parts, label = 'Say:' }: { parts: readonly ExplainPart[]; label?: string }) {
  return (
    <p className="speak-say">
      <span className="speak-label">{label}</span>{' '}
      <span lang="ko" className="speak-diff">
        {parts.map((p, i) => {
          if (p.kind === 'same') return <span key={i}>{p.text}</span>;
          if (p.kind === 'extra') {
            return (
              <s key={i} className="speak-extra" title="You added this">
                {p.text}
              </s>
            );
          }
          return (
            <mark key={i} className={p.kind === 'wrong' ? 'speak-wrong' : 'speak-missing'}>
              {p.text}
            </mark>
          );
        })}
      </span>
    </p>
  );
}

function diffParts(g: SpokenGrade): ExplainPart[] {
  return explainMistake(g.heard, g.best).parts;
}

function PlayButtons({ text, play, disabled }: { text: string; play: Ui['play']; disabled: boolean }) {
  return (
    <div className="speak-play">
      <button
        type="button"
        className="audio-button"
        disabled={disabled}
        onClick={() => play(text, NORMAL_RATE)}
        aria-label="Play the right sentence"
      >
        <SpeakerIcon /> Normal
      </button>
      <button
        type="button"
        className="audio-button"
        disabled={disabled}
        onClick={() => play(text, SLOW_RATE)}
        aria-label="Play the right sentence slowly"
      >
        Slow
      </button>
    </div>
  );
}

/** "Try again", with the tries left once one has been used (answer variant). */
function retryLabel(state: SpeakState): string {
  if (state.variant !== 'answer' || state.tries === 0) return 'Try again';
  const left = triesLeft(state);
  return left === 1 ? 'Try again (last try)' : `Try again (${left} left)`;
}

/**
 * What went wrong on the last graded try: what was heard, the right sentence
 * with the differences, and (after the second miss) the plain-English lines
 * and tips, then the right sentence to play. Shown on the miss screens and
 * kept under an error that follows them.
 */
function MissDetails({ state, play, explain }: { state: SpeakState; play: Ui['play']; explain: boolean }) {
  const g = state.last!.grade;
  if (!explain) {
    return (
      <>
        <Heard text={g.heard} />
        <DiffSentence parts={diffParts(g)} />
        <PlayButtons text={g.best} play={play} disabled={false} />
      </>
    );
  }
  const ex = explainMistake(g.heard, g.best);
  return (
    <>
      <Heard text={g.heard} label="You said:" />
      <DiffSentence parts={ex.parts} label="Right:" />
      {ex.lines.length > 0 && (
        <ul className="speak-lines">
          {ex.lines.map((l) => (
            <li key={l}>
              <KoRuns text={l} />
            </li>
          ))}
        </ul>
      )}
      {ex.tips.length > 0 && (
        <ul className="speak-tips">
          {ex.tips.map((t) => (
            <li key={t}>
              <strong>Tip:</strong> <KoRuns text={t} />
            </li>
          ))}
        </ul>
      )}
      <p className="speak-listen-note">Listen to the right sentence:</p>
      <PlayButtons text={g.best} play={play} disabled={false} />
    </>
  );
}

/** Where the Gemini key goes. */
const SETTINGS_HREF = '#/settings';

/**
 * "Open Settings": a real link (hash routing), styled as a button so it has a
 * 44 px target of its own instead of an inline link inside a sentence.
 * Settings is outside the lesson, so it asks first, like the lesson's close
 * button: leaving drops the lesson's place (the answers so far are saved).
 */
function SettingsLink() {
  function leave(e: MouseEvent<HTMLAnchorElement>) {
    if (!window.confirm(LEAVE_LESSON_CONFIRM)) {
      e.preventDefault();
      return;
    }
    stopSpeaking();
  }
  return (
    <a className="button speak-settings-link" href={SETTINGS_HREF} onClick={leave}>
      Open Settings
    </a>
  );
}

/** The text sends the learner to this app's Settings (not the iPhone's). */
function pointsToAppSettings(text: string): boolean {
  return text.includes('Settings → Speech recognition') || text.endsWith('in Settings.');
}

/** Manual-mode reasons whose fix is in Settings (add or check the key). */
const SETTINGS_REASONS: readonly ManualReason[] = ['home-screen', 'no-recognition', 'key-refused'];

/**
 * Why speech can't be checked (manual mode), leading with what works. Only
 * the reasons with no key saved suggest adding one.
 */
function manualText(reason: ManualReason, standalone: boolean): string {
  const reopen = standalone ? 'Close the app and open it again.' : 'Reload the page to try again.';
  switch (reason) {
    case 'home-screen':
      return 'Speech checking isn’t available in the Home Screen app on this iPhone. Add a free Gemini key in Settings → Speech recognition, or open the app in Safari.';
    case 'no-recognition':
      return 'Speech checking isn’t available in this browser. Add a free Gemini key in Settings → Speech recognition to check your speaking.';
    case 'no-engine':
      return 'Speech checking isn’t available here: this browser can’t recognise speech or record audio.';
    case 'key-refused':
      return 'Gemini didn’t accept your saved key or model. Check them in Settings → Speech recognition.';
    case 'gemini-off':
      return `Gemini is off after an error. ${reopen}`;
    case 'recording-broken':
      return `This page can’t record right now. ${reopen}`;
  }
}

/** One short line for the dialogue's practice mic in manual mode (under "Say it out loud."). */
function practiceManualText(reason: ManualReason): string {
  switch (reason) {
    case 'home-screen':
      return 'It can’t be checked in the Home Screen app. Add a Gemini key in Settings to check it.';
    case 'no-recognition':
      return 'It can’t be checked in this browser. Add a Gemini key in Settings to check it.';
    case 'key-refused':
      return 'It can’t be checked: Gemini didn’t accept your saved key or model.';
    default:
      return 'It can’t be checked here right now.';
  }
}

function ListeningView({ state, done, cancel, compact }: Ui & { compact?: boolean }) {
  const gemini = state.listeningEngine === 'gemini';
  if (state.phase === 'processing') {
    return (
      <div className="speak-status" role="status">
        <span className="speak-spinner" aria-hidden="true" />
        <p className="speak-status-text">Checking…</p>
        <button type="button" className="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    );
  }
  const ms = gemini ? DEFAULT_RECORDING_MAX_MS : DEFAULT_RECOGNITION_MAX_MS;
  // Gemini: the recording (and its time limit) only starts once the mic is
  // granted; until then the permission prompt may be up.
  const waiting = gemini && state.waitingForMic;
  const status = state.stopping
    ? 'Checking…'
    : waiting
      ? 'Waiting for the microphone…'
      : gemini
        ? 'Recording… say it now'
        : 'Listening… say it now';
  return (
    <div className={compact ? 'speak-listening compact' : 'speak-listening'}>
      <div
        className={waiting ? 'speak-mic listening waiting' : 'speak-mic listening'}
        aria-hidden="true"
        style={{ ['--listen-ms' as string]: `${ms}ms` }}
      >
        <MicIcon size={compact ? 22 : 30} />
        {!waiting && <span className="speak-ring" />}
      </div>
      <p className="speak-status-text" role="status">
        {status}
      </p>
      <p className="speak-interim" lang="ko" aria-live="polite">
        {state.interim}
      </p>
      <div className="speak-actions">
        <button type="button" className="button primary" onClick={done} disabled={state.stopping || waiting}>
          Done
        </button>
        {/* Back out without it counting as an error (an accidental tap, or to hear the sentence again). */}
        <button type="button" className="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ErrorBox(props: Ui & { compact?: boolean }) {
  const { state, env, hasKey, model, startMic, compact } = props;
  if (!state.error) return null;
  const msg = messageFor(state.error, {
    standalone: env.isStandalone(),
    // Only suggest Gemini when it can actually be used now.
    hasKey: hasKey && state.canRecord && !state.geminiOff,
    isIOS: env.isIOS?.() ?? false,
    model,
    engine: state.listeningEngine ?? 'browser',
    browserAvailable: env.recognitionCtor() !== null,
    stuck: state.stuck,
  });
  const retry = engineForTap(state);
  const settingsLink =
    !compact && (state.offer === 'no-key' || state.offer === 'key-refused' || pointsToAppSettings(msg.body));
  return (
    <div className="speak-error" role="alert">
      <p className="speak-error-title">{msg.title}</p>
      {!compact && (
        <p className="speak-error-body">
          <KoRuns text={msg.body} />
        </p>
      )}
      {state.offer === 'no-key' && !compact && (
        <p className="speak-hint">{GEMINI_NO_KEY_HINT}</p>
      )}
      {state.offer === 'key-refused' && !compact && (
        <p className="speak-hint">{GEMINI_REFUSED_HINT}</p>
      )}
      <div className="speak-actions">
        {canUseGemini(state) && (
          <button type="button" className="button primary" onClick={() => startMic('gemini')}>
            {GEMINI_OFFER_LABEL}
          </button>
        )}
        {retry !== null && (
          <button
            type="button"
            className={canUseGemini(state) ? 'button' : 'button primary'}
            onClick={() => startMic(retry)}
          >
            {retryLabel(state)}
          </button>
        )}
        {settingsLink && <SettingsLink />}
      </div>
    </div>
  );
}

function AnswerView(ui: Ui) {
  const { state, startMic, self, play } = ui;
  const tapEngine = engineForTap(state);
  // The explanation is long: bring the last-try button into view on a phone.
  const explainActions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.phase !== 'explain') return;
    explainActions.current?.scrollIntoView?.({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [state.phase]);
  const skip = canSkip(state) ? (
    <button type="button" className="button speak-skip" onClick={() => self(true)}>
      {SELF_GRADE_LABEL}
    </button>
  ) : null;

  let body: ReactNode;
  switch (state.phase) {
    case 'idle':
      body = (
        <>
          {state.tries > 0 && (
            <p className="speak-try">
              Try {state.tries + 1} of {MAX_SPEAK_TRIES}
            </p>
          )}
          <MicButton engine={tapEngine} onTap={() => startMic(tapEngine)} />
          {skip && <div className="speak-actions">{skip}</div>}
        </>
      );
      break;
    case 'listening':
    case 'processing':
      body = <ListeningView {...ui} />;
      break;
    case 'feedback': {
      const g = state.last!.grade;
      body = (
        <>
          <p className={`speak-verdict ${g.band}`} role="status">
            {g.band === 'close' ? 'Almost! Listen and try again.' : 'Not quite. Listen and try again.'}
          </p>
          <MissDetails state={state} play={play} explain={false} />
          <div className="speak-actions">
            {tapEngine !== null && (
              <button type="button" className="button primary" onClick={() => startMic(tapEngine)}>
                <MicIcon size={20} /> Try again ({triesLeft(state)} left)
              </button>
            )}
            {skip}
          </div>
        </>
      );
      break;
    }
    case 'explain': {
      body = (
        <div className="speak-explain">
          <p className="speak-verdict wrong" role="status">
            Not quite yet. Here is what was different.
          </p>
          <MissDetails state={state} play={play} explain />
          <div className="speak-actions" ref={explainActions}>
            {tapEngine !== null && (
              <button type="button" className="button primary" onClick={() => startMic(tapEngine)}>
                <MicIcon size={20} /> Try again (last try)
              </button>
            )}
            {skip}
          </div>
        </div>
      );
      break;
    }
    case 'error':
      // An error on a later try keeps the last miss (and the explanation) on screen.
      body = (
        <>
          <ErrorBox {...ui} />
          {state.last && (
            <div className="speak-explain">
              <MissDetails state={state} play={play} explain={state.tries === 2} />
            </div>
          )}
          {skip && <div className="speak-actions">{skip}</div>}
        </>
      );
      break;
    case 'manual':
      body = (
        <>
          <p className="speak-manual">{manualText(state.manualReason ?? 'no-recognition', state.standalone)}</p>
          {SETTINGS_REASONS.includes(state.manualReason ?? 'no-recognition') && (
            <div className="speak-actions">
              <SettingsLink />
            </div>
          )}
          <div className="action-bar">
            <button type="button" className="button" onClick={() => self(false)}>
              I couldn't
            </button>
            <button type="button" className="button primary" onClick={() => self(true)}>
              I said it
            </button>
          </div>
        </>
      );
      break;
    case 'done':
      body = <DoneView state={state} />;
      break;
  }

  return (
    <div className={`speak-controls phase-${state.phase}`} data-phase={state.phase}>
      {body}
    </div>
  );
}

function DoneView({ state }: { state: SpeakState }) {
  switch (state.outcome) {
    case 'correct': {
      const g = state.last!.grade;
      return (
        <div className="speak-done correct">
          <Heard text={g.heard} label="✓ We heard:" />
          {!g.exact && <DiffSentence parts={diffParts(g)} label="Right:" />}
        </div>
      );
    }
    case 'wrong': {
      const g = (state.best ?? state.last)!.grade;
      return (
        <div className="speak-done wrong">
          <Heard text={g.heard} />
          <DiffSentence parts={diffParts(g)} label="Right:" />
        </div>
      );
    }
    case 'self':
      return <p className="speak-done-note">You marked this as said.</p>;
    case 'self-no':
      return <p className="speak-done-note">You marked this as not said yet.</p>;
    default:
      return (
        <button type="button" className="speak-mic" disabled aria-label="Answered">
          <MicIcon />
        </button>
      );
  }
}

function MicButton({ engine, onTap }: { engine: ActiveEngine | null; onTap: () => void }) {
  const label = engine === 'gemini' ? 'Tap to record' : 'Tap and say it';
  return (
    <div className="speak-start">
      <button type="button" className="speak-mic" onClick={onTap} disabled={engine === null} aria-label={label}>
        <MicIcon />
      </button>
      <span className="speak-mic-label" aria-hidden="true">
        {label}
      </span>
    </div>
  );
}

function PracticeView(ui: Ui) {
  const { state, startMic } = ui;
  const tapEngine = engineForTap(state);
  if (state.phase === 'done') return null;
  if (state.phase === 'manual') {
    // Nothing can check speech: one short line instead of the mic.
    return (
      <div className="speak-controls practice phase-manual" data-phase="manual">
        <p className="speak-practice-note">{practiceManualText(state.manualReason ?? 'no-recognition')}</p>
      </div>
    );
  }
  let body: ReactNode = null;
  if (isBusy(state)) body = <ListeningView {...ui} compact />;
  else if (state.phase === 'error') body = <ErrorBox {...ui} compact />;
  else if (state.phase === 'feedback' && state.last) {
    const g = state.last.grade;
    body =
      g.band === 'correct' ? (
        <p className="speak-practice-result correct" role="status">
          <span aria-hidden="true">✓ </span>
          <span lang="ko">«{g.heard}»</span>
        </p>
      ) : (
        <div className="speak-practice-result" role="status">
          <p className={`speak-verdict ${g.band}`}>{g.band === 'close' ? 'Almost!' : 'Not quite.'}</p>
          <Heard text={g.heard} />
          <DiffSentence parts={diffParts(g)} />
        </div>
      );
  }
  return (
    <div className={`speak-controls practice phase-${state.phase}`} data-phase={state.phase}>
      {body}
      {!isBusy(state) && tapEngine !== null && state.phase !== 'error' && (
        <button type="button" className="button speak-practice-mic" onClick={() => startMic(tapEngine)}>
          <MicIcon size={20} /> {state.tries > 0 ? 'Say it again' : 'Say it'}
        </button>
      )}
    </div>
  );
}
