// Settings screen: a server render (no browser, so no voices and no audio).
import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SettingsScreen } from './SettingsScreen.tsx';
import { __resetSettingsForTests, updateSettings } from '../lib/settings/index.ts';

afterEach(() => __resetSettingsForTests(null));

describe('SettingsScreen', () => {
  it('renders every section with the current settings', () => {
    __resetSettingsForTests(null);
    updateSettings({ geminiApiKey: 'secret-key', newWordTarget: 2, pcKeyboard: false });
    const html = renderToStaticMarkup(<SettingsScreen email="me@example.com" />);
    for (const heading of ['Settings', 'Voice', 'Speech recognition', 'Typing', 'Lessons', 'Account']) {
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
});
