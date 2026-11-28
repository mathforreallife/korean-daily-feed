import { afterEach, describe, expect, it } from 'vitest';
import {
  canSkip,
  abortActiveMic,
  breaksRecording,
  canUseGemini,
  claimMic,
  clearsGeminiSession,
  disablesGemini,
  engineForTap,
  GEMINI_DISABLING_CODES,
  IMMEDIATE_OFFER_CODES,
  IMMEDIATE_OFFER_CODES_IOS,
  initialSpeakState,
  isSilentFailure,
  isBusy,
  MAX_DETAIL_ERRORS,
  MAX_SPEAK_TRIES,
  micClaimed,
  resultFor,
  speakReducer,
  triesLeft,
  type ActiveEngine,
  type SpeakContext,
  type SpeakEvent,
  type SpeakPhase,
  type SpeakState,
} from './machine.ts';
import { SPEECH_ERROR_CODES, type SpeechErrorCode } from './types.ts';

const EXPECTED = ['학교에 가요.'];

function ctx(over: Partial<SpeakContext> = {}): SpeakContext {
  return {
    expected: EXPECTED,
    browserOk: true,
    canRecord: true,
    hasKey: false,
    standalone: false,
    sessionEngine: null,
    ...over,
  };
}

function run(s: SpeakState, ...events: SpeakEvent[]): SpeakState {
  return events.reduce(speakReducer, s);
}

const start = (engine: ActiveEngine = 'browser'): SpeakEvent => ({ type: 'START', engine });
const heard = (text: string | string[], engine: ActiveEngine = 'browser'): SpeakEvent => ({
  type: 'RESULT',
  engine,
  transcripts: Array.isArray(text) ? text : [text],
});
const err = (error: SpeechErrorCode, engine: ActiveEngine = 'browser', byUs?: boolean): SpeakEvent => ({
  type: 'ERROR',
  engine,
  error,
  ...(byUs ? { byUs } : {}),
});

/** One spoken try on the engine the state would use. */
function say(s: SpeakState, text: string): SpeakState {
  const engine = engineForTap(s);
  if (!engine) throw new Error(`no engine in phase ${s.phase}`);
  return run(s, start(engine), heard(text, engine));
}

function fail(s: SpeakState, code: SpeechErrorCode): SpeakState {
  const engine = engineForTap(s);
  if (!engine) throw new Error(`no engine in phase ${s.phase}`);
  return run(s, start(engine), err(code, engine));
}

afterEach(() => {
  // Drop any claim a test left behind.
  claimMic(() => {})();
});

describe('initialSpeakState: engine choice (spec §3.2, PLAN §18)', () => {
  it('starts on the browser when it has a recogniser', () => {
    const s = initialSpeakState(ctx());
    expect(s.phase).toBe('idle');
    expect(s.engine).toBe('browser');
    expect(engineForTap(s)).toBe('browser');
    expect(s.variant).toBe('answer');
  });

  it('uses Gemini automatically without a recogniser when a key is saved (Home Screen app)', () => {
    const s = initialSpeakState(ctx({ browserOk: false, hasKey: true, standalone: true }));
    expect(s.phase).toBe('idle');
    expect(s.engine).toBe('gemini');
  });

  it('keeps the session engine Gemini once chosen, while it still works', () => {
    expect(initialSpeakState(ctx({ hasKey: true, sessionEngine: 'gemini' })).engine).toBe('gemini');
    // No key any more: back to the browser.
    expect(initialSpeakState(ctx({ hasKey: false, sessionEngine: 'gemini' })).engine).toBe('browser');
    // Can't record: back to the browser.
    expect(initialSpeakState(ctx({ hasKey: true, canRecord: false, sessionEngine: 'gemini' })).engine).toBe('browser');
  });

  it('goes to manual mode when no engine is possible, with the reason', () => {
    const home = initialSpeakState(ctx({ browserOk: false, standalone: true }));
    expect(home.phase).toBe('manual');
    expect(home.manualReason).toBe('home-screen');
    expect(engineForTap(home)).toBeNull();

    const noRec = initialSpeakState(ctx({ browserOk: false }));
    expect(noRec.manualReason).toBe('no-recognition');

    const nothing = initialSpeakState(ctx({ browserOk: false, canRecord: false, hasKey: true }));
    expect(nothing.phase).toBe('manual');
    expect(nothing.manualReason).toBe('no-engine');
  });

  it('starts done (nothing to report) when already answered', () => {
    const s = initialSpeakState(ctx({ disabled: true }));
    expect(s.phase).toBe('done');
    expect(s.outcome).toBe('cancelled');
    expect(resultFor(s)).toBeNull();
  });
});

