// The "More" bottom sheet (PLAN §16): What does this mean?, I don't need this
// word, Ask a question, Report a problem, Play slower. A modal dialog with a
// focus trap; Esc, the close button and the backdrop close it.
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Exercise } from '../lib/lesson/types.ts';
import { speak } from '../lib/audio/speak.ts';
import { MAX_NOTE_LENGTH, recordNote } from '../lib/sync/index.ts';
import { useKeyboardBox } from '../lib/ui/index.ts';
import { KoreanTextArea } from '../components/KoreanKeyboard/index.ts';
import { loadBank, type Bank } from './bank.ts';
import { breakdownExercise, grammarNotes, mainKorean, wordRefsOf } from './breakdown.ts';
import { langParts } from './hints.ts';
import { LangText } from './LangText.tsx';
import './MoreSheet.css';

export type MoreView = 'menu' | 'explain' | 'not_needed' | 'question' | 'problem';

const SLOW_RATE = 0.6;

export interface MoreSheetProps {
  exercise: Exercise;
  lessonId: string | null;
  /** The view to open on. Default 'menu'. */
  initialView?: MoreView;
  /** Show only the initial view, with no way back to the menu (e.g. from the Help panel). */
  only?: boolean;
  /** Refs already marked "I don't need this word" in this lesson. */
  notNeeded: readonly string[];
  /**
   * "I don't need this word" toggles: the player flags the word and skips it,
   * or, when it is already marked, undoes that (PLAN §17).
   */
  onNotNeeded: (ref: string, ko: string | null) => void;
  onClose: () => void;
}

const TITLES: Record<MoreView, string> = {
  menu: 'More',
  explain: 'What does this mean?',
  not_needed: 'I don’t need this word',
  question: 'Ask a question',
  problem: 'Report a problem',
};

const FOCUSABLE =
  'button:not([disabled]), [href], textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Loads the word bank; null while loading, 'error' if it failed. */
function useBank(enabled: boolean): Bank | null | 'error' {
  const [bank, setBank] = useState<Bank | null | 'error'>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadBank().then(
      (b) => {
        if (alive) setBank(b);
      },
      () => {
        if (alive) setBank('error');
      },
    );
    return () => {
      alive = false;
    };
  }, [enabled]);
  return bank;
}

