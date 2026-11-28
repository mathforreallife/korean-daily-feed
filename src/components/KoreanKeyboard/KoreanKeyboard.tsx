// The on-screen 2-beolsik keyboard for PCs (PLAN §6). Purely presentational:
// it sends keys to a KoreanInputApi from useKoreanInput.
// Keys never take focus (tabIndex -1, mousedown default prevented on the whole
// keyboard), so the caret stays in the text field.
import { useState, type MouseEvent } from 'react';
import { KEYBOARD_ROWS, type KeyboardKey } from '../../lib/hangul/index.ts';
import { SHIFT_OFF, afterKey, isShifted, jamoFor, tapShift, type ShiftState } from './shift.ts';
import type { KoreanInputApi } from './useKoreanInput.ts';
import './KoreanKeyboard.css';

export interface KoreanKeyboardProps {
  input: KoreanInputApi;
}

const keepFocus = (e: MouseEvent) => e.preventDefault();

function ShiftIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 4 3.5 12.5H8V20h8v-7.5h4.5Z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BackspaceIcon() {
  return (
    <svg width="24" height="22" viewBox="0 0 26 24" aria-hidden="true" focusable="false">
      <path d="M8.5 5H22a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 22 19H8.5L2.5 12Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="m12 9 6 6m0-6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function EnterIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M19 5v7a2 2 0 0 1-2 2H5m4-4-4 4 4 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function KoreanKeyboard({ input }: KoreanKeyboardProps) {
  const [shift, setShift] = useState<ShiftState>(SHIFT_OFF);
  const shifted = isShifted(shift);
  const flash = input.lastPhysicalKey;

  function letter(k: KeyboardKey) {
    input.typeJamo(jamoFor(k, shift));
    setShift(afterKey);
  }

  function other(run: () => void) {
    run();
    setShift(afterKey);
  }

  const shiftLabel = shift.mode === 'locked' ? 'Shift (locked)' : 'Shift';

  return (
    // mousedown anywhere on the keyboard (a gap between keys, the padding) must not blur the field
    // and end the syllable being composed.
    <div
      className="korean-keyboard"
      role="group"
      aria-label="Korean keyboard"
      data-shift={shift.mode}
      onMouseDown={keepFocus}
    >
      <div className="kk-rows" lang="ko">
        {KEYBOARD_ROWS.map((row, i) => (
          <div className="kk-row" key={i}>
            {row.map((k) => {
              const hasShifted = k.shifted !== k.base;
              const label = jamoFor(k, shift);
              const flashing = flash?.code === k.code;
              const cls = ['kk-key', 'kk-letter'];
              if (shifted && hasShifted) cls.push('kk-key-shifted');
              if (flashing) cls.push('kk-key-flash');
              return (
                <button
                  // Remounting on each physical press restarts the flash animation.
                  key={flashing ? `${k.code}-${flash.n}` : k.code}
                  type="button"
                  className={cls.join(' ')}
                  tabIndex={-1}
                  data-code={k.code}
                  onMouseDown={keepFocus}
                  onClick={() => letter(k)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="kk-row kk-row-bottom">
        <button
          type="button"
          className={shifted ? 'kk-key kk-fn kk-shift on' : 'kk-key kk-fn kk-shift'}
          tabIndex={-1}
          aria-label={shiftLabel}
          aria-pressed={shifted}
          title="Shift: ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ. Tap twice to lock."
          onMouseDown={keepFocus}
          onClick={(e) => setShift((s) => tapShift(s, e.timeStamp || performance.now()))}
        >
          <ShiftIcon filled={shifted} />
          {shift.mode === 'locked' && <span className="kk-lock-dot" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="kk-key kk-fn kk-space"
          tabIndex={-1}
          aria-label="Space"
          onMouseDown={keepFocus}
          onClick={() => other(input.space)}
        >
          <span className="kk-space-bar" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="kk-key kk-fn kk-backspace"
          tabIndex={-1}
          aria-label="Backspace"
          onMouseDown={keepFocus}
          onClick={() => other(input.backspace)}
        >
          <BackspaceIcon />
        </button>
        <button
          type="button"
          className="kk-key kk-enter"
          tabIndex={-1}
          aria-label="Enter"
          onMouseDown={keepFocus}
          onClick={() => other(input.enter)}
        >
          <EnterIcon />
        </button>
      </div>
      {input.mappingAvailable && (
        <div className="kk-footer">
          <MappingChip input={input} />
        </div>
      )}
    </div>
  );
}

/**
 * The 한/EN chip: whether the computer's own keys type Korean. Shown in the
 * keyboard's footer, or alone under the field when the on-screen keyboard is
 * turned off in Settings but the mapping is still on. Ctrl+Space in the field
 * flips it too (useKoreanInput).
 */
export function MappingChip({ input, alone = false }: { input: KoreanInputApi; alone?: boolean }) {
  const chip = (
    <>
      <button
        type="button"
        className={input.mappingOn ? 'kk-chip on' : 'kk-chip'}
        tabIndex={-1}
        aria-pressed={input.mappingOn}
        aria-label="Computer keys type Korean"
        aria-keyshortcuts="Control+Space"
        title={
          input.mappingOn
            ? 'Your keyboard types Korean. Click (or Ctrl+Space) to type English.'
            : 'Your keyboard types English. Click (or Ctrl+Space) to type Korean.'
        }
        onMouseDown={keepFocus}
        onClick={() => input.setMappingOn(!input.mappingOn)}
      >
        <span className="kk-chip-ko">한</span>
        <span className="kk-chip-sep" aria-hidden="true">
          /
        </span>
        <span className="kk-chip-en">EN</span>
      </button>
      <span className="kk-footer-note" aria-live="polite">
        {input.mappingOn ? 'Keyboard keys type Korean' : 'Keyboard keys type English'}
      </span>
      {/* The chip isn't a Tab stop (Tab goes from the field to Check): this switches it without a mouse. */}
      <span className="kk-shortcut" aria-hidden="true">
        <kbd>Ctrl</kbd>+<kbd>Space</kbd>
      </span>
    </>
  );
  if (!alone) return chip;
  return (
    <div className="kk-footer kk-chip-alone" onMouseDown={keepFocus}>
      {chip}
    </div>
  );
}
