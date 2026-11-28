import { useContext, useEffect, useId, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  canSpeak,
  listKoreanVoices,
  previewVoice,
  stopSpeaking,
  subscribeVoices,
  PREVIEW_TEXT,
  type KoreanVoiceInfo,
  type VoiceQuality,
} from '../lib/audio/speak';
import {
  DEFAULT_SPEECH_MODEL,
  formatPauseTime,
  getVoicePreferences,
  isRetiringModel,
  MAX_SPEECH_RATE,
  MIN_SPEECH_RATE,
  normalizeSpeechModel,
  SPEECH_MODEL_SUGGESTIONS,
  usePauses,
  useSettings,
  type AppSettings,
  type PauseKind,
} from '../lib/settings';
import { playSfx, sfxSupported, unlockSfx, type SfxName } from '../lib/audio/sfx';
import { replayClass } from '../lib/ui';
import { recognitionAvailability, SpeechEnvContext } from '../lib/speech/env';
import { startBrowserRecognition } from '../lib/speech/browserRecognizer';
import { testGeminiKey } from '../lib/speech/gemini';
import { messageFor } from '../lib/speech/messages';
import type { Session } from '../lib/speech/types';
import './SettingsScreen.css';

const QUALITY_LABEL: Record<VoiceQuality, string> = {
  premium: 'Premium',
  enhanced: 'Enhanced',
  standard: 'Standard',
};

const NEW_WORD_CHOICES: readonly (number | null)[] = [null, 0, 1, 2, 3];

/** Settings: voice, sounds, speech recognition, pauses, typing, lessons and account (PLAN §8, §16, §17). */
export function SettingsScreen({ email }: { email: string | undefined }) {
  const { settings, update } = useSettings();

  return (
    <section className="screen settings">
      <h1>Settings</h1>
      <VoiceSection settings={settings} update={update} />
      <SoundSection settings={settings} update={update} />
      <SpeechSection settings={settings} update={update} />
      <PausesSection />
      <TypingSection settings={settings} update={update} />
      <LessonsSection settings={settings} update={update} />
      <AccountSection email={email} />
    </section>
  );
}

interface SectionProps {
  settings: AppSettings;
  update(patch: Partial<AppSettings>): void;
}

// ── Voice ────────────────────────────────────────────────────────────────────

function useKoreanVoices(): KoreanVoiceInfo[] {
  const [voices, setVoices] = useState<KoreanVoiceInfo[]>(() => listKoreanVoices());
  useEffect(() => {
    const refresh = () => setVoices(listKoreanVoices());
    const unsubscribe = subscribeVoices(refresh);
    // Some browsers fill the list a moment later without an event.
    const t = setTimeout(refresh, 800);
    return () => {
      unsubscribe();
      clearTimeout(t);
    };
  }, []);
  return voices;
}