export function MoreSheet({
  exercise,
  lessonId,
  initialView = 'menu',
  only = false,
  notNeeded,
  onNotNeeded,
  onClose,
}: MoreSheetProps) {
  const [view, setView] = useState<MoreView>(initialView);
  const sheetRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const bank = useBank(view === 'explain' || view === 'not_needed');
  const speaking = useRef(0);
  // With the iPhone keyboard open, the sheet sits in the part of the screen above it.
  const kb = useKeyboardBox();

  // Remember what had focus, and give it back on close.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const playing = speaking;
    return () => {
      playing.current++;
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  // Focus the heading whenever the view changes, so a screen reader reads it.
  useEffect(() => {
    headingRef.current?.focus();
  }, [view]);

  // Esc and the Tab trap listen on the document, not the sheet, so they still
  // work when focus has dropped to <body> (e.g. a focused button was replaced).
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      // The PC keyboard's keys are buttons with tabIndex -1: not Tab stops.
      const items = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === headingRef.current || !sheet.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !sheet.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);

  async function playSlower() {
    const mine = ++speaking.current;
    for (const text of mainKorean(exercise)) {
      if (speaking.current !== mine) return;
      await speak(text, { rate: SLOW_RATE });
    }
  }

  const canGoBack = !only && view !== 'menu';

  return createPortal(
    <div
      className={kb ? 'more-layer above-keyboard' : 'more-layer'}
      style={kb ? { top: kb.top, height: kb.height, bottom: 'auto' } : undefined}
    >
      <div className="more-backdrop" aria-hidden="true" onClick={onClose} />
      <div
        ref={sheetRef}
        className="more-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={kb ? { maxHeight: kb.height } : undefined}
      >
        <div className="more-head">
          {canGoBack ? (
            <button type="button" className="more-icon-button" aria-label="Back" onClick={() => setView('menu')}>
              <BackIcon />
            </button>
          ) : (
            <span className="more-icon-spacer" />
          )}
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className="more-title">
            {TITLES[view]}
          </h2>
          <button type="button" className="more-icon-button" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>

        <div className="more-body">
          {view === 'menu' && (
            <ul className="more-menu">
              <li>
                <button type="button" className="more-menu-item" onClick={() => setView('explain')}>
                  What does this mean?
                </button>
              </li>
              <li>
                <button type="button" className="more-menu-item" onClick={() => setView('not_needed')}>
                  I don’t need this word
                </button>
              </li>
              <li>
                <button type="button" className="more-menu-item" onClick={() => setView('question')}>
                  Ask a question
                </button>
              </li>
              <li>
                <button type="button" className="more-menu-item" onClick={() => setView('problem')}>
                  Report a problem
                </button>
              </li>
              <li>
                <button type="button" className="more-menu-item" onClick={() => void playSlower()}>
                  Play slower
                </button>
              </li>
            </ul>
          )}

          {view === 'explain' && <ExplainView exercise={exercise} bank={bank} />}

          {view === 'not_needed' && (
            <NotNeededView exercise={exercise} bank={bank} notNeeded={notNeeded} onNotNeeded={onNotNeeded} />
          )}

          {(view === 'question' || view === 'problem') && (
            <NoteView key={view} kind={view} exercise={exercise} lessonId={lessonId} />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Loading({ bank }: { bank: Bank | null | 'error' }) {
  if (bank === 'error') return <p className="more-muted">Couldn’t load the word list. Try again when you’re online.</p>;
  return <p className="more-muted">Loading…</p>;
}

function ExplainView({ exercise, bank }: { exercise: Exercise; bank: Bank | null | 'error' }) {
  if (!bank || bank === 'error') return <Loading bank={bank} />;
  const sentences = breakdownExercise(exercise, bank.index);
  const notes = grammarNotes(exercise, bank.grammar);
  return (
    <div className="more-explain">
      {sentences.map((s, i) => (
        <section key={i} className="more-sentence">
          <p className="more-sentence-ko" lang="ko">
            {s.ko}
          </p>
          <dl className="more-words">
            {s.rows.map((row, j) => (
              <div key={j} className="more-word">
                <dt lang="ko">{row.text}</dt>
                <dd>
                  {row.word ? (
                    <>
                      {row.word.hangul !== row.text && (
                        <span className="more-word-base" lang="ko">
                          {row.word.hangul}
                        </span>
                      )}
                      <span lang="en">{row.word.english}</span>
                    </>
                  ) : (
                    <span className="more-muted">Not in the word list yet</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {notes.length > 0 && (
        <section className="more-grammar">
          <h3>Grammar</h3>
          {notes.map((n) => (
            <div key={n.id} className="more-grammar-note">
              <p className="more-grammar-pattern">
                <LangText parts={langParts(n.pattern)} />
              </p>
              <p>
                <LangText parts={langParts(n.meaning)} />
              </p>
              {n.rule && (
                <p className="more-muted">
                  <LangText parts={langParts(n.rule)} />
                </p>
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

interface NotNeededViewProps {
  exercise: Exercise;
  bank: Bank | null | 'error';
  notNeeded: readonly string[];
  onNotNeeded: (ref: string, ko: string | null) => void;
}

function NotNeededView({ exercise, bank, notNeeded, onNotNeeded }: NotNeededViewProps) {
  if (!bank || bank === 'error') return <Loading bank={bank} />;
  const refs = wordRefsOf(exercise, bank.words);
  if (refs.length === 0) return <p className="more-muted">This exercise has no words to skip.</p>;
  const anyDone = refs.some((r) => notNeeded.includes(r.ref));
  return (
    <div className="more-not-needed">
      <p className="more-muted">
        Choose the word you don’t need. It’s skipped for the rest of this lesson. Tap it again to undo.
      </p>
      <ul className="more-menu">
        {refs.map((r) => {
          const done = notNeeded.includes(r.ref);
          return (
            <li key={r.ref}>
              <button
                type="button"
                className={done ? 'more-menu-item pressed pop' : 'more-menu-item'}
                aria-pressed={done}
                onClick={() => onNotNeeded(r.ref, r.ko)}
              >
                <span className="more-word-choice">
                  {r.ko ? <span lang="ko">{r.ko}</span> : <span>One of my words</span>}
                  {r.en && <span className="more-muted">{r.en}</span>}
                </span>
                {done && <span className="more-done">Skipped — tap to undo</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {anyDone && (
        <p className="more-confirm" role="status">
          Skipped. Tomorrow’s lesson will leave it out.
        </p>
      )}
    </div>
  );
}

interface NoteViewProps {
  kind: 'question' | 'problem';
  exercise: Exercise;
  lessonId: string | null;
}

function NoteView({ kind, exercise, lessonId }: NoteViewProps) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const fieldId = useId();
  const statusRef = useRef<HTMLParagraphElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const kb = useKeyboardBox();

  // The iPhone keyboard opened (or moved): keep Send in view inside the sheet.
  useEffect(() => {
    if (kb && document.activeElement?.closest('.more-note')) sendRef.current?.scrollIntoView({ block: 'nearest' });
  }, [kb]);

  // Send is replaced by the status: move focus there so it stays in the sheet.
  useEffect(() => {
    if (state === 'sent') statusRef.current?.focus();
  }, [state]);

  async function send() {
    if (!text.trim() || state === 'sending') return;
    setState('sending');
    try {
      await recordNote({ lessonId, exerciseId: exercise.id, refs: exercise.refs, kind, text: text.normalize('NFC') });
      setState('sent');
    } catch {
      setState('error');
    }
  }

  if (state === 'sent') {
    return (
      <p ref={statusRef} tabIndex={-1} className="more-confirm" role="status">
        {kind === 'question'
          ? 'Your next lesson will answer this.'
          : 'Thanks. The next lesson will take this into account.'}
      </p>
    );
  }

  return (
    <form
      className="more-note"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label htmlFor={fieldId} className="more-muted">
        {kind === 'question' ? 'What would you like to know about this exercise?' : 'What’s wrong with this exercise?'}
      </label>
      {/* Mostly English with some Korean: autocorrect stays on, and on a PC the
          computer's keys start in English (the 한/EN chip or the on-screen keys type Hangul). */}
      <KoreanTextArea
        id={fieldId}
        className="more-textarea"
        rows={4}
        maxLength={MAX_NOTE_LENGTH}
        value={text}
        mixed
        defaultMapping="en"
        mappingKey="note"
        keepInView={false}
        onChange={(e) => setText(e.target.value)}
        onSubmit={() => void send()}
      />
      {state === 'error' && <p className="more-error">Couldn’t save it. Please try again.</p>}
      <button ref={sendRef} type="submit" className="button primary" disabled={!text.trim() || state === 'sending'}>
        {kind === 'question' ? 'Send question' : 'Send report'}
      </button>
    </form>
  );
}

function CloseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M15 5l-7 7 7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
