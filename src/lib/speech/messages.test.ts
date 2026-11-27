import { describe, expect, it } from 'vitest';
import { GEMINI_NO_KEY_HINT, GEMINI_OFFER_LABEL, GEMINI_REFUSED_HINT, messageFor, type MessageContext } from './messages.ts';
import { SPEECH_ERROR_CODES } from './types.ts';

const contexts: MessageContext[] = [];
for (const standalone of [false, true])
  for (const hasKey of [false, true]) for (const isIOS of [false, true]) contexts.push({ standalone, hasKey, isIOS });

// Romanized Korean that must never appear (CLAUDE.md: Hangul only).
const ROMANIZATION = /\b(annyeong|haseyo|juseyo|kamsa|gamsa|hamnida|imnida|saranghae|hangeul|eoseo|mul|bul|yo)\b/i;

describe('messageFor', () => {
  it('has a non-empty title and body for every code in every context', () => {
    for (const code of SPEECH_ERROR_CODES) {
      for (const ctx of contexts) {
        const m = messageFor(code, ctx);
        expect(m.title.trim(), code).not.toBe('');
        expect(m.body.trim(), code).not.toBe('');
      }
    }
  });

  it('contains no romanization and no Hangul', () => {
    const texts = [GEMINI_NO_KEY_HINT, GEMINI_OFFER_LABEL, GEMINI_REFUSED_HINT];
    for (const code of SPEECH_ERROR_CODES) for (const ctx of contexts) {
      const m = messageFor(code, { ...ctx, model: 'gemini-3.5-flash-lite' });
      texts.push(m.title, m.body);
    }
    for (const t of texts) {
      expect(t).not.toMatch(ROMANIZATION);
      expect(t).not.toMatch(/[ᄀ-ᇿ㄰-㆏가-힯]/);
    }
  });

  it('spec §3.3 texts', () => {
    const pc: MessageContext = { standalone: false, hasKey: false, isIOS: false };
    expect(messageFor('no-speech', pc)).toEqual({
      title: "I didn't hear anything.",
      body: 'Tap Try again, then speak a little louder and closer.',
    });
    expect(messageFor('mic-busy', pc)).toEqual(messageFor('audio-capture', pc));
    expect(messageFor('network', pc).title).toBe('Speech checking needs the internet.');
    expect(messageFor('gemini-quota', pc).title).toBe('The free Gemini limit is used up for now.');
    expect(messageFor('gemini-region', pc).title).toBe("Gemini's free tier isn't available here.");
    expect(messageFor('gemini-key', pc).body).toContain('Settings → Speech recognition');
    expect(messageFor('gemini-blocked', pc)).toEqual(messageFor('gemini-failed', pc));
    expect(messageFor('timeout', pc).title).toBe('That took too long.');
    expect(messageFor('no-mic', pc).body).toContain("Can't speak now");
  });

  it('iPhone and PC variants for a blocked mic', () => {
    const ios = messageFor('not-allowed', { standalone: false, hasKey: false, isIOS: true });
    const pc = messageFor('not-allowed', { standalone: false, hasKey: false, isIOS: false });
    expect(ios.title).toBe('The microphone is blocked for this site.');
    expect(ios.body).toContain('aA → Website Settings → Microphone → Allow');
    expect(pc.body).toContain('address bar');
  });

  it('the Home Screen app has no aA menu: a blocked mic says how to get the prompt again', () => {
    const home = messageFor('not-allowed', { standalone: true, hasKey: true, isIOS: true });
    expect(home.body).not.toContain('aA');
    expect(home.body).toContain('Close the app completely');
    expect(home.body).toContain('Settings → Safari → Microphone');
  });

  it('errors shown with a Try again button say "Try again", not "the mic"', () => {
    const pc: MessageContext = { standalone: false, hasKey: false, isIOS: false };
    for (const code of ['no-speech', 'aborted', 'timeout'] as const) {
      expect(messageFor(code, pc).body).toContain('Try again');
      expect(messageFor(code, pc).body).not.toContain('the mic');
    }
  });

  it('Dictation/Siri text for service-not-allowed on iPhone', () => {
    const m = messageFor('service-not-allowed', { standalone: false, hasKey: true, isIOS: true });
    expect(m.title).toBe("Safari's speech recognition is off.");
    expect(m.body).toContain('Enable Dictation');
    expect(m.body).toContain('Siri');
  });

  it('Home Screen app vs other unsupported browsers', () => {
    const home = messageFor('unsupported', { standalone: true, hasKey: true, isIOS: true });
    expect(home.title).toBe("Speech checking doesn't work in the Home Screen app.");
    expect(home.body).toBe('Open the app in Safari to use it, or use Gemini.');
    expect(messageFor('unsupported', { standalone: true, hasKey: false, isIOS: true }).body).not.toContain('Gemini');
    const other = messageFor('unsupported', { standalone: false, hasKey: false, isIOS: false });
    expect(other.title).toBe("This browser can't check speech.");
  });

  it('names the model when it was not found', () => {
    expect(messageFor('gemini-model', { standalone: false, hasKey: true, isIOS: false, model: 'gemini-9' }).title).toBe(
      'Gemini model “gemini-9” wasn\'t found.',
    );
    expect(messageFor('gemini-model', { standalone: false, hasKey: true, isIOS: false }).body).toBe('Use the default in Settings.');
  });
});
