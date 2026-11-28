// Server render of the keyboard (no browser here) plus the device check.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { KoreanKeyboard } from './KoreanKeyboard.tsx';
import { ANY_COARSE_QUERY, FINE_POINTER_QUERY, isPcKeyboardDevice } from './device.ts';
import type { KoreanInputApi } from './useKoreanInput.ts';

function fakeApi(patch: Partial<KoreanInputApi> = {}): KoreanInputApi {
  const noop = () => {};
  return {
    typeJamo: noop,
    backspace: noop,
    space: noop,
    enter: noop,
    commit: noop,
    isComposing: () => false,
    mappingAvailable: true,
    mappingOn: true,
    setMappingOn: noop,
    lastPhysicalKey: null,
    ...patch,
  };
}

describe('KoreanKeyboard', () => {
  const html = renderToStaticMarkup(<KoreanKeyboard input={fakeApi()} />);

  it('has 26 letter keys in three rows plus Shift, Space, Backspace and Enter', () => {
    expect(html.match(/class="kk-key kk-letter/g)).toHaveLength(26);
    expect(html.match(/class="kk-row"/g)).toHaveLength(3);
    for (const name of ['Shift', 'Space', 'Backspace', 'Enter']) expect(html).toContain(`aria-label="${name}"`);
  });

  it('shows the 2-beolsik jamo in Hangul only', () => {
    const letters = [...html.matchAll(/data-code="Key[A-Z]">([^<]*)</g)].map((m) => m[1]);
    expect(letters.join('')).toBe('ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ');
    const koBlock = /<div class="kk-rows" lang="ko">(.*?)<\/div><div class="kk-row kk-row-bottom/.exec(html)?.[1] ?? '';
    expect(koBlock.replace(/<[^>]*>/g, '')).not.toMatch(/[A-Za-z]/);
  });

  it('keys never take focus', () => {
    expect(html.match(/<button/g)?.length).toBe(html.match(/tabindex="-1"/g)?.length);
  });

  it('shows the 한/EN chip only when the mapping is available', () => {
    expect(html).toContain('kk-chip on');
    const off = renderToStaticMarkup(<KoreanKeyboard input={fakeApi({ mappingOn: false })} />);
    expect(off).toContain('class="kk-chip"');
    const none = renderToStaticMarkup(<KoreanKeyboard input={fakeApi({ mappingAvailable: false })} />);
    expect(none).not.toContain('kk-chip');
  });

  it('marks the last physical key', () => {
    const lit = renderToStaticMarkup(<KoreanKeyboard input={fakeApi({ lastPhysicalKey: { code: 'KeyG', n: 3 } })} />);
    expect(lit).toMatch(/kk-key-flash" tabindex="-1" data-code="KeyG"/);
  });
});

describe('isPcKeyboardDevice', () => {
  const mm = (fine: boolean, coarse: boolean) => (q: string) => ({
    matches: q === FINE_POINTER_QUERY ? fine : q === ANY_COARSE_QUERY ? coarse : false,
  });

  it('is true only with a fine pointer and no touch', () => {
    expect(isPcKeyboardDevice(mm(true, false))).toBe(true);
    expect(isPcKeyboardDevice(mm(true, true))).toBe(false); // touchscreen laptop / iPad with trackpad
    expect(isPcKeyboardDevice(mm(false, true))).toBe(false); // iPhone
  });

  it('is false without matchMedia (server, old browsers)', () => {
    expect(isPcKeyboardDevice()).toBe(false);
  });
});

describe('the 한/EN chip without a mouse', () => {
  it('names its Ctrl+Space shortcut and stays out of the Tab order', () => {
    const html = renderToStaticMarkup(<KoreanKeyboard input={fakeApi()} />);
    const chip = /<button[^>]*class="kk-chip[^"]*"[^>]*>/.exec(html)?.[0] ?? '';
    expect(chip).toContain('aria-keyshortcuts="Control+Space"');
    expect(chip).toContain('tabindex="-1"');
    expect(html).toContain('<kbd>Ctrl</kbd>+<kbd>Space</kbd>');
  });

  it('has no chip or hint when the mapping is off in Settings', () => {
    const html = renderToStaticMarkup(<KoreanKeyboard input={fakeApi({ mappingAvailable: false })} />);
    expect(html).not.toContain('kk-chip');
    expect(html).not.toContain('Ctrl');
  });
});
