// Smoke tests: the speaking exercises render on the server without a browser
// (no speech API), use Hangul with no romanization, and lock when answered.
// SpeakControls gets a fake speech environment through SpeechEnvContext.
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  DialogueExercise,
  Exercise,
  ListenRepeatChainExercise,
  SpeakRepeatExercise,
  SpeakRespondExercise,
} from '../../lib/lesson/types.ts';
import { __resetSettingsForTests, updateSettings } from '../../lib/settings/index.ts';
import { SpeechEnvContext, type SpeechEnv } from '../../lib/speech/env.ts';
import { DEFAULT_GEMINI_MODEL } from '../../lib/speech/gemini.ts';
import {
  blockGemini,
  markRecordingBroken,
  __resetForTests as resetSessionEngine,
  setSessionEngine,
} from '../../lib/speech/sessionEngine.ts';
import type { RecognitionCtor } from '../../lib/speech/types.ts';
import { findRomanization } from '../../lib/text.ts';
import { FeedbackBar } from '../FeedbackBar.tsx';
import { Dialogue } from './Dialogue.tsx';
import { SpeakRepeat } from './SpeakRepeat.tsx';
import { SpeakRespond } from './SpeakRespond.tsx';
import { ListenRepeatChain } from './ListenRepeatChain.tsx';
import { SpeakControls } from './SpeakControls.tsx';

const noop = () => {};

const repeat: SpeakRepeatExercise = {
  id: 'e10',
  type: 'speak_repeat',
  skill: 'speaking',
  refs: ['word:w0050'],
  est_seconds: 20,
  hands_free: true,
  ko: '저는 학생이에요.',
  en: 'I am a student.',
};

const respond: SpeakRespondExercise = {
  id: 'e11',
  type: 'speak_respond',
  skill: 'speaking',
  refs: ['word:w0050'],
  est_seconds: 30,
  hands_free: false,
  prompt_ko: '선생님이에요?',
  prompt_en: 'Are you a teacher? Say no, you are a student.',
  expected_ko: ['아니요, 학생이에요.', '아니요, 저는 학생이에요.'],
  model_answer_ko: '아니요, 저는 학생이에요.',
};

const chain: ListenRepeatChainExercise = {
  id: 'e12',
  type: 'listen_repeat_chain',
  skill: 'speaking',
  refs: ['word:w0050'],
  est_seconds: 45,
  hands_free: true,
  steps: [
    { ko: '학생', en: 'student' },
    { ko: '저는 학생이에요.', en: 'I am a student.' },
    { ko: '학생이에요?', en: 'Are you a student?' },
  ],
  pause_seconds: 3,
};

function disabledButtons(html: string): number {
  return (html.match(/<button[^>]*disabled/g) ?? []).length;
}

function fakeEnv(o: { recognition?: boolean; record?: boolean; standalone?: boolean } = {}): SpeechEnv {
  const ctor = function FakeRecognition() {} as unknown as RecognitionCtor;
  return {
    recognitionCtor: () => (o.recognition ? ctor : null),
    getUserMedia: o.record ? () => Promise.reject(new Error('no mic in render tests')) : null,
    MediaRecorder: o.record ? (function FakeRecorder() {} as unknown as typeof MediaRecorder) : null,
    fetch: (() => Promise.reject(new Error('no network in render tests'))) as typeof fetch,
    isStandalone: () => o.standalone ?? false,
    isOnline: () => true,
    stopSpeaking: () => {},
    setTimeout,
    clearTimeout,
    isIOS: () => false,
  };
}

function withEnv(env: SpeechEnv, node: ReactNode): string {
  return renderToStaticMarkup(<SpeechEnvContext.Provider value={env}>{node}</SpeechEnvContext.Provider>);
}

/** Visible text only (tags removed), for the romanization scan. */
function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
}

afterEach(() => {
  __resetSettingsForTests(null);
  resetSessionEngine();
});

