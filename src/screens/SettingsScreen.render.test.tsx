// Settings screen: a server render (no browser, so no voices and no audio).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SettingsScreen } from './SettingsScreen.tsx';
import { __resetPausesForTests, __resetSettingsForTests, pauseKind, updateSettings } from '../lib/settings/index.ts';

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
    expect(html).toContain('gemini-2.5-flash');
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
});