describe('listening', () => {
  it('START opens listening from idle, remembering where it came from', () => {
    const s = run(initialSpeakState(ctx()), start());
    expect(s.phase).toBe('listening');
    expect(s.listeningEngine).toBe('browser');
    expect(s.resume).toBe('idle');
    expect(isBusy(s)).toBe(true);
    expect(engineForTap(s)).toBeNull();
  });

  it('ignores START while listening, in manual mode, when done, and for an engine that cannot run', () => {
    const listening = run(initialSpeakState(ctx()), start());
    expect(speakReducer(listening, start())).toBe(listening);
    const manual = initialSpeakState(ctx({ browserOk: false }));
    expect(speakReducer(manual, start('browser'))).toBe(manual);
    expect(speakReducer(manual, start('gemini'))).toBe(manual);
    const idle = initialSpeakState(ctx());
    expect(speakReducer(idle, start('gemini'))).toBe(idle); // no key
    const done = run(idle, start(), heard('학교에 가요'));
    expect(speakReducer(done, start())).toBe(done);
  });

  it('shows interim text and marks Done', () => {
    let s = run(initialSpeakState(ctx()), start(), { type: 'INTERIM', text: '학교' });
    expect(s.interim).toBe('학교');
    s = speakReducer(s, { type: 'DONE_TAP' });
    expect(s.stopping).toBe(true);
    expect(s.phase).toBe('listening');
    // Interim and Done outside listening change nothing.
    const idle = initialSpeakState(ctx());
    expect(speakReducer(idle, { type: 'INTERIM', text: '가' })).toBe(idle);
    expect(speakReducer(idle, { type: 'DONE_TAP' })).toBe(idle);
  });

  it('RECORDED moves a Gemini recording to processing, never a browser session', () => {
    const g = run(initialSpeakState(ctx({ hasKey: true, browserOk: false })), start('gemini'), { type: 'RECORDED' });
    expect(g.phase).toBe('processing');
    expect(isBusy(g)).toBe(true);
    const b = run(initialSpeakState(ctx()), start());
    expect(speakReducer(b, { type: 'RECORDED' })).toBe(b);
  });

  it('CANCEL goes back to where it was, without a try or an error', () => {
    const idle = run(initialSpeakState(ctx()), start(), { type: 'CANCEL' });
    expect(idle.phase).toBe('idle');
    expect(idle.tries).toBe(0);
    expect(idle.errors).toEqual([]);

    const explain = say(say(initialSpeakState(ctx()), '학교에 갔어요'), '학교에 갔어요');
    expect(explain.phase).toBe('explain');
    const back = run(explain, start(), { type: 'CANCEL' });
    expect(back.phase).toBe('explain');
    expect(back.tries).toBe(2);

    const g = run(initialSpeakState(ctx({ hasKey: true, browserOk: false })), start('gemini'), { type: 'RECORDED' }, {
      type: 'CANCEL',
    });
    expect(g.phase).toBe('idle');
    expect(speakReducer(g, { type: 'CANCEL' })).toBe(g);
  });

  it('CANCEL from a retry after an error: the answer goes back to the error, a practice mic to plain "Say it"', () => {
    const answer = run(fail(initialSpeakState(ctx()), 'no-speech'), start(), { type: 'CANCEL' });
    expect(answer.phase).toBe('error');
    expect(answer.error).toBe('no-speech');
    const practice = run(fail(initialSpeakState(ctx({ variant: 'practice' })), 'no-speech'), start(), { type: 'CANCEL' });
    expect(practice.phase).toBe('idle');
    expect(practice.error).toBeNull();
    expect(engineForTap(practice)).toBe('browser');
  });

  it('Gemini: waiting for the mic until the recorder starts', () => {
    const s = run(initialSpeakState(ctx({ hasKey: true, browserOk: false })), start('gemini'));
    expect(s.waitingForMic).toBe(true);
    const open = speakReducer(s, { type: 'MIC_OPEN' });
    expect(open.waitingForMic).toBe(false);
    expect(speakReducer(open, { type: 'MIC_OPEN' })).toBe(open);
    expect(run(initialSpeakState(ctx()), start()).waitingForMic).toBe(false);
    expect(speakReducer(s, { type: 'RECORDED' }).waitingForMic).toBe(false);
    expect(speakReducer(s, { type: 'CANCEL' }).waitingForMic).toBe(false);
  });

  it('an error we caused (byUs) is a cancel, never shown or counted', () => {
    const s = run(initialSpeakState(ctx()), start(), err('aborted', 'browser', true));
    expect(s.phase).toBe('idle');
    expect(s.errors).toEqual([]);
    expect(s.errStreak).toBe(0);
  });

  it('ignores late results and errors (not listening, or another engine)', () => {
    const idle = initialSpeakState(ctx());
    expect(speakReducer(idle, heard('학교에 가요'))).toBe(idle);
    expect(speakReducer(idle, err('network'))).toBe(idle);
    const listening = run(idle, start());
    expect(speakReducer(listening, heard('학교에 가요', 'gemini'))).toBe(listening);
    expect(speakReducer(listening, err('gemini-failed', 'gemini'))).toBe(listening);
  });
});