describe('SpeakControls', () => {
  it('shows the big mic ("Tap and say it") when the browser can recognise speech', () => {
    const html = withEnv(fakeEnv({ recognition: true }), <SpeakControls expected={['학생']} onResult={noop} disabled={false} />);
    expect(html).toContain('aria-label="Tap and say it"');
    expect(html).toContain('data-phase="idle"');
    expect(html).not.toContain('I said it');
    expect(html).not.toContain('Skip, I said it');
    expect(html).not.toContain('Try 1 of 3');
    expect(disabledButtons(html)).toBe(0);
  });

  it('records for Gemini ("Tap to record") with a key and no recogniser (Home Screen app)', () => {
    updateSettings({ geminiApiKey: 'test-gemini-key' });
    const html = withEnv(
      fakeEnv({ record: true, standalone: true }),
      <SpeakControls expected={['학생']} onResult={noop} disabled={false} />,
    );
    expect(html).toContain('aria-label="Tap to record"');
    expect(html).not.toContain('test-gemini-key');
  });

  it('uses Gemini straight away once it was chosen on this page load', () => {
    updateSettings({ geminiApiKey: 'test-gemini-key' });
    setSessionEngine('gemini');
    const html = withEnv(
      fakeEnv({ recognition: true, record: true }),
      <SpeakControls expected={['학생']} onResult={noop} disabled={false} />,
    );
    expect(html).toContain('aria-label="Tap to record"');
  });

  it('falls back to the self-graded buttons with the reason when nothing can check speech', () => {
    const html = withEnv(fakeEnv(), <SpeakControls expected={['학생']} onResult={noop} disabled={false} />);
    expect(html).toContain('data-phase="manual"');
    expect(html).toContain('I said it');
    expect(html).toContain('I couldn&#x27;t');
    expect(html).toContain('Speech checking isn’t available here: this browser can’t recognise speech or record audio.');
    expect(disabledButtons(html)).toBe(0);
  });

  it('Home Screen app without a recogniser: leads with the key, links to Settings, then Safari', () => {
    const html = withEnv(
      fakeEnv({ record: true, standalone: true }),
      <SpeakControls expected={['학생']} onResult={noop} disabled={false} />,
    );
    expect(html).toContain(
      'Speech checking isn’t available in the Home Screen app on this iPhone. Add a free Gemini key in Settings → Speech recognition, or open the app in Safari.',
    );
    expect(html).toContain('<a class="button speak-settings-link" href="#/settings">Open Settings</a>');
    expect(html).toContain('I said it');
  });

  it('Home Screen app with a recogniser: the browser mic, even with a key', () => {
    updateSettings({ geminiApiKey: 'test-gemini-key' });
    const html = withEnv(
      fakeEnv({ recognition: true, record: true, standalone: true }),
      <SpeakControls expected={['학생']} onResult={noop} disabled={false} />,
    );
    expect(html).toContain('aria-label="Tap and say it"');
  });

  it('a saved key Gemini refused: says so, never "add a key"', () => {
    updateSettings({ geminiApiKey: 'test-gemini-key', speechModel: DEFAULT_GEMINI_MODEL });
    blockGemini('test-gemini-key', DEFAULT_GEMINI_MODEL);
    const html = withEnv(
      fakeEnv({ record: true, standalone: true }),
      <SpeakControls expected={['학생']} onResult={noop} disabled={false} />,
    );
    expect(html).toContain('data-phase="manual"');
    expect(html).toContain('Gemini didn’t accept your saved key or model. Check them in Settings → Speech recognition.');
    expect(html).not.toContain('refused the key'); // it may be the model, not the key
    expect(html).toContain('href="#/settings"');
    expect(html).not.toContain('Add a free Gemini key');
    expect(html).not.toContain('test-gemini-key');
  });

  it('a saved key but recording broke on this page load: says to reopen the app', () => {
    updateSettings({ geminiApiKey: 'test-gemini-key' });
    markRecordingBroken();
    const html = withEnv(
      fakeEnv({ record: true, standalone: true }),
      <SpeakControls expected={['학생']} onResult={noop} disabled={false} />,
    );
    expect(html).toContain('data-phase="manual"');
    expect(html).toContain('This page can’t record right now. Close the app and open it again.');
    expect(html).not.toContain('Add a free Gemini key');
    expect(html).not.toContain('Open Settings'); // a key won't fix it
  });

  it('is read-only when disabled', () => {
    const html = withEnv(fakeEnv({ recognition: true }), <SpeakControls expected={['학생']} onResult={noop} disabled />);
    expect(html).toContain('data-phase="done"');
    expect(disabledButtons(html)).toBe(1);
    expect(html).not.toContain('Tap and say it');
  });

  it('practice variant: a compact "Say it" button, and one short line without an engine', () => {
    const html = withEnv(
      fakeEnv({ recognition: true }),
      <SpeakControls variant="practice" expected={['학생']} onResult={noop} disabled={false} />,
    );
    expect(html).toContain('speak-controls practice');
    expect(html).toMatch(/<button[^>]*class="button speak-practice-mic"[^>]*>.*Say it<\/button>/);
    expect(html).not.toContain('I said it');
    const none = withEnv(fakeEnv(), <SpeakControls variant="practice" expected={['학생']} onResult={noop} disabled={false} />);
    expect(none).toContain('data-phase="manual"');
    expect(none).toContain('<p class="speak-practice-note">It can’t be checked here right now.</p>');
    expect(none).not.toContain('<button');
    const home = withEnv(
      fakeEnv({ record: true, standalone: true }),
      <SpeakControls variant="practice" expected={['학생']} onResult={noop} disabled={false} />,
    );
    expect(home).toContain('It can’t be checked in the Home Screen app. Add a Gemini key in Settings to check it.');
  });

  it('has no romanization in any starting state', () => {
    for (const env of [fakeEnv(), fakeEnv({ recognition: true }), fakeEnv({ record: true, standalone: true })]) {
      for (const variant of ['answer', 'practice'] as const) {
        const html = withEnv(env, <SpeakControls variant={variant} expected={['학생']} onResult={noop} disabled={false} />);
        expect(findRomanization(textOf(html))).toEqual([]);
      }
    }
  });
});

