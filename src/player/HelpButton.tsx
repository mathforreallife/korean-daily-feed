// The Help button (PLAN §16): the first tap shows a hint, "Show answer" then
// reveals the answer. It is the only help: translate_type's own "Show hint"
// became Help's first step (PLAN §17). The player records helped=true on the result, and an
// answer given after "Show answer" counts as wrong-with-help.
import { useEffect, useState } from 'react';
import type { Exercise } from '../lib/lesson/types.ts';
import { loadBank } from './bank.ts';
import { grammarNotes } from './breakdown.ts';
import { hasHelp, hintFor, type HelpState, type HintGrammar } from './hints.ts';
import { LangText } from './LangText.tsx';

export interface HelpButtonProps {
  exercise: Exercise;
  level: HelpState;
  onLevel: (level: 1 | 2) => void;
}

function HelpIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" />
      <path
        d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.6v.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="12" cy="17.2" r="1.2" fill="currentColor" />
    </svg>
  );
}

/** The small "Help" button in the exercise header. Hidden when the type has no help. */
export function HelpButton({ exercise, level, onLevel }: HelpButtonProps) {
  if (!hasHelp(exercise) || level > 0) return null;
  return (
    <button type="button" className="help-button" aria-expanded={false} onClick={() => onLevel(1)}>
      <HelpIcon />
      Help
    </button>
  );
}

export interface HelpPanelProps {
  exercise: Exercise;
  level: HelpState;
  onLevel: (level: 1 | 2) => void;
  /** Opens "What does this mean?". */
  onExplain: () => void;
}

/** The hint (level 1) and the answer (level 2), under the exercise header. */
export function HelpPanel({ exercise, level, onLevel, onExplain }: HelpPanelProps) {
  const [grammar, setGrammar] = useState<{ id: string; notes: HintGrammar[] } | null>(null);
  const wantsGrammar = exercise.type === 'choose_form' && exercise.refs.some((r) => r.startsWith('grammar:'));

  // choose_form hints name the grammar idea, which lives in the lazily loaded bank.
  useEffect(() => {
    if (!wantsGrammar || level === 0) return;
    let alive = true;
    loadBank()
      .then((bank) => {
        if (alive) setGrammar({ id: exercise.id, notes: grammarNotes(exercise, bank.grammar) });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [exercise, wantsGrammar, level]);

  if (level === 0 || !hasHelp(exercise)) return null;
  const notes = grammar?.id === exercise.id ? grammar.notes : [];
  const hint = hintFor(exercise, 1, { grammar: notes });
  const answer = level === 2 ? hintFor(exercise, 2) : null;

  return (
    <div className="help-panel" role="region" aria-label="Help">
      {hint && (
        <p className="help-hint">
          <LangText parts={hint.parts} markable />
        </p>
      )}
      {answer && (
        <>
          <p className="help-answer">
            <LangText parts={answer.parts} markable />
          </p>
          <p className="help-note muted">With the answer shown, this counts as not known yet.</p>
        </>
      )}
      <div className="help-actions">
        {level === 1 && (
          <button type="button" className="button help-action" onClick={() => onLevel(2)}>
            Show answer
          </button>
        )}
        <button type="button" className="button help-action" onClick={onExplain}>
          What does this mean?
        </button>
      </div>
    </div>
  );
}
