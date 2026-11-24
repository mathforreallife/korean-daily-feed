import type { Lesson } from '../lib/lesson/types.ts';

type Scenario = NonNullable<Lesson['scenario']>;

/** The lesson's real-life scenario (title + setting), for the start screen. */
export function ScenarioCard({ scenario }: { scenario: Scenario }) {
  return (
    <div className="lesson-scenario-card">
      <p className="lesson-scenario-kicker">Scenario</p>
      <p className="lesson-scenario-title">{scenario.title}</p>
      <p className="lesson-scenario-setting">{scenario.setting}</p>
    </div>
  );
}

/** A one-line reminder of the scenario above each exercise. */
export function ScenarioBanner({ scenario }: { scenario: Scenario }) {
  return (
    <p className="lesson-scenario-banner" title={scenario.setting}>
      <ScenarioIcon />
      <span>{scenario.title}</span>
    </p>
  );
}

function ScenarioIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="9.5" r="2.5" fill="currentColor" />
    </svg>
  );
}