function VoiceSection({ settings, update }: SectionProps) {
  const voices = useKoreanVoices();
  const rateId = useId();
  const groupName = useId();
  const [playing, setPlaying] = useState(false);
  const speechOk = canSpeak();

  useEffect(() => () => stopSpeaking(), []);

  // What Automatic would use: the best Korean voice here (the list is best first),
  // not the voice in use now, which may be the one the learner picked.
  const best = voices[0]?.name ?? null;
  // The chosen voice (or one picked on the other device) if this device has it; otherwise "Automatic".
  const selected = getVoicePreferences().find((n) => voices.some((v) => v.name === n)) ?? null;

  async function play(name: string | null) {
    setPlaying(true);
    try {
      await previewVoice(name);
    } finally {
      setPlaying(false);
    }
  }

  function choose(name: string | null) {
    update({ voiceName: name });
    void play(name); // a tap, so audio is allowed
  }

  return (
    <section className="settings-section" aria-labelledby="settings-voice">
      <h2 id="settings-voice">Voice</h2>
      {!speechOk ? (
        <p className="muted">This browser can’t read text out loud.</p>
      ) : (
        <>
          <fieldset className="settings-voices">
            <legend className="settings-label">Korean voice</legend>
            <label className="settings-voice">
              <input type="radio" name={groupName} checked={selected === null} onChange={() => choose(null)} />
              <span className="settings-voice-text">
                <span className="settings-voice-name">Automatic</span>
                <span className="muted settings-voice-sub">
                  {best ? `Best available: ${best}` : 'Best available voice'}
                </span>
              </span>
            </label>
            {voices.map((v) => (
              <label key={`${v.name}|${v.lang}`} className="settings-voice">
                <input type="radio" name={groupName} checked={selected === v.name} onChange={() => choose(v.name)} />
                <span className="settings-voice-text">
                  <span className="settings-voice-name">{v.name}</span>
                  <span className="settings-voice-sub">
                    <span className={`settings-badge settings-badge-${v.quality}`}>{QUALITY_LABEL[v.quality]}</span>
                    <span className="muted">{v.local ? 'On this device' : 'Online'}</span>
                  </span>
                </span>
              </label>
            ))}
            {voices.length === 0 && (
              <p className="muted settings-note">
                No Korean voice found yet. Voices can take a moment to load; see the notes below to install one.
              </p>
            )}
          </fieldset>

          <div className="settings-preview">
            <button className="button" type="button" onClick={() => void play(selected)} disabled={playing}>
              <SpeakerIcon />
              {playing ? 'Playing…' : 'Preview'}
            </button>
            <span lang="ko" className="settings-preview-text">
              {PREVIEW_TEXT}
            </span>
          </div>

          <div className="settings-field">
            <label className="settings-label" htmlFor={rateId}>
              Speed <span className="muted settings-value">{settings.speechRate.toFixed(2)}×</span>
            </label>
            <input
              id={rateId}
              className="settings-range"
              type="range"
              min={MIN_SPEECH_RATE}
              max={MAX_SPEECH_RATE}
              step={0.05}
              value={settings.speechRate}
              onChange={(e) => update({ speechRate: Number(e.target.value) })}
            />
            <div className="settings-range-ends muted" aria-hidden="true">
              <span>Slower</span>
              <span>Normal 0.90</span>
              <span>Faster</span>
            </div>
          </div>
        </>
      )}

      <details className="settings-help">
        <summary>How to get a better Korean voice</summary>
        <ul>
          <li>
            <strong>iPhone:</strong> Settings → Accessibility → Spoken Content → Voices → Korean, then download “Yuna
            (Enhanced)” or a Premium voice. Come back here and pick it.
          </li>
          <li>
            <strong>Windows:</strong> Microsoft Edge has natural online voices (SunHi, InJoon). Chrome offers “Google
            한국의”.
          </li>
          <li>After installing a voice, reload the app so the browser lists it.</li>
        </ul>
      </details>
    </section>
  );
}

// ── Sound effects ────────────────────────────────────────────────────────────

const SFX_PREVIEW: readonly { name: SfxName; label: string }[] = [
  { name: 'correct', label: 'Right answer' },
  { name: 'almost', label: 'Almost' },
  { name: 'wrong', label: 'Wrong answer' },
  { name: 'complete', label: 'Lesson done' },
];

function SoundSection({ settings, update }: SectionProps) {
  const supported = sfxSupported();
  const [next, setNext] = useState(0);
  const [played, setPlayed] = useState<string | null>(null);

  function play() {
    const item = SFX_PREVIEW[next % SFX_PREVIEW.length];
    if (!item) return;
    unlockSfx(); // a tap, so audio may start
    playSfx(item.name);
    setPlayed(item.label);
    setNext((n) => (n + 1) % SFX_PREVIEW.length);
  }

  return (
    <section className="settings-section" aria-labelledby="settings-sounds">
      <h2 id="settings-sounds">Sounds</h2>
      <Toggle
        label="Sound effects"
        hint="Short sounds for taps and for right, almost and wrong answers. The Korean voice is not affected."
        checked={settings.soundEffects}
        onChange={(v) => {
          update({ soundEffects: v });
          if (v) {
            unlockSfx();
            playSfx('pop');
          }
        }}
      />
      {supported ? (
        <div className="settings-preview">
          <button className="button" type="button" onClick={play} disabled={!settings.soundEffects}>
            <SpeakerIcon />
            Play
          </button>
          <span className="muted" role="status">
            {!settings.soundEffects
              ? 'Sound effects are off.'
              : played
                ? `Played: ${played}`
                : 'Each tap plays the next sound.'}
          </span>
        </div>
      ) : (
        <p className="muted settings-note">This browser can’t play sound effects.</p>
      )}
    </section>
  );
}