describe('grading tries (PLAN §18)', () => {
  it('a pass on the first try is right', () => {
    const s = say(initialSpeakState(ctx()), '학교에 가요');
    expect(s.phase).toBe('done');
    expect(s.outcome).toBe('correct');
    expect(resultFor(s)).toEqual({
      correct: true,
      answer: '학교에 가요',
      detail: {
        engine: 'browser',
        heard: '학교에 가요',
        similarity: 1,
        band: 'correct',
        tries: 1,
        best_expected: '학교에 가요.',
        errors: [],
      },
    });
  });

  it('a close first try shows feedback, with one try fewer', () => {
    const s = say(initialSpeakState(ctx()), '학교에 안 가요');
    expect(s.phase).toBe('feedback');
    expect(s.last?.grade.band).toBe('close');
    expect(s.tries).toBe(1);
    expect(triesLeft(s)).toBe(2);
    expect(engineForTap(s)).toBe('browser');
    expect(canSkip(s)).toBe(true);
  });

  it('a pass on try 2 is fully right: no partial', () => {
    const s = say(say(initialSpeakState(ctx()), '학교에 안 가요'), '학교에 가요');
    expect(s.outcome).toBe('correct');
    const r = resultFor(s)!;
    expect(r.correct).toBe(true);
    expect(r).not.toHaveProperty('partial');
    expect(r).not.toHaveProperty('helped');
    expect(r.answer).toBe('학교에 가요');
    expect(r.detail.tries).toBe(2);
    expect(r.detail.similarity).toBe(1);
  });

  it('the second miss goes to explain, and a pass on try 3 is fully right', () => {
    let s = say(initialSpeakState(ctx()), '학교에 안 가요');
    s = say(s, '가서');
    expect(s.phase).toBe('explain');
    expect(s.last?.grade.band).toBe('wrong');
    expect(triesLeft(s)).toBe(1);
    expect(engineForTap(s)).toBe('browser');
    expect(canSkip(s)).toBe(true);
    s = say(s, '학교에 가요');
    const r = resultFor(s)!;
    expect(r.correct).toBe(true);
    expect(r).not.toHaveProperty('partial');
    expect(r.detail.tries).toBe(3);
  });

  it('3 misses are wrong; the answer is the closest try', () => {
    let s = initialSpeakState(ctx());
    s = say(s, '가서');
    s = say(s, '학교에 안 가요'); // the closest (0.786)
    s = say(s, '물');
    expect(s.phase).toBe('done');
    expect(s.outcome).toBe('wrong');
    expect(engineForTap(s)).toBeNull();
    const r = resultFor(s)!;
    expect(r.correct).toBe(false);
    expect(r.answer).toBe('학교에 안 가요');
    expect(r.detail).toMatchObject({ engine: 'browser', band: 'close', tries: MAX_SPEAK_TRIES, similarity: 0.79 });
  });

  it('nothing heard is not a try: it is a no-speech error', () => {
    const s = say(initialSpeakState(ctx()), ' . ');
    expect(s.phase).toBe('error');
    expect(s.error).toBe('no-speech');
    expect(s.tries).toBe(0);
    expect(s.errStreak).toBe(1);
  });

  it('grades the best of the alternatives and accepted answers', () => {
    const s0 = initialSpeakState(ctx({ expected: ['커피 두 잔 주세요.', '커피 한 잔 주세요.'] }));
    const s = run(s0, start(), heard(['커피 세 잔 주세요', '커피 2잔 주세요']));
    expect(s.outcome).toBe('correct');
    expect(resultFor(s)!.detail).toMatchObject({ heard: '커피 2잔 주세요', similarity: 1, best_expected: '커피 두 잔 주세요.' });
  });

  it('anything heard resets the error streak and clears the offer', () => {
    let s = fail(fail(initialSpeakState(ctx({ hasKey: true })), 'no-speech'), 'network');
    expect(s.offer).toBe('gemini');
    s = say(s, '가서');
    expect(s.errStreak).toBe(0);
    expect(s.offer).toBeNull();
    expect(s.error).toBeNull();
    expect(s.errors).toEqual(['no-speech', 'network']);
  });
});

