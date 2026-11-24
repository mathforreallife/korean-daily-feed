import { useEffect, useRef, useState } from 'react';
import type { Exercise, Lesson } from '../lib/lesson/types.ts';
import { stopSpeaking } from '../lib/audio/speak.ts';
import { recordAttempt, recordFlag, recordNote, setLessonStatus } from '../lib/sync/index.ts';
import { href } from '../app/routes.ts';
import type { ExerciseComponent, ExerciseResult } from './contract.ts';
import { EXERCISES } from './exercises/index.ts';
import { FeedbackBar } from './FeedbackBar.tsx';
import { FlagButtons, type Flag } from './FlagButtons.tsx';
import { HelpButton, HelpPanel } from './HelpButton.tsx';
import { withHelp, type HelpState } from './hints.ts';
import { LessonSummary } from './LessonSummary.tsx';
import { MoreSheet, type MoreView } from './MoreSheet.tsx';
import { ScenarioBanner } from './ScenarioCard.tsx';
import {
  advance,
  answerCurrent,
  createQueue,
  currentItem,
  isDone,
  markKnown,
  progress,
  queueStats,
  skipRef,
  type PlayerQueue,
  type QueueStats,
} from './queue.ts';
import './player.css';
import './LessonPlayer.css';

export interface LessonPlayerProps {
  lesson: Lesson;
  /** null for the demo lesson: attempts are saved, the lesson status is not. */
  lessonId: string | null;
}

/** Runs a sync call without waiting; the sync layer queues offline, so errors are dropped. */
function fireAndForget(fn: () => Promise<void>) {
  void Promise.resolve()
    .then(fn)
    .catch(() => {});
}

interface Finished {
  stats: QueueStats;
  timeMs: number;
  newWords: { ko: string; en: string }[];
}

function newWordsOf(q: PlayerQueue): { ko: string; en: string }[] {
  const seen = new Set<string>();
  const words: { ko: string; en: string }[] = [];
  for (const { exercise: e } of q.items) {
    if (e.type !== 'new_word' || q.skipped.includes(e.id) || seen.has(e.word.id)) continue;
    seen.add(e.word.id);
    words.push({ ko: e.word.ko, en: e.word.en });
  }
  return words;
}

function CloseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/** Plays a lesson one exercise at a time, then shows the summary. */
export function LessonPlayer({ lesson, lessonId }: LessonPlayerProps) {
  const [queue, setQueue] = useState(() => createQueue(lesson));
  const [result, setResult] = useState<ExerciseResult | null>(null);
  const [flags, setFlags] = useState<Record<string, Flag[]>>({});
  const [finished, setFinished] = useState<Finished | null>(null);
  /** Help level of the current item (keyed, so it resets on the next item). */
  const [help, setHelp] = useState<{ key: string; level: HelpState }>({ key: '', level: 0 });
  /** The open More sheet, keyed to the item it was opened on. */
  const [sheet, setSheet] = useState<{ key: string; view: MoreView; only: boolean } | null>(null);
  /** Refs marked "I don't need this word" in this lesson. */
  const [notNeeded, setNotNeeded] = useState<string[]>([]);

  const lessonStart = useRef(0);
  const itemStart = useRef(0);
  /** Key of the item already answered, so a second onAnswer call is ignored. */
  const answeredKey = useRef<string | null>(null);

  const item = currentItem(queue);
  const itemKey = item?.key ?? 'done';
  const helpLevel: HelpState = help.key === itemKey ? help.level : 0;

  useEffect(() => {
    lessonStart.current = performance.now();
    return () => stopSpeaking();
  }, []);

  useEffect(() => {
    itemStart.current = performance.now();
    window.scrollTo(0, 0);
  }, [itemKey]);

  function finish(q: PlayerQueue) {
    stopSpeaking();
    setQueue(q);
    setResult(null);
    setFinished({
      stats: queueStats(q),
      timeMs: performance.now() - lessonStart.current,
      newWords: newWordsOf(q),
    });
    if (lessonId) fireAndForget(() => setLessonStatus(lessonId, 'completed'));
  }

  function goNext(q: PlayerQueue) {
    const next = advance(q);
    if (isDone(next)) {
      finish(next);
      return;
    }
    setResult(null);
    setQueue(next);
  }

  function handleAnswer(raw: ExerciseResult) {
    if (!item || answeredKey.current === item.key) return;
    answeredKey.current = item.key;
    const { exercise } = item;
    const ms = Math.max(0, Math.round(performance.now() - itemStart.current));
    const res = withHelp(raw, helpLevel);
    fireAndForget(() =>
      recordAttempt({
        lessonId,
        exerciseId: exercise.id,
        refs: exercise.refs,
        skill: exercise.skill,
        correct: res.correct,
        answer: res.answer,
        ms,
        ...(exercise.placement ? { placement: true } : {}),
        ...(res.helped ? { helped: true } : {}),
        ...(res.missedRefs && res.missedRefs.length > 0 ? { missedRefs: res.missedRefs } : {}),
        ...(res.detail ? { detail: res.detail } : {}),
      }),
    );
    const q = answerCurrent(queue, res.correct, res.focusedRetry);
    // A new word card has no right or wrong: move straight on unless there is a formal tip to show.
    if (exercise.type === 'new_word' && !exercise.formal_tip) {
      goNext(q);
      return;
    }
    setQueue(q);
    setResult(res);
  }

  function handleNotNeeded(ref: string, ko: string | null) {
    if (!item || notNeeded.includes(ref)) return;
    setNotNeeded([...notNeeded, ref]);
    fireAndForget(() => recordFlag([ref], 'not_needed'));
    fireAndForget(() =>
      recordNote({
        lessonId,
        exerciseId: item.exercise.id,
        refs: [ref],
        kind: 'not_needed',
        text: ko ? `I don't need this word: ${ko}` : "I don't need this word.",
      }),
    );
    setQueue((q) => skipRef(q, ref));
  }

  function handleFlag(flag: Flag) {
    if (!item) return;
    const { exercise } = item;
    const current = flags[exercise.id] ?? [];
    if (current.includes(flag)) return;
    setFlags({ ...flags, [exercise.id]: [...current, flag] });
    fireAndForget(() => recordFlag(exercise.refs, flag));
    if (flag !== 'known') return;
    const answered = result !== null;
    const q = markKnown(queue, answered);
    if (answered) {
      setQueue(q);
    } else if (isDone(q)) {
      finish(q);
    } else {
      // Skipped: no attempt is recorded.
      stopSpeaking();
      setQueue(q);
    }
  }

  function close() {
    if (!window.confirm('Leave this lesson? Your answers so far are saved.')) return;
    stopSpeaking();
    window.location.hash = href('home');
  }

  if (finished) {
    return (
      <div className="lesson-player">
        <LessonSummary
          title={lesson.title}
          stats={finished.stats}
          newWords={finished.newWords}
          timeMs={finished.timeMs}
          onDone={() => {
            window.location.hash = href('home');
          }}
        />
      </div>
    );
  }

  if (!item) return <div className="lesson-player" />;

  const { done, total } = progress(queue);
  const doneNow = Math.min(total, done + (result ? 1 : 0));
  const pct = total === 0 ? 0 : Math.round((doneNow / total) * 100);
  const exercise = item.exercise;
  const Component = EXERCISES[exercise.type] as ExerciseComponent<Exercise>;

  // A dialogue grows line by line. While it runs, the player fills the screen and
  // the chat scrolls inside, so the flag buttons stay put under the finger.
  const chatLayout = exercise.type === 'dialogue' && !result;
  const playerClass = result
    ? 'lesson-player has-feedback'
    : chatLayout
      ? 'lesson-player chat-layout'
      : 'lesson-player';

  return (
    <div className={playerClass}>
      <header className="lesson-player-header">
        <button type="button" className="lesson-close" aria-label="Close lesson" onClick={close}>
          <CloseIcon />
        </button>
        <div
          className="lesson-progress"
          role="progressbar"
          aria-label="Lesson progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={doneNow}
        >
          <div className="lesson-progress-fill" style={{ width: `${pct}%` }} />
        </div>
      </header>

      {lesson.scenario && <ScenarioBanner scenario={lesson.scenario} />}

      <div className="lesson-exercise-head">
        <p className="lesson-section-label">{item.attempt > 0 ? 'Practise again' : item.sectionTitle}</p>
        {!result && (
          <HelpButton exercise={exercise} level={helpLevel} onLevel={(level) => setHelp({ key: item.key, level })} />
        )}
      </div>

      {!result && (
        <HelpPanel
          exercise={exercise}
          level={helpLevel}
          onLevel={(level) => setHelp({ key: item.key, level })}
          onExplain={() => setSheet({ key: item.key, view: 'explain', only: true })}
        />
      )}

      <div className="lesson-exercise">
        <Component
          key={item.key}
          exercise={exercise}
          onAnswer={handleAnswer}
          answered={result !== null}
          result={result}
        />
      </div>

      {/* Before answering the flags sit under the exercise; afterwards they move into
          the feedback bar so they are never hidden behind it on a phone. */}
      {!result && <FlagButtons set={flags[exercise.id] ?? []} onFlag={handleFlag} />}

      <div className="lesson-player-spacer" />

      {result && (
        <FeedbackBar
          key={item.key}
          exercise={exercise}
          result={result}
          onContinue={() => goNext(queue)}
          flags={<FlagButtons set={flags[exercise.id] ?? []} onFlag={handleFlag} />}
          onMore={() => setSheet({ key: item.key, view: 'menu', only: false })}
        />
      )}

      {sheet && sheet.key === item.key && (
        <MoreSheet
          key={`${sheet.key}|${sheet.view}`}
          exercise={exercise}
          lessonId={lessonId}
          initialView={sheet.view}
          only={sheet.only}
          notNeeded={notNeeded}
          onNotNeeded={handleNotNeeded}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}