// ── Speech recognition ───────────────────────────────────────────────────────

/** PLAN §18: the learner is in the EEA, so Google's paid-tier data terms apply even on the free quota. */
const GEMINI_DATA_NOTE =
  'Clips of your spoken answers go to Google only when Gemini checks them. You’re in the EEA, so Google’s paid-tier data terms apply even on the free quota: Google doesn’t use your clips to improve its products, but keeps them for a short time to check for abuse. Don’t say anything private.';

type KeyTest =
  | { phase: 'idle' }
  | { phase: 'testing' }
  | { phase: 'ok'; model: string }
  | { phase: 'error'; title: string; body: string };

type MicTest =
  | { phase: 'idle' }
  | { phase: 'listening'; heard: string }
  | { phase: 'heard'; text: string }
  | { phase: 'error'; title: string; body: string };

function SpeechSection({ settings, update }: SectionProps) {
  const env = useContext(SpeechEnvContext);
  const keyId = useId();
  const keyHelpId = useId();
  const modelId = useId();
  const modelListId = useId();
  const modelHintId = useId();
  const [keyDraft, setKeyDraft] = useState(settings.geminiApiKey ?? '');
  const [shownKey, setShownKey] = useState(settings.geminiApiKey);
  const [showKey, setShowKey] = useState(false);
  const [saved, setSaved] = useState(false);
  const [modelDraft, setModelDraft] = useState(settings.speechModel);
  const [shownModel, setShownModel] = useState(settings.speechModel);
  const [keyTest, setKeyTest] = useState<KeyTest>({ phase: 'idle' });
  const keyTestRun = useRef<AbortController | null>(null);

  // When the server copy arrives, refresh the fields (React's "adjust state on prop change" pattern).
  if (settings.geminiApiKey !== shownKey) {
    setShownKey(settings.geminiApiKey);
    setKeyDraft(settings.geminiApiKey ?? '');
    setKeyTest({ phase: 'idle' });
  }
  if (settings.speechModel !== shownModel) {
    setShownModel(settings.speechModel);
    setModelDraft(settings.speechModel);
  }

  // Leaving the screen cancels a key test that is still running.
  useEffect(() => () => keyTestRun.current?.abort(), []);

  const keyChanged = keyDraft.trim() !== (settings.geminiApiKey ?? '');
  // "Test key" tests the typed key when it changed, the saved one otherwise.
  const keyToTest = keyChanged ? keyDraft.trim() : (settings.geminiApiKey ?? '');
  const modelToUse = normalizeSpeechModel(modelDraft);
  const retiring = isRetiringModel(modelDraft);

  function resetKeyTest() {
    keyTestRun.current?.abort();
    keyTestRun.current = null;
    setKeyTest({ phase: 'idle' });
  }

  function saveKey() {
    update({ geminiApiKey: keyDraft.trim() || null });
    setSaved(true);
  }

  function saveModel() {
    const m = normalizeSpeechModel(modelDraft);
    setModelDraft(m);
    if (m !== settings.speechModel) update({ speechModel: m });
  }

  async function testKey() {
    if (!keyToTest) return;
    keyTestRun.current?.abort();
    const run = new AbortController();
    keyTestRun.current = run;
    const model = modelToUse;
    setKeyTest({ phase: 'testing' });
    // The key goes only into the request header (gemini.ts); results are codes, never the key.
    const r = await testGeminiKey({
      apiKey: keyToTest,
      model,
      fetch: env.fetch,
      online: () => env.isOnline(),
      signal: run.signal,
    });
    if (keyTestRun.current !== run) return; // cancelled, or a newer test started
    keyTestRun.current = null;
    if (r.ok) {
      setKeyTest({ phase: 'ok', model });
      return;
    }
    const m = messageFor(r.error, {
      standalone: env.isStandalone(),
      hasKey: true,
      isIOS: env.isIOS?.() ?? false,
      model,
      engine: 'gemini',
    });
    // We're already in Settings, so don't send the learner here again.
    const body = r.error === 'gemini-key' ? 'Check that you copied the whole key, with nothing extra.' : m.body;
    setKeyTest({ phase: 'error', title: m.title, body });
  }

  return (
    <section className="settings-section" aria-labelledby="settings-speech">
      <h2 id="settings-speech">Speech recognition</h2>
      <p className="muted settings-note">
        Speaking exercises use {env.isIOS?.() ? 'Safari’s' : 'this browser’s'} own Korean recognition first. A free
        Gemini API key is only used as the fallback when that isn’t available. The key is stored only in your own
        settings row (no one else can read it) and on this device.
      </p>

      <SpeechStatus hasKey={settings.geminiApiKey !== null} />

      <form
        className="settings-field"
        onSubmit={(e) => {
          e.preventDefault();
          saveKey();
        }}
      >
        <label className="settings-label" htmlFor={keyId}>
          Gemini API key
        </label>
        <div className="settings-key-row">
          <input
            id={keyId}
            className="settings-input"
            type={showKey ? 'text' : 'password'}
            value={keyDraft}
            placeholder="Not set"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={keyHelpId}
            onChange={(e) => {
              setKeyDraft(e.target.value);
              setSaved(false);
              resetKeyTest();
            }}
          />
          <button
            className="button"
            type="button"
            aria-pressed={showKey}
            aria-label={showKey ? 'Hide key' : 'Show key'}
            onClick={() => setShowKey((s) => !s)}
          >
            {showKey ? 'Hide' : 'Show'}
          </button>
        </div>
        <span id={keyHelpId} className="muted settings-hint">
          Get a free key in Google AI Studio (aistudio.google.com) → Get API key. Optional: restrict it to the Generative
          Language API and this site’s address.
        </span>
        <div className="settings-actions">
          <button className="button primary" type="submit" disabled={!keyChanged}>
            Save key
          </button>
          <button
            className="button"
            type="button"
            disabled={!keyToTest || keyTest.phase === 'testing'}
            onClick={() => void testKey()}
          >
            {keyTest.phase === 'testing' ? 'Testing…' : 'Test key'}
          </button>
          {settings.geminiApiKey && (
            <button
              className="button"
              type="button"
              onClick={() => {
                setKeyDraft('');
                update({ geminiApiKey: null });
                setSaved(false);
                resetKeyTest();
              }}
            >
              Remove key
            </button>
          )}
          {saved && !keyChanged && (
            <span className="settings-status" role="status">
              Saved
            </span>
          )}
        </div>
        <div className="settings-result" role="status" aria-live="polite">
          {keyTest.phase === 'ok' && <span className="settings-status">Key works with {keyTest.model}.</span>}
          {keyTest.phase === 'error' && (
            <span className="settings-problem">
              <strong>{keyTest.title}</strong> {keyTest.body}
            </span>
          )}
        </div>
      </form>

      <div className="settings-field">
        <label className="settings-label" htmlFor={modelId}>
          Gemini model
        </label>
        <input
          id={modelId}
          className="settings-input"
          type="text"
          list={modelListId}
          value={modelDraft}
          placeholder={DEFAULT_SPEECH_MODEL}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={modelHintId}
          onChange={(e) => {
            setModelDraft(e.target.value);
            resetKeyTest(); // a result names the model it tested
          }}
          onBlur={saveModel}
          onKeyDown={(e) => {
            if (e.key === 'Enter') saveModel();
          }}
        />
        <datalist id={modelListId}>
          {SPEECH_MODEL_SUGGESTIONS.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <span id={modelHintId} className="muted settings-hint">
          Default: {DEFAULT_SPEECH_MODEL}
        </span>
        {retiring && (
          <div className="settings-warning" role="alert">
            <span>This model is being retired (1 Dec 2026). Use the default.</span>
            <button
              className="button"
              type="button"
              onClick={() => {
                setModelDraft(DEFAULT_SPEECH_MODEL);
                if (settings.speechModel !== DEFAULT_SPEECH_MODEL) update({ speechModel: DEFAULT_SPEECH_MODEL });
              }}
            >
              Use the default
            </button>
          </div>
        )}
      </div>

      <p className="muted settings-note settings-data-note">{GEMINI_DATA_NOTE}</p>
    </section>
  );
}

/**
 * What this device can do: browser recognition (and a tap-to-test), plus
 * whether a Gemini key is saved (spec §4). The mic only starts from the tap.
 */
function SpeechStatus({ hasKey }: { hasKey: boolean }) {
  const env = useContext(SpeechEnvContext);
  const availability = recognitionAvailability(env);
  const isIOS = env.isIOS?.() ?? false;
  const [mic, setMic] = useState<MicTest>({ phase: 'idle' });
  const session = useRef<Session | null>(null);

  // Leaving the screen stops the mic.
  useEffect(
    () => () => {
      session.current?.abort();
      session.current = null;
    },
    [],
  );

  async function listen() {
    const ctor = env.recognitionCtor();
    if (!ctor || session.current) return;
    env.stopSpeaking(); // never play the voice while the mic is open
    setMic({ phase: 'listening', heard: '' });
    const s = startBrowserRecognition(ctor, {
      timers: { setTimeout: env.setTimeout, clearTimeout: env.clearTimeout },
      onInterim: (text) => {
        if (session.current === s) setMic({ phase: 'listening', heard: text });
      },
    });
    session.current = s;
    const r = await s.result;
    if (session.current !== s) return; // aborted (left the screen)
    session.current = null;
    if (r.ok) {
      setMic({ phase: 'heard', text: r.transcripts[0] ?? '' });
    } else if (r.byUs) {
      setMic({ phase: 'idle' });
    } else {
      const m = messageFor(r.error, {
        standalone: env.isStandalone(),
        hasKey,
        isIOS,
        engine: 'browser',
        browserAvailable: true,
      });
      setMic({ phase: 'error', title: m.title, body: m.body });
    }
  }

  const engine = isIOS ? 'Safari’s Korean recognition' : 'this browser’s Korean recognition';
  return (
    <div className="settings-field">
      <ul className="settings-status-list">
        <li>
          Speech checking:{' '}
          {availability === 'ok' ? (
            <strong>
              {engine} <span aria-hidden="true">✓</span>
            </strong>
          ) : availability === 'home-screen' ? (
            <strong>not available in the Home Screen app</strong>
          ) : (
            <strong>not available in this browser</strong>
          )}
        </li>
        <li>
          Gemini fallback:{' '}
          {hasKey ? (
            <strong>
              key saved <span aria-hidden="true">✓</span>
            </strong>
          ) : (
            <strong>no key</strong>
          )}
        </li>
      </ul>
      {availability === 'home-screen' && (
        <p className="muted settings-note settings-home-screen-note">
          {hasKey
            ? 'Safari’s speech recognition isn’t available in the Home Screen app here, so Gemini checks your speaking.'
            : 'Safari’s speech recognition isn’t available in the Home Screen app here. Add a Gemini key below to check speaking, or open the app in Safari.'}
        </p>
      )}
      {availability === 'ok' && (
        <>
          <div className="settings-actions">
            {mic.phase === 'listening' ? (
              <button className="button primary" type="button" onClick={() => session.current?.stop()}>
                Done
              </button>
            ) : (
              <button className="button" type="button" onClick={() => void listen()}>
                Test speech recognition
              </button>
            )}
          </div>
          <div className="settings-result" role="status" aria-live="polite">
            {mic.phase === 'listening' && (
              <span>
                Listening… say something in Korean.
                {mic.heard && (
                  <>
                    {' '}
                    <span lang="ko">«{mic.heard}»</span>
                  </>
                )}
              </span>
            )}
            {mic.phase === 'heard' && (
              <span className="settings-status">
                Heard: <span lang="ko">«{mic.text}»</span>
              </span>
            )}
            {mic.phase === 'error' && (
              <span className="settings-problem">
                <strong>{mic.title}</strong> {mic.body}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ── Speaking and listening pauses (this device only) ─────────────────────────

const PAUSE_LABEL: Record<PauseKind, string> = {
  speaking: 'Speaking exercises',
  listening: 'Listening exercises',
};

function PausesSection() {
  const pauses = usePauses();
  return (
    <section className="settings-section" aria-labelledby="settings-pauses">
      <h2 id="settings-pauses">Speaking and listening</h2>
      <p className="muted settings-note">
        Can’t speak or listen right now? Pause those exercises on this device. They come back by themselves after an
        hour, and the next lessons make up for them.
      </p>
      {(['speaking', 'listening'] as const).map((kind) => {
        const until = pauses[kind];
        return (
          <div key={kind} className={`settings-pause${until ? ' paused' : ''}`}>
            <span className="settings-pause-text" role="status">
              {until ? (
                <>
                  {PAUSE_LABEL[kind]} paused until <strong>{formatPauseTime(until)}</strong>
                </>
              ) : (
                <>{PAUSE_LABEL[kind]} are on</>
              )}
            </span>
            {until ? (
              <button className="button primary" type="button" onClick={() => pauses.resume(kind)}>
                Resume
              </button>
            ) : (
              <button className="button" type="button" onClick={() => pauses.pause(kind)}>
                Pause for 1 hour
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}

// ── Typing ───────────────────────────────────────────────────────────────────

function TypingSection({ settings, update }: SectionProps) {
  return (
    <section className="settings-section" aria-labelledby="settings-typing">
      <h2 id="settings-typing">Typing</h2>
      <Toggle
        label="On-screen Korean keyboard on PC"
        hint="Shown under Korean text fields on a computer with a mouse and no touchscreen."
        checked={settings.pcKeyboard}
        onChange={(v) => update({ pcKeyboard: v })}
      />
      <Toggle
        label="Map my physical keyboard to Korean"
        hint="Typing on a normal keyboard gives Korean letters (2-beolsik layout)."
        checked={settings.physicalKeyMapping}
        onChange={(v) => update({ physicalKeyMapping: v })}
      />
    </section>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange(v: boolean): void;
}) {
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <label className="settings-toggle">
      <span className="settings-toggle-text">
        <span className="settings-toggle-label">{label}</span>
        <span id={hintId} className="muted settings-hint">
          {hint}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="settings-switch"
        ref={inputRef}
        checked={checked}
        aria-describedby={hintId}
        onChange={(e) => {
          const on = e.target.checked;
          if (on) replayClass(inputRef.current, 'burst', 700);
          playSfx(on ? 'pop' : 'tap');
          onChange(on);
        }}
      />
    </label>
  );
}

// ── Lessons ──────────────────────────────────────────────────────────────────

function LessonsSection({ settings, update }: SectionProps) {
  const choices =
    settings.newWordTarget !== null && !NEW_WORD_CHOICES.includes(settings.newWordTarget)
      ? [...NEW_WORD_CHOICES, settings.newWordTarget]
      : NEW_WORD_CHOICES;
  return (
    <section className="settings-section" aria-labelledby="settings-lessons">
      <h2 id="settings-lessons">Lessons</h2>
      <div className="settings-field" role="group" aria-labelledby="settings-new-words">
        <span id="settings-new-words" className="settings-label">
          New words per lesson
        </span>
        <div className="settings-segments">
          {choices.map((n) => (
            <button
              key={n ?? 'auto'}
              type="button"
              className="settings-segment"
              aria-pressed={settings.newWordTarget === n}
              onClick={(e) => {
                replayClass(e.currentTarget, 'pop', 400);
                playSfx('select');
                update({ newWordTarget: n });
              }}
            >
              {n === null ? 'Auto' : n}
            </button>
          ))}
        </div>
        <span className="muted settings-hint">
          Auto lets the nightly lesson writer decide from how you’re doing (never more than 3). Takes effect from the
          next lesson.
        </span>
      </div>
    </section>
  );
}

// ── Account ──────────────────────────────────────────────────────────────────

function AccountSection({ email }: { email: string | undefined }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function logOut() {
    if (!supabase) return;
    setBusy(true);
    setError(null);
    // 'local' logs out this device only, so the iPhone stays logged in when the PC logs out.
    const { error: err } = await supabase.auth.signOut({ scope: 'local' });
    setBusy(false);
    if (err) setError(`Couldn’t log out: ${err.message}`);
  }

  return (
    <section className="settings-section" aria-labelledby="settings-account">
      <h2 id="settings-account">Account</h2>
      <p className="muted settings-note">
        Logged in as <strong>{email ?? 'unknown'}</strong>
      </p>
      <div>
        <button className="button" type="button" onClick={logOut} disabled={busy}>
          {busy ? 'Logging out…' : 'Log out'}
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function SpeakerIcon() {
  return (
    <svg className="settings-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
      <path
        d="M16 8.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
