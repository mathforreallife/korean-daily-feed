// Server render of the shared Korean fields: the iPhone IME attributes, and no
// PC keyboard where there is no fine pointer (the server has none, like iPhone).
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { KoreanKeyboardDock, KoreanTextArea, KoreanTextInput } from './KoreanTextField.tsx';

describe('KoreanTextInput', () => {
  it('has the iPhone Korean typing attributes', () => {
    const html = renderToStaticMarkup(<KoreanTextInput aria-label="Word" className="answer-input" onSubmit={() => {}} />);
    expect(html).toMatch(/^<input [^>]*>$/);
    for (const attr of [
      'type="text"',
      'inputMode="text"',
      'autoComplete="off"',
      'enterKeyHint="done"',
      'lang="ko"',
      'autoCapitalize="off"',
      'autoCorrect="off"',
      'spellCheck="false"',
      'class="answer-input"',
      'aria-label="Word"',
    ]) {
      expect(html).toContain(attr);
    }
    expect(html).not.toContain('korean-keyboard');
  });

  it('lets the caller override an attribute', () => {
    const html = renderToStaticMarkup(<KoreanTextInput enterKeyHint="next" lang="ko-KR" />);
    expect(html).toContain('enterKeyHint="next"');
    expect(html).toContain('lang="ko-KR"');
    // No onSubmit: Enter keeps its native meaning, so no "done" hint.
    expect(renderToStaticMarkup(<KoreanTextInput />)).not.toContain('enterKeyHint');
  });
});

describe('KoreanTextArea', () => {
  it('mixed English and Korean keeps the iPhone defaults (no lang, autocorrect on)', () => {
    const html = renderToStaticMarkup(<KoreanTextArea mixed rows={4} defaultValue="Why 은요?" />);
    expect(html).toMatch(/^<textarea [^>]*>Why 은요\?<\/textarea>$/);
    expect(html).not.toContain('lang=');
    expect(html).not.toContain('autoCorrect');
    expect(html).not.toContain('autoCapitalize');
  });

  it('a Korean textarea gets lang="ko" and no autocorrect', () => {
    const html = renderToStaticMarkup(<KoreanTextArea />);
    expect(html).toContain('lang="ko"');
    expect(html).toContain('autoCorrect="off"');
  });
});

describe('KoreanKeyboardDock', () => {
  it('renders its fields and no keyboard without a fine pointer', () => {
    const html = renderToStaticMarkup(
      <KoreanKeyboardDock>
        <KoreanTextInput aria-label="Word 1" />
        <input aria-label="Meaning 1" />
        <KoreanTextInput aria-label="Word 2" />
      </KoreanKeyboardDock>,
    );
    expect(html.match(/<input/g)).toHaveLength(3);
    expect(html.match(/lang="ko"/g)).toHaveLength(2);
    expect(html).not.toContain('korean-keyboard');
  });
});