describe('errors and the Gemini offer (spec §3.2, PLAN §18)', () => {
  it('one ordinary error shows Try again and Skip, no offer yet', () => {
    const s = fail(initialSpeakState(ctx({ hasKey: true })), 'no-speech');
    expect(s.phase).toBe('error');
    expect(s.error).toBe('no-speech');
    expect(s.offer).toBeNull();
    expect(engineForTap(s)).toBe('browser');
    expect(canSkip(s)).toBe(true);
    expect(canUseGemini(s)).toBe(false);
  });

  it('2 errors in a row offer Gemini with a key', () => {
    const s = fail(fail(initialSpeakState(ctx({ hasKey: true })), 'no-speech'), 'no-speech');
    expect(s.offer).toBe('gemini');
    expect(canUseGemini(s)).toBe(true);
    expect(engineForTap(s)).toBe('browser'); // Try again stays
  });

  it("2 errors in a row without a key give the 'add a key' hint", () => {
    const s = fail(fail(initialSpeakState(ctx()), 'no-speech'), 'network');
    expect(s.offer).toBe('no-key');
    expect(canUseGemini(s)).toBe(false);
  });

  it('no offer at all when this device cannot record', () => {
    const s = fail(fail(initialSpeakState(ctx({ canRecord: false })), 'no-speech'), 'no-speech');
    expect(s.offer).toBeNull();
    const k = fail(fail(initialSpeakState(ctx({ canRecord: false, hasKey: true })), 'no-speech'), 'no-speech');
    expect(k.offer).toBeNull();
  });

  it.each(IMMEDIATE_OFFER_CODES)('%s offers Gemini on the first error', (code) => {
    const s = fail(initialSpeakState(ctx({ hasKey: true })), code);
    expect(s.offer).toBe('gemini');
    expect(canUseGemini(s)).toBe(true);
    const n = fail(initialSpeakState(ctx()), code);
    // A blocked mic: a key can't help (Gemini records with the same permission).
    expect(n.offer).toBe(code === 'not-allowed' ? null : 'no-key');
  });

  it('a browser that cannot recognise Korean (or at all) leaves Gemini, not Try again', () => {
    for (const code of ['unsupported', 'language-not-supported'] as const) {
      const s = fail(initialSpeakState(ctx({ hasKey: true })), code);
      expect(s.browserOk).toBe(false);
      expect(engineForTap(s)).toBeNull();
      expect(s.offer).toBe('gemini');
      const g = run(s, start('gemini'));
      expect(g.phase).toBe('listening');
      expect(g.engine).toBe('gemini');
      // Without a key: only Skip.
      const n = fail(initialSpeakState(ctx()), code);
      expect(engineForTap(n)).toBeNull();
      expect(canSkip(n)).toBe(true);
    }
  });

  it('service-not-allowed keeps Try again (Dictation can be switched on)', () => {
    const s = fail(initialSpeakState(ctx({ hasKey: true })), 'service-not-allowed');
    expect(engineForTap(s)).toBe('browser');
    expect(s.offer).toBe('gemini');
  });

  it('switching to Gemini makes it the engine for the next tries', () => {
    let s = fail(fail(initialSpeakState(ctx({ hasKey: true })), 'no-speech'), 'no-speech');
    s = run(s, start('gemini'), { type: 'RECORDED' }, heard('학교에 안 가요', 'gemini'));
    expect(s.phase).toBe('feedback');
    expect(engineForTap(s)).toBe('gemini');
    s = say(s, '학교에 가요');
    expect(resultFor(s)!.detail).toMatchObject({ engine: 'gemini', errors: ['no-speech', 'no-speech'], tries: 2 });
  });

  it('Gemini errors never offer anything more; Skip and Try again stay', () => {
    let s = initialSpeakState(ctx({ hasKey: true, sessionEngine: 'gemini' }));
    s = fail(s, 'gemini-failed');
    expect(s.offer).toBeNull();
    expect(engineForTap(s)).toBe('gemini');
    s = fail(s, 'gemini-failed');
    expect(s.errStreak).toBe(2);
    expect(s.offer).toBeNull();
    expect(canSkip(s)).toBe(true);
    expect(engineForTap(s)).toBe('gemini');
  });

  it('a used-up Gemini quota falls back to the browser when it can check speech', () => {
    let s = initialSpeakState(ctx({ hasKey: true, sessionEngine: 'gemini' }));
    expect(engineForTap(s)).toBe('gemini');
    s = fail(s, 'gemini-quota');
    expect(s.geminiOff).toBe(false); // the quota may come back: Gemini can be offered again later
    expect(engineForTap(s)).toBe('browser');
    // Two browser errors later, Gemini is offered again.
    s = fail(fail(s, 'no-speech'), 'no-speech');
    expect(s.offer).toBe('gemini');
    // No browser (Home Screen app): Try again stays on Gemini.
    const h = fail(initialSpeakState(ctx({ hasKey: true, browserOk: false })), 'gemini-quota');
    expect(engineForTap(h)).toBe('gemini');
  });

  it('a blocked or missing mic for recording falls back to the browser', () => {
    for (const code of ['not-allowed', 'no-mic', 'unsupported'] as const) {
      const s = fail(initialSpeakState(ctx({ hasKey: true, sessionEngine: 'gemini' })), code);
      expect(engineForTap(s), code).toBe('browser');
      expect(canUseGemini(fail(fail(s, 'no-speech'), 'no-speech')), code).toBe(false);
    }
  });

  it('which Gemini-path errors clear the page-level engine and which break recording', () => {
    for (const code of [...GEMINI_DISABLING_CODES, 'not-allowed', 'no-mic', 'unsupported', 'gemini-quota'] as const) {
      expect(clearsGeminiSession(code), code).toBe(true);
    }
    for (const code of ['gemini-failed', 'gemini-blocked', 'network', 'no-speech', 'timeout', 'mic-busy'] as const) {
      expect(clearsGeminiSession(code), code).toBe(false);
    }
    expect(breaksRecording('no-mic')).toBe(true);
    expect(breaksRecording('unsupported')).toBe(true);
    expect(breaksRecording('not-allowed')).toBe(false); // the Home Screen app asks again next time
    expect(breaksRecording('gemini-quota')).toBe(false);
  });

  it('a key Gemini refused earlier: the hint says to check it, not to add one', () => {
    let s = initialSpeakState(ctx({ hasKey: false, keyRefused: true }));
    expect(s.geminiOff).toBe(false);
    s = fail(fail(s, 'no-speech'), 'no-speech');
    expect(s.offer).toBe('key-refused');
    // Without a refused key it is the "add a key" hint.
    const n = fail(fail(initialSpeakState(ctx({ hasKey: false })), 'no-speech'), 'no-speech');
    expect(n.offer).toBe('no-key');
    // A new key that works turns the hint into the Gemini button.
    s = speakReducer(s, { type: 'CONTEXT', hasKey: true, keyRefused: false });
    expect(s.offer).toBe('gemini');
    // And back: refused again.
    s = speakReducer(s, { type: 'CONTEXT', hasKey: false, keyRefused: true });
    expect(s.offer).toBe('key-refused');
  });

  it.each(GEMINI_DISABLING_CODES)('%s turns Gemini off and falls back to the browser', (code) => {
    expect(disablesGemini(code)).toBe(true);
    const s = fail(initialSpeakState(ctx({ hasKey: true, sessionEngine: 'gemini' })), code);
    expect(s.geminiOff).toBe(true);
    expect(engineForTap(s)).toBe('browser');
    // Later browser errors don't offer Gemini again.
    const b = fail(fail(s, 'no-speech'), 'no-speech');
    expect(b.offer).toBeNull();
    // With no browser either: only Skip.
    const h = fail(initialSpeakState(ctx({ hasKey: true, browserOk: false })), code);
    expect(engineForTap(h)).toBeNull();
    expect(canSkip(h)).toBe(true);
  });

  it('other codes do not turn Gemini off', () => {
    for (const code of SPEECH_ERROR_CODES) {
      if (GEMINI_DISABLING_CODES.includes(code)) continue;
      expect(disablesGemini(code)).toBe(false);
    }
  });

  it('a blocked mic for recording stops the Gemini offers (spec §3.2 not-allowed)', () => {
    let s = fail(initialSpeakState(ctx({ hasKey: true })), 'not-allowed');
    expect(s.offer).toBe('gemini');
    s = run(s, start('gemini'), err('not-allowed', 'gemini'));
    expect(s.geminiOff).toBe(true);
    expect(s.offer).toBeNull();
    expect(engineForTap(s)).toBe('browser');
    s = fail(s, 'not-allowed');
    expect(s.offer).toBeNull();
    expect(canUseGemini(s)).toBe(false);
  });

  it('no mic for recording falls back to the browser', () => {
    const s = fail(initialSpeakState(ctx({ hasKey: true, sessionEngine: 'gemini' })), 'no-mic');
    expect(s.canRecord).toBe(false);
    expect(engineForTap(s)).toBe('browser');
  });

  it('keeps every error, but only the last few go into the detail', () => {
    let s = initialSpeakState(ctx());
    for (let i = 0; i < 7; i++) s = fail(s, i % 2 ? 'network' : 'no-speech');
    s = speakReducer(s, { type: 'SELF', said: true });
    expect(s.errors).toHaveLength(7);
    expect(resultFor(s)!.detail.errors).toHaveLength(MAX_DETAIL_ERRORS);
  });
});

