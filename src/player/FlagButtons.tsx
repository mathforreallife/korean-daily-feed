export type Flag = 'known' | 'too_easy' | 'practise_more';

const FLAGS: { flag: Flag; label: string }[] = [
  { flag: 'known', label: 'Already know' },
  { flag: 'too_easy', label: 'Too easy' },
  { flag: 'practise_more', label: 'Practise more next time' },
];

export interface FlagButtonsProps {
  /** Flags already set on this exercise. */
  set: readonly Flag[];
  onFlag: (flag: Flag) => void;
}

/** The three flag buttons under every exercise. Each can be set once. */
export function FlagButtons({ set, onFlag }: FlagButtonsProps) {
  return (
    <div className="flag-buttons" role="group" aria-label="Mark this item">
      {FLAGS.map(({ flag, label }) => {
        const pressed = set.includes(flag);
        return (
          <button
            key={flag}
            type="button"
            className={pressed ? 'flag-button pressed' : 'flag-button'}
            aria-pressed={pressed}
            aria-disabled={pressed}
            onClick={() => {
              if (!pressed) onFlag(flag);
            }}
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
