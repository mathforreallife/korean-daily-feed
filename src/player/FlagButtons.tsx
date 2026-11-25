import type { ItemFlag } from './contract.ts';

/** The flags the buttons set ('not_needed' comes from the More sheet). */
export type Flag = Exclude<ItemFlag, 'not_needed'>;

const FLAGS: { flag: Flag; label: string }[] = [
  { flag: 'known', label: 'Already know' },
  { flag: 'too_easy', label: 'Too easy' },
  { flag: 'challenging', label: 'Challenging' },
  { flag: 'practise_more', label: 'Practise more next time' },
];

export interface FlagButtonsProps {
  /** Flags already set on this exercise. */
  set: readonly Flag[];
  /** Called on every tap: the player sets the flag, or clears it when it is set (PLAN §17). */
  onFlag: (flag: Flag) => void;
}

/** The four flag buttons under every exercise (a 2×2 grid). Tapping a pressed one clears it. */
export function FlagButtons({ set, onFlag }: FlagButtonsProps) {
  return (
    <div className="flag-buttons" role="group" aria-label="Mark this item">
      {FLAGS.map(({ flag, label }) => {
        const pressed = set.includes(flag);
        return (
          <button
            key={flag}
            type="button"
            className={pressed ? `flag-button flag-${flag} pressed pop` : `flag-button flag-${flag}`}
            aria-pressed={pressed}
            onClick={() => onFlag(flag)}
          >
            {pressed && (
              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path
                  d="M5 12.5l4.5 4.5L19 7.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            {label}
          </button>
        );
      })}
    </div>
  );
}