describe('the Home Screen app with a recogniser (WebKit 321436/326069)', () => {
  const home = (over: Partial<SpeakContext> = {}) => initialSpeakState(ctx({ standalone: true, isIOS: true, ...over }));

  it('uses the browser recogniser when there is one, also with a key', () => {
    expect(home().engine).toBe('browser');
    expect(home({ hasKey: true }).engine).toBe('browser');
  });

  it.each(['service-not-allowed', 'language-not-supported', 'unsupported', 'audio-capture'] as const)(
    '%s offers Gemini at once with a key, else the add-a-key hint; Skip stays',
    (code) => {
      const k = fail(home({ hasKey: true }), code);
      expect(k.offer).toBe('gemini');
      expect(canUseGemini(k)).toBe(true);
      expect(canSkip(k)).toBe(true);
      const n = fail(home(), code);
      expect(n.offer).toBe('no-key');
      expect(canSkip(n)).toBe(true);
    },
  );

  it('not-allowed (a blocked mic): Gemini with a key (Safari may refuse only speech), but no add-a-key hint', () => {
    const k = fail(home({ hasKey: true }), 'not-allowed');
    expect(k.offer).toBe('gemini');
    // Gemini records with the same mic permission: a key can't unblock it.
    for (const s of [home(), home({ keyRefused: true }), initialSpeakState(ctx()), initialSpeakState(ctx({ isIOS: true }))]) {
      const once = fail(s, 'not-allowed');
      expect(once.offer).toBeNull();
      expect(canSkip(once)).toBe(true);
      expect(fail(once, 'not-allowed').offer).toBeNull(); // not after 2 in a row either
    }
    // The key removed while the Gemini offer shows: no add-a-key hint instead.
    expect(speakReducer(k, { type: 'CONTEXT', hasKey: false }).offer).toBeNull();
    // Other errors still get the hint after 2 in a row.
    expect(fail(fail(initialSpeakState(ctx()), 'network'), 'network').offer).toBe('no-key');
  });

  it('audio-capture offers at once only in the Home Screen app or on an iPhone', () => {
    expect(IMMEDIATE_OFFER_CODES).not.toContain('audio-capture');
    expect(IMMEDIATE_OFFER_CODES_IOS).toContain('audio-capture');
    expect(fail(initialSpeakState(ctx({ hasKey: true })), 'audio-capture').offer).toBeNull();
    expect(fail(initialSpeakState(ctx({ hasKey: true, isIOS: true })), 'audio-capture').offer).toBe('gemini');
  });

  it.each(['no-speech', 'timeout'] as const)('heard nothing at all (%s): Gemini after the first one with a key', (code) => {
    const s = fail(home({ hasKey: true }), code);
    expect(s.offer).toBe('gemini');
    expect(engineForTap(s)).toBe('browser'); // Try again stays
    expect(canSkip(s)).toBe(true);
    // Without a key it is still 2 in a row for the hint.
    const n = fail(home(), code);
    expect(n.offer).toBeNull();
    expect(fail(n, code).offer).toBe('no-key');
    // Outside the Home Screen app it is still 2 in a row.
    expect(fail(initialSpeakState(ctx({ hasKey: true, isIOS: true })), code).offer).toBeNull();
  });

  it('something was heard (interim text, or a transcript that graded empty): not a silent failure', () => {
    let s = run(home({ hasKey: true }), start(), { type: 'INTERIM', text: '학교' }, err('no-speech'));
    expect(s.offer).toBeNull();
    s = run(home({ hasKey: true }), start(), { type: 'ERROR', engine: 'browser', error: 'no-speech', heard: true });
    expect(s.offer).toBeNull();
    s = run(home({ hasKey: true }), start(), heard('   '));
    expect(s.error).toBe('no-speech');
    expect(s.offer).toBeNull();
    expect(isSilentFailure('no-speech')).toBe(true);
    expect(isSilentFailure('timeout')).toBe(true);
    expect(isSilentFailure('no-speech', true)).toBe(false);
    expect(isSilentFailure('network')).toBe(false);
  });

  const silent = (code: SpeechErrorCode, silentRun: number): SpeakEvent => ({
    type: 'ERROR',
    engine: 'browser',
    error: code,
    silentRun,
  });

  it.each(['no-speech', 'timeout'] as const)(
    'the recogniser stopped responding (%s, 2+ silent in a row on the page): says so, and the hint comes at once without a key',
    (code) => {
      // A new exercise (errStreak 0), but the page has had silent sessions already.
      const n = run(home(), start(), silent(code, 2));
      expect(n.stuck).toBe(true);
      expect(n.offer).toBe('no-key');
      expect(canSkip(n)).toBe(true);
      expect(engineForTap(n)).toBe('browser'); // Try again stays
      expect(run(home({ keyRefused: true }), start(), silent(code, 3)).offer).toBe('key-refused');
      // With a key: Gemini.
      expect(run(home({ hasKey: true }), start(), silent(code, 2))).toMatchObject({ stuck: true, offer: 'gemini' });
      // The first silent one on the page: the usual text, no hint yet without a key.
      expect(run(home(), start(), silent(code, 1))).toMatchObject({ stuck: false, offer: null });
      // Outside the Home Screen app it never counts.
      expect(run(initialSpeakState(ctx({ isIOS: true })), start(), silent(code, 5))).toMatchObject({ stuck: false, offer: null });
      // Something heard: not stuck.
      expect(run(home(), start(), { ...silent(code, 2), heard: true } as SpeakEvent).stuck).toBe(false);
    },
  );

  it('stuck clears on the next result or a different error', () => {
    const stuck = run(home(), start(), silent('no-speech', 2));
    expect(run(stuck, start(), heard('학교에 가요')).stuck).toBe(false);
    expect(run(stuck, start(), err('network')).stuck).toBe(false);
  });

  it('a Gemini session engine chosen after silent failures is used by the next exercise', () => {
    expect(home({ hasKey: true, sessionEngine: 'gemini' }).engine).toBe('gemini');
  });
});

