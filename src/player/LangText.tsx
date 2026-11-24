import type { AnswerPart } from './contract.ts';

/** Renders Korean/English parts, each with its own `lang` (Korean in the Korean font). */
export function LangText({ parts }: { parts: readonly AnswerPart[] }) {
  return (
    <>
      {parts.map((part, i) =>
        part.lang === 'ko' ? (
          <span key={i} lang="ko" className="ko">
            {part.text}
          </span>
        ) : (
          <span key={i} lang="en">
            {part.text}
          </span>
        ),
      )}
    </>
  );
}