describe('Dialogue practice mic', () => {
  const dialogue: DialogueExercise = {
    id: 'e20',
    type: 'dialogue',
    skill: 'speaking',
    refs: ['word:w0001'],
    est_seconds: 30,
    hands_free: false,
    scenario: 'A colleague says hello.',
    lines: [
      { speaker: 'them', ko: '안녕하세요.', en: 'Hello.' },
      {
        speaker: 'you',
        ko: '안녕하세요.',
        en: 'Hello.',
        options: ['안녕하세요.', '안녕하세오.', '안녕히 가세요.'],
        answer: 0,
        refs: ['word:w0001'],
      },
    ],
  };

  it('shows "Say it out loud." with a practice mic under an answered turn', () => {
    const html = withEnv(
      fakeEnv({ recognition: true }),
      <Dialogue exercise={dialogue} onAnswer={noop} answered result={{ correct: true, answer: '' }} />,
    );
    expect(html).toContain('Say it out loud.');
    expect(html).toContain('speak-controls practice');
  });
});

describe('FeedbackBar titles for spoken answers', () => {
  const title = (result: Parameters<typeof FeedbackBar>[0]['result']) =>
    /<p class="feedback-title[^"]*">.*?<\/span>([^<]*)<\/p>/.exec(
      renderToStaticMarkup(<FeedbackBar exercise={repeat as Exercise} result={result} onContinue={noop} />),
    )?.[1];

  it('says "Correct!" for a checked pass, on any try', () => {
    expect(title({ correct: true, answer: '저는 학생이에요', detail: { tries: 3 } })).toBe('Correct!');
  });

  it('says "Marked as said" for "Skip, I said it" (helped, not checked)', () => {
    expect(title({ correct: true, answer: '', selfGraded: true, helped: true })).toBe('Marked as said');
  });

  it('says "Right, on another try" if a spoken answer is ever partial', () => {
    expect(title({ correct: true, answer: '저는 학생이에요', partial: true })).toBe('Right, on another try');
  });

  it('keeps "Answered with help" when Help showed the answer', () => {
    expect(title({ correct: false, answer: '', helped: true, detail: { help_level: 2 } })).toBe('Answered with help');
  });
});

describe('SpeakRepeat', () => {
  it('shows the Korean big, the English, and play + slow buttons', () => {
    const html = renderToStaticMarkup(<SpeakRepeat exercise={repeat} onAnswer={noop} answered={false} result={null} />);
    expect(html).toContain('Listen, then say it');
    expect(html).toMatch(/class="ko-big"[^>]*>저는 학생이에요\.</);
    expect(html).toContain('I am a student.');
    expect(html).toContain('aria-label="Play again"');
    expect(html).toContain('aria-label="Play slowly"');
    expect(html).toContain('I said it');
  });

  it('is read-only once answered', () => {
    const html = renderToStaticMarkup(
      <SpeakRepeat exercise={repeat} onAnswer={noop} answered result={{ correct: true, answer: '', selfGraded: true }} />,
    );
    expect(html).toContain('data-phase="done"');
    expect(html).not.toContain('I said it');
  });
});

describe('SpeakRespond', () => {
  it('shows the prompt and hides the example answer until asked', () => {
    const html = renderToStaticMarkup(<SpeakRespond exercise={respond} onAnswer={noop} answered={false} result={null} />);
    expect(html).toContain('선생님이에요?');
    expect(html).toContain('Are you a teacher?');
    expect(html).toContain('Show an example answer');
    expect(html).not.toContain(respond.model_answer_ko);
    expect(html).toContain('aria-expanded="false"');
  });
});

describe('ListenRepeatChain', () => {
  it('lists every step, shows 0/3 and a Start button before it runs', () => {
    const html = renderToStaticMarkup(<ListenRepeatChain exercise={chain} onAnswer={noop} answered={false} result={null} />);
    for (const s of chain.steps) expect(html).toContain(s.ko);
    expect(html).toContain('<span class="lrc-progress">0/3</span>');
    expect(html).toContain('>Start<');
    expect(html).not.toContain('Done');
  });

  it('shows Done and Play again once answered', () => {
    const html = renderToStaticMarkup(
      <ListenRepeatChain exercise={chain} onAnswer={noop} answered result={{ correct: true, answer: '', selfGraded: true }} />,
    );
    expect(html).toContain('Done');
    expect(html).toContain('<span class="lrc-progress">3/3</span>');
    expect(html).toContain('Play again');
  });
});