describe('manual mode reasons never say "add a key" when one is saved', () => {
  it('no recogniser in the Home Screen app and no key: home-screen', () => {
    expect(initialSpeakState(ctx({ browserOk: false, standalone: true })).manualReason).toBe('home-screen');
  });

  it('a key Gemini refused: key-refused', () => {
    const s = initialSpeakState(ctx({ browserOk: false, standalone: true, keyRefused: true }));
    expect(s.phase).toBe('manual');
    expect(s.manualReason).toBe('key-refused');
  });

  it('recording broke earlier on this page load: recording-broken', () => {
    const s = initialSpeakState(ctx({ browserOk: false, standalone: true, hasKey: true, canRecord: false, recordingBroken: true }));
    expect(s.phase).toBe('manual');
    expect(s.manualReason).toBe('recording-broken');
  });

  it('Gemini turned off after an error with no browser: the error and Skip stay, not manual mode', () => {
    let s = initialSpeakState(ctx({ browserOk: false, standalone: true, hasKey: true }));
    s = fail(s, 'not-allowed');
    expect(s.geminiOff).toBe(true);
    expect(s.phase).toBe('error');
    expect(engineForTap(s)).toBeNull();
    expect(canSkip(s)).toBe(true);
  });

  it('no-mic while recording marks recording broken; a later rest says so', () => {
    let s = initialSpeakState(ctx({ browserOk: false, standalone: true, hasKey: true }));
    s = fail(s, 'no-mic');
    expect(s.recordingBroken).toBe(true);
    expect(s.canRecord).toBe(false);
  });

  it('the reason follows a key change while in manual mode', () => {
    let s = initialSpeakState(ctx({ browserOk: false, standalone: true }));
    expect(s.manualReason).toBe('home-screen');
    s = speakReducer(s, { type: 'CONTEXT', hasKey: false, keyRefused: true });
    expect(s.phase).toBe('manual');
    expect(s.manualReason).toBe('key-refused');
  });
});

