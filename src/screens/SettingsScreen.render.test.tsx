// Settings screen: a server render (no browser, so no voices and no audio).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SettingsScreen } from './SettingsScreen.tsx';
import { __resetPausesForTests, __resetSettingsForTests, pauseKind, updateSettings } from '../lib/settings/index.ts';
import { SpeechEnvContext, type SpeechEnv } from '../lib/speech/env.ts';
import type { RecognitionCtor } from '../lib/speech/types.ts';

function fakeEnv(o: { recognition?: boolean; standalone?: boolean; ios?: boolean } = {}): SpeechEnv {
  const ctor = function FakeRecognition() {} as unknown as RecognitionCtor;
  return {
    recognitionCtor: () => (o.recognition ? ctor : null),
    getUserMedia: null,
    MediaRecorder: null,
    fetch: (() => Promise.reject(new Error('no network in render tests'))) as typeof fetch,
    isStandalone: () => o.standalone ?? false,
    isOnline: () => true,
    stopSpeaking: () => {},
    setTimeout,
    clearTimeout,
    isIOS: () => o.ios ?? false,
  };
}

function renderWith(env: SpeechEnv): string {
  return renderToStaticMarkup(
    <SpeechEnvContext.Provider value={env}>
      <SettingsScreen email="me@example.com" />
    </SpeechEnvContext.Provider>,
  );
}

/** Just the Speech recognition section. */
function speechSection(html: string): string {
  const start = html.indexOf('>Speech recognition</h2>');
  const end = html.indexOf('>Speaking and listening</h2>');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end);
}

afterEach(() => {
  __resetSettingsForTests(null);
  __resetPausesForTests();
  vi.useRealTimers();
});

