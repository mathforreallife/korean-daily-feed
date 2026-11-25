// Korean text that can be marked word by word (PLAN §17).
// - Outside a lesson (no HighlightProvider) it is plain text.
// - In marking mode every Korean word is a button that opens the word card.
// - Saved words stay highlighted when marking is off.
// Never put KoText inside a <button> (buttons can't nest): show the Korean
// next to the button instead.
import { useMemo, type ElementType } from 'react';
import { useHighlight } from './context.ts';
import { textSegments, type Span, type TextPart } from './resolve.ts';

export interface KoTextProps {
  text: string;
  /** The element to render (default span). It always gets lang="ko". */
  as?: ElementType;
  className?: string;
  id?: string;
  /** A span to emphasise (the new word in its example sentence), as <mark class="new-word-highlight">. */
  emphasis?: Span | null;
  /**
   * No wrapper element while nothing is marked or saved (for a part of a
   * sentence whose parent already has lang="ko").
   */
  bare?: boolean;
}

function Parts({ parts }: { parts: readonly TextPart[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.em ? (
          <mark key={i} className="new-word-highlight">
            {p.text}
          </mark>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

export function KoText({ text, as: Tag = 'span', className, id, emphasis = null, bare = false }: KoTextProps) {
  const hl = useHighlight();
  const segments = useMemo(() => textSegments(text, emphasis), [text, emphasis]);
  const marking = hl?.marking ?? false;
  const anySaved = (hl?.saved.length ?? 0) > 0;

  // Plain text (the common case): one string, or the emphasis split.
  if (!hl || (!marking && !anySaved)) {
    if (bare) return emphasis ? <Parts parts={segments.flatMap((s) => s.parts)} /> : <>{text}</>;
    if (!emphasis) {
      return (
        <Tag className={className} id={id} lang="ko">
          {text}
        </Tag>
      );
    }
    return (
      <Tag className={className} id={id} lang="ko">
        <Parts parts={segments.flatMap((s) => s.parts)} />
      </Tag>
    );
  }

  const cls = [className, marking ? 'ko-marking' : null].filter(Boolean).join(' ') || undefined;
  return (
    <Tag className={cls} id={id} lang="ko">
      {segments.map((seg, i) => {
        if (!seg.isWord) return <Parts key={i} parts={seg.parts} />;
        const saved = hl.isSaved(seg.text);
        if (marking) {
          return (
            <button
              key={i}
              type="button"
              className={saved ? 'ko-word saved' : 'ko-word'}
              aria-haspopup="dialog"
              onClick={(e) => hl.openWord(seg.text, e.currentTarget)}
            >
              <Parts parts={seg.parts} />
            </button>
          );
        }
        return saved ? (
          <mark key={i} className="ko-word-saved pop">
            <Parts parts={seg.parts} />
          </mark>
        ) : (
          <Parts key={i} parts={seg.parts} />
        );
      })}
    </Tag>
  );
}