describe('Skip, I said it and manual mode', () => {
  it('Skip is not shown before the first try or error', () => {
    expect(canSkip(initialSpeakState(ctx()))).toBe(false);
  });

  it('Skip counts like a helped answer (PLAN §18)', () => {
    const s = speakReducer(fail(initialSpeakState(ctx()), 'no-speech'), { type: 'SELF', said: true });
    expect(s.phase).toBe('done');
    expect(resultFor(s)).toEqual({
      correct: true,
      answer: '',
      selfGraded: true,
      helped: true,
      detail: {
        engine: 'self',
        heard: '',
        similarity: 0,
        band: 'none',
        tries: 0,
        best_expected: '학교에 가요.',
        errors: ['no-speech'],
        self_graded: true,
      },
    });
  });

  it('Skip after a miss keeps what was heard in the detail', () => {
    const s = speakReducer(say(initialSpeakState(ctx()), '학교에 안 가요'), { type: 'SELF', said: true });
    expect(resultFor(s)).toMatchObject({
      correct: true,
      answer: '',
      helped: true,
      detail: { engine: 'self', heard: '학교에 안 가요', band: 'close', tries: 1, self_graded: true },
    });
  });

  it('manual mode: I said it is helped-right, I couldn’t is wrong', () => {
    const m = initialSpeakState(ctx({ browserOk: false }));
    const yes = resultFor(speakReducer(m, { type: 'SELF', said: true }))!;
    expect(yes).toMatchObject({ correct: true, helped: true, selfGraded: true, answer: '' });
    const no = resultFor(speakReducer(m, { type: 'SELF', said: false }))!;
    expect(no).toMatchObject({ correct: false, selfGraded: true, answer: '', detail: { engine: 'self', self_graded: true } });
    expect(no).not.toHaveProperty('helped');
  });

  it('SELF is ignored while listening and once done', () => {
    const listening = run(initialSpeakState(ctx()), start());
    expect(speakReducer(listening, { type: 'SELF', said: true })).toBe(listening);
    const done = say(initialSpeakState(ctx()), '학교에 가요');
    expect(speakReducer(done, { type: 'SELF', said: false })).toBe(done);
  });
});

describe('disabled, context changes, done', () => {
  it('DISABLE stops without reporting, from any unfinished phase', () => {
    const states = [
      initialSpeakState(ctx()),
      run(initialSpeakState(ctx()), start()),
      say(initialSpeakState(ctx()), '가서'),
      fail(initialSpeakState(ctx()), 'network'),
      initialSpeakState(ctx({ browserOk: false })),
    ];
    for (const s of states) {
      const d = speakReducer(s, { type: 'DISABLE' });
      expect(d.phase).toBe('done');
      expect(d.outcome).toBe('cancelled');
      expect(resultFor(d)).toBeNull();
    }
  });

  it('done absorbs every event: the result can only be reported once, unchanged', () => {
    const done = say(initialSpeakState(ctx()), '학교에 가요');
    const r = resultFor(done);
    for (const ev of allEvents()) {
      const next = speakReducer(done, ev);
      expect(next.phase).toBe('done');
      expect(resultFor(next)).toEqual(r);
    }
  });

  it('a key added while shown takes manual mode to Gemini', () => {
    const m = initialSpeakState(ctx({ browserOk: false }));
    const s = speakReducer(m, { type: 'CONTEXT', hasKey: true });
    expect(s.phase).toBe('idle');
    expect(s.engine).toBe('gemini');
    expect(speakReducer(s, { type: 'CONTEXT', hasKey: true })).toBe(s);
  });

  it('a key added on the error screen turns the hint into the offer, and back', () => {
    const e = fail(fail(initialSpeakState(ctx()), 'no-speech'), 'no-speech');
    expect(e.offer).toBe('no-key');
    const withKey = speakReducer(e, { type: 'CONTEXT', hasKey: true });
    expect(withKey.offer).toBe('gemini');
    const without = speakReducer(withKey, { type: 'CONTEXT', hasKey: false });
    expect(without.offer).toBe('no-key');
  });

  it('a key removed while on Gemini goes back to manual when there is no browser', () => {
    const g = initialSpeakState(ctx({ browserOk: false, hasKey: true }));
    const s = speakReducer(g, { type: 'CONTEXT', hasKey: false });
    expect(s.phase).toBe('manual');
    expect(s.engine).toBeNull();
  });
});

describe('practice variant (dialogue "say it" step)', () => {
  const practice = () => initialSpeakState(ctx({ variant: 'practice' }));

  it('grades inline and never finishes or reports', () => {
    let s = practice();
    for (const text of ['가서', '학교에 안 가요', '물', '학교에 가요', '학교에 가요']) {
      s = say(s, text);
      expect(s.phase).toBe('feedback');
      expect(resultFor(s)).toBeNull();
    }
    expect(s.tries).toBe(5);
    expect(s.last?.grade.band).toBe('correct');
    expect(engineForTap(s)).toBe('browser');
  });

  it('has no Skip and ignores SELF', () => {
    const s = fail(practice(), 'no-speech');
    expect(canSkip(s)).toBe(false);
    expect(speakReducer(s, { type: 'SELF', said: true })).toBe(s);
    expect(resultFor(speakReducer(s, { type: 'DISABLE' }))).toBeNull();
  });
});

