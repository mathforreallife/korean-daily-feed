// One answer option (role="radio") that can be marked (PLAN §17 "every Korean
// word on screen can be tapped"). Normally a button that picks the option.
// While word marking is on it is a plain element instead: its Korean words
// (KoText) become tappable, and a tap on the option never picks it, the same
// as tiles and pairs in marking mode. Buttons can't nest, hence the swap.
import type { ReactNode } from 'react';
import { useHighlight } from '../words/context.ts';

export interface ChoiceOptionProps {
  checked: boolean;
  className: string;
  disabled?: boolean;
  lang?: string;
  onSelect: () => void;
  children: ReactNode;
}

export function ChoiceOption({ checked, className, disabled = false, lang, onSelect, children }: ChoiceOptionProps) {
  const marking = useHighlight()?.marking ?? false;
  if (marking) {
    return (
      // No aria-disabled: it would disable the word buttons inside for assistive tech too.
      <div role="radio" aria-checked={checked} className={`${className} marking`} lang={lang}>
        {children}
      </div>
    );
  }
  return (
    <button type="button" role="radio" aria-checked={checked} className={className} lang={lang} disabled={disabled} onClick={onSelect}>
      {children}
    </button>
  );
}
