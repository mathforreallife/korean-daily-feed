import type { AnswerPart } from './contract.ts';
import { KoText } from './words/KoText.tsx';

/**
 * Renders Korean/English parts, each with its own `lang` (Korean in the Korean
 * font). With `markable`, Korean parts can be marked word by word (PLAN §17).
 */
export function LangText({ parts, markable = false }: { parts: readonly AnswerPart[]; markable?: boolean }) {
  return (
    <>
      {parts.map((part, i) =>
        part.lang === 'ko' ? (
          markable ? (
            <KoText key={i} text={part.text} className="ko" />
          ) : (
            <span key={i} lang="ko" className="ko">
              {part.text}
            </span>
          )
        ) : (
          <span key={i} lang="en">
            {part.text}
          </span>
        ),
      )}
    </>
  );
}