describe('SettingsScreen', () => {
  it('renders every section with the current settings', () => {
    __resetSettingsForTests(null);
    updateSettings({ geminiApiKey: 'secret-key', newWordTarget: 2, pcKeyboard: false });
    const html = renderToStaticMarkup(<SettingsScreen email="me@example.com" />);
    for (const heading of [
      'Settings',
      'Voice',
      'Sounds',
      'Speech recognition',
      'Speaking and listening',
      'Typing',
      'Lessons',
      'Account',
    ]) {
      expect(html).toContain(`>${heading}</h`);
    }
    expect(html).toContain('me@example.com');
    expect(html).toContain('Log out');
    expect(html).toContain('type="password"');
    expect(html).toContain('value="secret-key"');
    expect(html).toContain('gemini-3.5-flash-lite');
    expect(html).not.toContain('gemini-2.5-flash');
    expect(html).toMatch(/aria-pressed="true"[^>]*>2</);
    expect(html).toContain('Spoken Content');
    expect(html.toLowerCase()).not.toContain('romaniz');
  });

  it('shows the sound effects switch, on by default, with a preview', () => {
    __resetSettingsForTests(null);
    const html = renderToStaticMarkup(<SettingsScreen email="me@example.com" />);
    expect(html).toMatch(/Sound effects<\/span>/);
    expect(html).toMatch(/Sound effects<\/span>.*?<input[^>]*role="switch"[^>]*checked=""/);
    // No Web Audio on the server: it says so instead of a dead Play button.
    expect(html).toContain('can’t play sound effects');
  });

  it('offers a 1-hour pause for speaking and listening when nothing is paused', () => {
    __resetSettingsForTests(null);
    __resetPausesForTests();
    const html = renderToStaticMarkup(<SettingsScreen email={undefined} />);
    expect(html).toContain('Speaking exercises are on');
    expect(html).toContain('Listening exercises are on');
    expect(html.match(/Pause for 1 hour/g)).toHaveLength(2);
    expect(html).not.toContain('Resume');
  });

  it('shows a pause with its end time and a Resume button', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 24, 9, 30));
    __resetSettingsForTests(null);
    __resetPausesForTests();
    pauseKind('speaking');
    const html = renderToStaticMarkup(<SettingsScreen email={undefined} />);
    expect(html).toContain('Speaking exercises paused until <strong>10:30</strong>');
    expect(html.match(/>Resume</g)).toHaveLength(1);
    expect(html.match(/Pause for 1 hour/g)).toHaveLength(1);
    expect(html).toContain('Listening exercises are on');
  });

  describe('Speech recognition (spec §4, PLAN §18)', () => {
    it('says what works on an iPhone in Safari, with a tap-to-test button and no mic started', () => {
      __resetSettingsForTests(null);
      updateSettings({ geminiApiKey: 'secret-key' });
      const html = speechSection(renderWith(fakeEnv({ recognition: true, ios: true })));
      expect(html).toContain('Safari’s Korean recognition');
      expect(html).toMatch(/Gemini fallback: <strong>key saved/);
      expect(html).toContain('>Test speech recognition</button>');
      expect(html).not.toContain('Listening');
    });

    it('Home Screen app without a recogniser: says so, leads with a Gemini key, offers no mic test', () => {
      __resetSettingsForTests(null);
      const html = speechSection(renderWith(fakeEnv({ standalone: true, ios: true })));
      expect(html).toContain('Speech checking: <strong>not available in the Home Screen app</strong>');
      expect(html).toContain(
        'Safari’s speech recognition isn’t available in the Home Screen app here. Add a Gemini key below to check speaking, or open the app in Safari.',
      );
      expect(html).toMatch(/Gemini fallback: <strong>no key</);
      expect(html).not.toContain('Test speech recognition');
      // With a key saved it doesn't ask for one.
      updateSettings({ geminiApiKey: 'secret-key' });
      const k = speechSection(renderWith(fakeEnv({ standalone: true, ios: true })));
      expect(k).toContain('so Gemini checks your speaking.');
      expect(k).not.toContain('Add a Gemini key below');
    });

    it('Home Screen app with a recogniser: the normal status and the tap-to-test button', () => {
      __resetSettingsForTests(null);
      const html = speechSection(renderWith(fakeEnv({ recognition: true, standalone: true, ios: true })));
      expect(html).toContain('Safari’s Korean recognition');
      expect(html).toContain('>Test speech recognition</button>');
      expect(html).not.toContain('Home Screen app');
    });

    it('says when this browser has no recognition (the server render too)', () => {
      __resetSettingsForTests(null);
      expect(speechSection(renderWith(fakeEnv()))).toContain('not available in this browser');
      expect(speechSection(renderToStaticMarkup(<SettingsScreen email={undefined} />))).toContain(
        'not available in this browser',
      );
    });

    it('hides the key, offers Show, Save, Test and Remove, and explains where to get one', () => {
      __resetSettingsForTests(null);
      updateSettings({ geminiApiKey: 'secret-key' });
      const html = speechSection(renderWith(fakeEnv({ recognition: true })));
      expect(html).toMatch(/<input[^>]*type="password"[^>]*value="secret-key"/);
      expect(html.match(/secret-key/g)).toHaveLength(1); // only the field's own value
      expect(html).toContain('aria-label="Show key"');
      expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*>Save key</);
      expect(html).toMatch(/<button class="button" type="button">Test key<\/button>/);
      expect(html).toContain('>Remove key</button>');
      expect(html).toContain('Google AI Studio (aistudio.google.com) → Get API key');
      expect(html).toContain('Generative Language API');
    });

    it('disables Test key when there is no key', () => {
      __resetSettingsForTests(null);
      const html = speechSection(renderWith(fakeEnv()));
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Test key</);
      expect(html).not.toContain('Remove key');
    });

    it('offers the suggested models and the default, with no warning for the default', () => {
      __resetSettingsForTests(null);
      const html = speechSection(renderWith(fakeEnv()));
      expect(html).toMatch(/<input[^>]*list="[^"]+"[^>]*value="gemini-3\.5-flash-lite"/);
      for (const m of ['gemini-3.5-flash-lite', 'gemini-3.5-transcribe', 'gemini-3.1-flash-lite', 'gemini-3.6-flash']) {
        expect(html).toContain(`<option value="${m}">`);
      }
      const listId = html.match(/list="([^"]+)"/)?.[1];
      expect(html).toContain(`<datalist id="${listId}">`);
      expect(html).toContain('Default: gemini-3.5-flash-lite');
      expect(html).not.toContain('being retired');
    });

    it('warns about a retiring model and offers the default', () => {
      __resetSettingsForTests(null);
      updateSettings({ speechModel: 'gemini-2.5-pro' });
      const html = speechSection(renderWith(fakeEnv()));
      expect(html).toContain('value="gemini-2.5-pro"');
      expect(html).toContain('This model is being retired (1 Dec 2026). Use the default.');
      expect(html).toContain('>Use the default</button>');
    });

    it('shows a saved old default as the new default', () => {
      __resetSettingsForTests(null);
      updateSettings({ speechModel: 'gemini-2.5-flash' });
      const html = speechSection(renderWith(fakeEnv()));
      expect(html).toContain('value="gemini-3.5-flash-lite"');
      expect(html).not.toContain('being retired');
    });

    it('has the EEA data-use note', () => {
      __resetSettingsForTests(null);
      const html = speechSection(renderWith(fakeEnv()));
      expect(html).toContain('Clips of your spoken answers go to Google only when Gemini checks them.');
      expect(html).toContain('in the EEA');
      expect(html).toContain('paid-tier data terms apply even on the free quota');
      expect(html).toContain('anything private');
    });

    it('is plain English with no romanization', () => {
      __resetSettingsForTests(null);
      const html = speechSection(renderWith(fakeEnv({ recognition: true, ios: true })));
      expect(html.toLowerCase()).not.toContain('romaniz');
      expect(html).not.toMatch(/[\uAC00-\uD7A3]/);
    });
  });
});