describe('every phase × every event (invariants)', () => {
  function reachable(): SpeakState[] {
    const out: SpeakState[] = [];
    for (const variant of ['answer', 'practice'] as const) {
      for (const hasKey of [false, true]) {
        for (const browserOk of [false, true]) {
          const s0 = initialSpeakState(ctx({ variant, hasKey, browserOk, standalone: !browserOk }));
          out.push(s0);
          const eng = engineForTap(s0);
          if (!eng) continue;
          out.push(run(s0, start(eng)));
          out.push(run(s0, start(eng), { type: 'DONE_TAP' }));
          if (eng === 'gemini') out.push(run(s0, start(eng), { type: 'RECORDED' }));
          out.push(say(s0, '가서'));
          if (variant === 'answer') out.push(say(say(s0, '가서'), '가서'));
          out.push(fail(s0, 'no-speech'));
          out.push(say(s0, '학교에 가요'));
        }
      }
    }
    return out;
  }

  it('reaches every phase', () => {
    const phases = new Set(reachable().map((s) => s.phase));
    const all: SpeakPhase[] = ['idle', 'listening', 'processing', 'feedback', 'explain', 'error', 'manual', 'done'];
    for (const p of all) expect(phases).toContain(p);
  });

  it('never breaks the rules, whatever happens next', () => {
    for (const s of reachable()) {
      for (const ev of allEvents()) {
        const n = speakReducer(s, ev);
        expect(n.tries).toBeLessThanOrEqual(n.variant === 'answer' ? MAX_SPEAK_TRIES : Infinity);
        expect(n.tries).toBeGreaterThanOrEqual(s.tries);
        if (n.variant === 'practice') expect(n.phase).not.toBe('explain');
        if (n.variant === 'practice' && n.phase === 'done') expect(n.outcome).toBe('cancelled');
        if (resultFor(n) !== null) expect(n.phase).toBe('done');
        if (s.phase === 'done') expect(n).toBe(s);
        if (n.phase === 'listening' || n.phase === 'processing') expect(n.listeningEngine).not.toBeNull();
        if (n.phase === 'explain') expect(n.tries).toBe(2);
        if (n.offer === 'gemini') expect(n.hasKey && n.canRecord && !n.geminiOff).toBe(true);
      }
    }
  });
});

describe('claimMic: one mic at a time', () => {
  it('a new session aborts the one holding the mic', () => {
    const aborted: string[] = [];
    const releaseA = claimMic(() => aborted.push('a'));
    expect(micClaimed()).toBe(true);
    const releaseB = claimMic(() => aborted.push('b'));
    expect(aborted).toEqual(['a']);
    releaseA(); // stale release: b still holds it
    expect(micClaimed()).toBe(true);
    releaseB();
    expect(micClaimed()).toBe(false);
    claimMic(() => aborted.push('c'))();
    expect(aborted).toEqual(['a']);
  });

  it('abortActiveMic aborts the holder once and frees the mic (any speech does this first)', () => {
    const aborted: string[] = [];
    const release = claimMic(() => aborted.push('a'));
    abortActiveMic();
    expect(aborted).toEqual(['a']);
    expect(micClaimed()).toBe(false);
    release(); // the holder's own release afterwards is harmless
    abortActiveMic();
    expect(aborted).toEqual(['a']);
  });
});

function allEvents(): SpeakEvent[] {
  const events: SpeakEvent[] = [
    start('browser'),
    start('gemini'),
    { type: 'INTERIM', text: '학교' },
    { type: 'DONE_TAP' },
    { type: 'MIC_OPEN' },
    { type: 'RECORDED' },
    { type: 'CANCEL' },
    heard('학교에 가요'),
    heard('가서'),
    heard(''),
    heard('학교에 가요', 'gemini'),
    { type: 'SELF', said: true },
    { type: 'SELF', said: false },
    { type: 'CONTEXT', hasKey: true },
    { type: 'CONTEXT', hasKey: false },
    { type: 'CONTEXT', hasKey: false, keyRefused: true },
    { type: 'DISABLE' },
  ];
  for (const code of SPEECH_ERROR_CODES) {
    events.push(err(code, 'browser'), err(code, 'gemini'));
  }
  events.push(err('aborted', 'browser', true));
  return events;
}

describe('CONTEXT keeps an error on screen', () => {
  it('a key blocked after a Gemini error leaves the error and Skip, not manual mode', () => {
    let s = fail(initialSpeakState(ctx({ hasKey: true, browserOk: false })), 'gemini-model');
    expect(s.phase).toBe('error');
    s = speakReducer(s, { type: 'CONTEXT', hasKey: false });
    expect(s.phase).toBe('error');
    expect(s.error).toBe('gemini-model');
    expect(engineForTap(s)).toBeNull();
    expect(canSkip(s)).toBe(true);
  });

  it('a key removed during feedback keeps the feedback', () => {
    let s = initialSpeakState(ctx({ hasKey: true, browserOk: false }));
    s = say(s, '가서');
    expect(s.phase).toBe('feedback');
    s = speakReducer(s, { type: 'CONTEXT', hasKey: false });
    expect(s.phase).toBe('feedback');
    expect(engineForTap(s)).toBeNull();
  });
});
