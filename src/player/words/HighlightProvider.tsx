// Mark a word you don't know (PLAN §17): one provider per lesson.
// - `marking` turns word marking on: every Korean word (KoText) and Korean
//   tile becomes tappable. The player turns it off on each new exercise.
// - Tapping a word opens WordPopover (meaning, play, Save to practise).
// - Saved words go to My words through saveWord; tapping Save again removes
//   them through unsaveWord, with the token saveWord returned.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { saveWord, unsaveWord, type SavedWordUndo } from '../../lib/sync/index.ts';
import { playSfx } from '../../lib/audio/sfx.ts';
import { loadBank, type Bank } from '../bank.ts';
import { addSaved, isSavedText, removeSaved, resolveWord, type ResolvedWord, type SavedWord } from './resolve.ts';
import { HighlightContext, type HighlightApi } from './context.ts';
import type { PopoverAnchor } from './position.ts';
import { WordPopover } from './WordPopover.tsx';
import './words.css';

export interface HighlightProviderProps {
  lessonId: string | null;
  children: ReactNode;
}

interface Open {
  text: string;
  anchor: PopoverAnchor;
  opener: HTMLElement | null;
}

function anchorOf(el: HTMLElement | null): PopoverAnchor {
  const r = el?.getBoundingClientRect();
  return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : { top: 0, bottom: 0, left: 0, right: 0 };
}

export function HighlightProvider({ lessonId, children }: HighlightProviderProps) {
  const [marking, setMarking] = useState(false);
  const [bank, setBank] = useState<Bank | null>(null);
  const [saved, setSaved] = useState<SavedWord[]>([]);
  const [open, setOpen] = useState<Open | null>(null);
  /** Undo tokens by saved key (null when the save failed). */
  const tokens = useRef(new Map<string, Promise<SavedWordUndo | null>>());
  /** The last unsave per word, until it has run: saving the word again waits for it. */
  const unsaving = useRef(new Map<string, Promise<void>>());
  const exerciseId = useRef<string | null>(null);

  // The bank is a lazy chunk; load it once for meanings and dictionary forms.
  useEffect(() => {
    let alive = true;
    loadBank().then(
      (b) => {
        if (alive) setBank(b);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, []);

  const index = bank?.index ?? null;

  const save = useCallback(
    (w: ResolvedWord) => {
      if (!w.hangul || tokens.current.has(w.hangul)) return;
      setSaved((s) => addSaved(s, w));
      playSfx('pop');
      const input = {
        lessonId,
        exerciseId: exerciseId.current,
        hangul: w.hangul,
        english: w.english ?? '',
        wordId: w.wordId,
      };
      // Save, un-save, save again: the un-save must be written first, or it
      // could take back the row the new save relies on.
      const before = unsaving.current.get(w.hangul);
      const pending = (before ? before.then(() => saveWord(input)) : saveWord(input)).catch(() => null);
      tokens.current.set(w.hangul, pending);
      void pending.then((token) => {
        // Couldn't save (no storage): don't pretend it was saved.
        if (token === null && tokens.current.get(w.hangul) === pending) {
          tokens.current.delete(w.hangul);
          setSaved((s) => removeSaved(s, w.hangul));
        }
      });
    },
    [lessonId],
  );

  const unsave = useCallback((hangul: string) => {
    const pending = tokens.current.get(hangul);
    tokens.current.delete(hangul);
    setSaved((s) => removeSaved(s, hangul));
    playSfx('tap');
    if (!pending) return;
    const done = pending.then((token) => (token ? unsaveWord(token) : undefined)).catch(() => {});
    unsaving.current.set(hangul, done);
    void done.then(() => {
      if (unsaving.current.get(hangul) === done) unsaving.current.delete(hangul);
    });
  }, []);

  const api = useMemo<HighlightApi>(
    () => ({
      marking,
      setMarking,
      bank,
      saved,
      isSaved: (text) => isSavedText(saved, text, index),
      openWord: (text, el) => {
        playSfx('tap');
        setOpen({ text, anchor: anchorOf(el), opener: el });
      },
      setExercise: (id) => {
        exerciseId.current = id;
      },
    }),
    [marking, bank, saved, index],
  );

  const word = open ? resolveWord(open.text, index) : null;
  const savedKey = word ? (saved.find((s) => s.hangul === word.hangul || s.shown === word.shown)?.hangul ?? null) : null;

  return (
    <HighlightContext.Provider value={api}>
      {children}
      {open && word && (
        <WordPopover
          key={`${open.text}|${open.anchor.top}|${open.anchor.left}`}
          word={word}
          loading={bank === null}
          saved={savedKey !== null}
          anchor={open.anchor}
          onToggleSave={() => (savedKey !== null ? unsave(savedKey) : save(word))}
          onClose={() => {
            const opener = open.opener;
            setOpen(null);
            if (opener?.isConnected) opener.focus();
          }}
        />
      )}
    </HighlightContext.Provider>
  );
}
