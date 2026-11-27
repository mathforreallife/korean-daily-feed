// The lesson player: one exercise at a time, the feedback bar, flags, Help,
// More, then the summary. PLAN §17 adds:
// - word marking (HighlightProvider wraps the player; the marker sits next to
//   Help; saved words get one review exercise each at the end);
// - "Can't speak/listen now" (skip with no penalty, pause that kind for an hour);
// - undo for every flag and for "I don't need this word";
// - half-right typing (result.partial goes into the attempt);
// - sound effects at the right moments.
import { useEffect, useRef, useState } from 'react';
import type { Exercise, Lesson } from '../lib/lesson/types.ts';
import { stopSpeaking } from '../lib/audio/speak.ts';
import { playSfx } from '../lib/audio/sfx.ts';
import { isPaused, usePauses, type PauseKind } from '../lib/settings/index.ts';
import {
  recordAttempt,
  recordFlag,
  recordNote,
  setLessonStatus,
  undoFlag,
  type FlagUndo,
} from '../lib/sync/index.ts';
import { cancelNote, undoNotNeededText } from '../lib/sync/notes.ts';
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
import { SkipButtons } from './SkipButtons.tsx';
import {
  attemptSkill,
  dialogueSayItSkip,
  pauseKindsOf,
  pausedMessage,
  skipPausedItems,
  type PauseSkip,
  type PausedKinds,
} from './skips.ts';
import { Toast } from './Toast.tsx';
import { useToast } from './useToast.ts';
import { useHighlight } from './words/context.ts';
import { HighlightProvider } from './words/HighlightProvider.tsx';
import { MarkingHint, MarkWordsButton } from './words/MarkWordsButton.tsx';
import { shortMeaning } from './words/resolve.ts';
import { SAVED_REVIEW_LABEL, savedWordReviews } from './words/review.ts';
import {
  advance,
  answerCurrent,
  appendReview,
  createQueue,
  currentItem,
  droppedByRef,
  heldBack,
  isDone,
  markKnown,
  pendingRetries,
  progress,
  queueStats,
  skipCurrent,
  skipRef,
  unmarkKnown,
  unskipRef,
  type DroppedItem,
  type PlayerQueue,
  type QueueItem,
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
function fireAndForget(fn: () => Promise<unknown>) {
  void Promise.resolve()
    .then(fn)
    .catch(() => {});
}

interface Finished {
  stats: QueueStats;
  timeMs: number;
  newWords: { ko: string; en: string }[];
}

/** Milliseconds for timing answers (only ever read in event handlers and effects). */
function nowMs(): number {
  return performance.now();
}

/** Which kinds are paused right now. */
function pausedNow(): PausedKinds {
  return { speaking: isPaused('speaking'), listening: isPaused('listening') };
}

/** Skips the items a speaking/listening pause covers, from the current one on, and lists them. */
function skipPausedNow(q: PlayerQueue): { queue: PlayerQueue; skipped: PauseSkip[] } {
  return skipPausedItems(q, pausedNow());
}

/** skipPausedNow without the list (to look ahead). */
function skipPaused(q: PlayerQueue): PlayerQueue {
  return skipPausedNow(q).queue;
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
export function LessonPlayer(props: LessonPlayerProps) {
  return (
    <HighlightProvider lessonId={props.lessonId}>
      <PlayerBody {...props} />
    </HighlightProvider>
  );
}

/** What "I don't need this word" did, to take back on undo. */
interface NotNeededUndo {
  items: DroppedItem[];
  token: Promise<FlagUndo | null>;
  /** The 'not_needed' note's id (null when it couldn't be queued). */
  noteId: Promise<string | null>;
  /** The exercise it was marked on (the undo note names the same one). */
  exerciseId: string;
}

function PlayerBody({ lesson, lessonId }: LessonPlayerProps) {
  const hl = useHighlight();
  const pauses = usePauses();
  const { toast, show: showToast, clear: clearToast } = useToast();
  /** The first queue, with what an active pause skipped before the first exercise. */
  const [start] = useState(() => skipPausedNow(createQueue(lesson)));
  const [queue, setQueue] = useState(start.queue);
  const [result, setResult] = useState<ExerciseResult | null>(null);
  const [flags, setFlags] = useState<Record<string, Flag[]>>({});
  const [finished, setFinished] = useState<Finished | null>(null);
  /** Help level of the current item (keyed, so it resets on the next item). */
  const [help, setHelp] = useState<{ key: string; level: HelpState }>({ key: '', level: 0 });
  /** The open More sheet, keyed to the item it was opened on. */
  const [sheet, setSheet] = useState<{ key: string; view: MoreView; only: boolean } | null>(null);
  /** Refs marked "I don't need this word" in this lesson. */
  const [notNeeded, setNotNeededState] = useState<string[]>([]);
  /** The same, for code that may run from an older render (the saved-word review in moveTo). */
  const notNeededRef = useRef<string[]>([]);
  const setNotNeeded = (refs: string[]) => {
    notNeededRef.current = refs;
    setNotNeededState(refs);
  };

  const lessonStart = useRef(0);
  const itemStart = useRef(0);
  /** Key of the item already answered, so a second onAnswer call is ignored. */
  const answeredKey = useRef<string | null>(null);
  /** Undo tokens of the flags set in this lesson, by "<exercise id>|<flag>". */
  const flagTokens = useRef(new Map<string, Promise<FlagUndo | null>>());
  /** Retries "Already know" dropped on an answered item, by source id. */
  const knownRestore = useRef(new Map<string, QueueItem[]>());
  /** What "I don't need this word" dropped, by ref. */
  const notNeededRestore = useRef(new Map<string, NotNeededUndo>());
  /** The saved-word review is added once, when the lesson first reaches its end. */
  const savedReviewAdded = useRef(false);
  /** Exercises already sent as 'skipped' notes in this lesson (one note each). */
  const notedSkips = useRef(new Set<string>());

  const item = currentItem(queue);
  const itemKey = item?.key ?? 'done';
  const helpLevel: HelpState = help.key === itemKey ? help.level : 0;
  const exerciseId = item?.exercise.id ?? null;

  useEffect(() => {
    lessonStart.current = performance.now();
    return () => stopSpeaking();
  }, []);

  /**
   * Sends one 'skipped' note per exercise a pause skipped (PLAN §17: the next
   * lesson makes up the speaking or listening). Each exercise once per lesson.
   */
  const noteSkips = useRef((skips: readonly PauseSkip[]) => {
    for (const s of skips) {
      if (notedSkips.current.has(s.exerciseId)) continue;
      notedSkips.current.add(s.exerciseId);
      fireAndForget(() => recordNote({ lessonId, exerciseId: s.exerciseId, refs: s.refs, kind: 'skipped', text: s.kind }));
    }
  });

  // What a pause skipped before the first exercise (a lesson started during the hour).
  useEffect(() => {
    noteSkips.current(start.skipped);
  }, [start]);

  useEffect(() => {
    itemStart.current = performance.now();
    window.scrollTo(0, 0);
  }, [itemKey]);

  // Words saved from now on belong to this exercise.
  useEffect(() => {
    hl?.setExercise(exerciseId);
  }, [hl, exerciseId]);

  function finish(q: PlayerQueue) {
    stopSpeaking();
    // No 'complete' sound here: Celebration plays it when the summary mounts
    // (also on a summary shown with everything skipped, where finish never runs).
    hl?.setMarking(false);
    setQueue(q);
    setResult(null);
    setFinished({
      stats: queueStats(q),
      timeMs: nowMs() - lessonStart.current,
      newWords: newWordsOf(q),
    });
    if (lessonId) fireAndForget(() => setLessonStatus(lessonId, 'completed'));
  }

  /**
   * Shows `q` (already moved on): skips what a pause covers, adds the
   * saved-word review the first time the end is reached, or finishes.
   */
  /** skipPausedNow, sending a 'skipped' note for each exercise it skips. */
  function skipPausedNoted(q: PlayerQueue): PlayerQueue {
    const { queue: next, skipped } = skipPausedNow(q);
    noteSkips.current(skipped);
    return next;
  }

  function moveTo(q: PlayerQueue) {
    hl?.setMarking(false);
    let next = skipPausedNoted(q);
    if (isDone(next) && !savedReviewAdded.current) {
      savedReviewAdded.current = true;
      const reviews =
        hl?.bank && hl.saved.length > 0
          ? savedWordReviews(hl.saved, hl.bank.words, {
              listening: !isPaused('listening'),
              preferred: newWordsOf(q),
              // Words marked "I don't need this word" stay out (PLAN §16: skipped for the rest of the lesson).
              exclude: notNeededRef.current,
              seed: lesson.id,
            })
          : [];
      if (reviews.length > 0) {
        next = skipPausedNoted(appendReview(next, reviews, { sectionTitle: SAVED_REVIEW_LABEL, label: SAVED_REVIEW_LABEL }));
      }
    }
    if (isDone(next)) {
      finish(next);
      return;
    }
    setResult(null);
    setQueue(next);
  }

  function goNext(q: PlayerQueue) {
    clearToast();
    moveTo(advance(q));
  }

  function handleAnswer(raw: ExerciseResult) {
    if (!item || answeredKey.current === item.key) return;
    answeredKey.current = item.key;
    const { exercise } = item;
    const ms = Math.max(0, Math.round(nowMs() - itemStart.current));
    const res = withHelp(raw, helpLevel);
    clearToast();
    playSfx(exercise.type === 'new_word' ? 'select' : res.correct ? 'correct' : 'wrong');
    // A dialogue played while speaking is paused left out its "say it" step: a
    // 'skipped' note (the next lesson makes up the speaking) and no speaking credit.
    const paused = pausedNow();
    const sayItSkip = dialogueSayItSkip(exercise, paused);
    if (sayItSkip) noteSkips.current([sayItSkip]);
    const detail = sayItSkip ? { ...res.detail, speaking_skipped: true } : res.detail;
    fireAndForget(() =>
      recordAttempt({
        lessonId,
        exerciseId: exercise.id,
        refs: exercise.refs,
        skill: attemptSkill(exercise, paused),
        correct: res.correct,
        answer: res.answer,
        ms,
        ...(exercise.placement ? { placement: true } : {}),
        ...(res.helped ? { helped: true } : {}),
        ...(res.partial ? { partial: true } : {}),
        ...(res.missedRefs && res.missedRefs.length > 0 ? { missedRefs: res.missedRefs } : {}),
        ...(detail ? { detail } : {}),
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

  /** "Can't speak now" / "Can't listen now": no attempt, no penalty, paused for an hour. */
  function handleCant(kind: PauseKind) {
    if (!item || result) return;
    const { exercise } = item;
    pauses.pause(kind);
    playSfx('tap');
    noteSkips.current([{ exerciseId: exercise.id, refs: exercise.refs, kind }]);
    showToast(`${kind === 'speaking' ? 'Can’t speak now?' : 'Can’t listen now?'} ${pausedMessage(kind)}`);
    // A dialogue still asks for the replies; it only leaves out saying them.
    if (exercise.type === 'dialogue') return;
    stopSpeaking();
    moveTo(skipCurrent(queue));
  }

  /** "I don't need this word" toggles: a second tap undoes it (PLAN §17). */
  function handleNotNeeded(ref: string, ko: string | null) {
    if (!item) return;
    // An "Already know" Undo still showing belongs to the previous item: close it.
    clearToast();
    const exerciseId = item.exercise.id;
    if (notNeeded.includes(ref)) {
      const stillMarked = notNeeded.filter((r) => r !== ref);
      setNotNeeded(stillMarked);
      const undo = notNeededRestore.current.get(ref);
      notNeededRestore.current.delete(ref);
      if (undo) {
        fireAndForget(async () => {
          const token = await undo.token;
          if (token) await undoFlag(token);
        });
        // The generator must not see the 'not_needed' note either: dropped while
        // unsent, otherwise cancelled by an "Undo not_needed:" note it matches.
        fireAndForget(async () => {
          const noteId = await undo.noteId;
          if (noteId === null) return;
          await cancelNote(noteId, {
            lessonId,
            exerciseId: undo.exerciseId,
            refs: [ref],
            kind: 'other',
            text: undoNotNeededText(ko),
          });
        });
        // Items that also use another word still marked stay out; they come back
        // when that word is un-marked too.
        for (const { ref: other, dropped } of heldBack(undo.items, stillMarked)) {
          const entry = notNeededRestore.current.get(other);
          if (entry) entry.items = [...entry.items, dropped];
        }
        setQueue((q) => unskipRef(q, undo.items, stillMarked));
      }
      playSfx('tap');
      showToast('Undone');
      return;
    }
    setNotNeeded([...notNeeded, ref]);
    notNeededRestore.current.set(ref, {
      items: droppedByRef(queue, ref),
      token: recordFlag([ref], 'not_needed').catch(() => null),
      noteId: recordNote({
        lessonId,
        exerciseId,
        refs: [ref],
        kind: 'not_needed',
        text: ko ? `I don't need this word: ${ko}` : "I don't need this word.",
      }).catch(() => null),
      exerciseId,
    });
    playSfx('pop');
    setQueue((q) => skipRef(q, ref));
  }

  /** Undoes a flag's progress change (the token arrives when recordFlag is done). */
  function undoToken(key: string) {
    const pending = flagTokens.current.get(key);
    flagTokens.current.delete(key);
    if (!pending) return;
    fireAndForget(async () => {
      const token = await pending;
      if (token) await undoFlag(token);
    });
  }

  function handleFlag(flag: Flag) {
    if (!item) return;
    // An "Already know" Undo still showing belongs to the previous item: once
    // this item is flagged, undoing that would leave this flag set unseen.
    clearToast();
    const { exercise } = item;
    const current = flags[exercise.id] ?? [];
    const tokenKey = `${exercise.id}|${flag}`;

    // A pressed flag: clear it and restore the item exactly as before.
    if (current.includes(flag)) {
      setFlags({ ...flags, [exercise.id]: current.filter((f) => f !== flag) });
      undoToken(tokenKey);
      if (flag === 'known') {
        const restore = knownRestore.current.get(item.sourceId) ?? [];
        knownRestore.current.delete(item.sourceId);
        setQueue((q) => unmarkKnown(q, item.sourceId, restore));
      }
      playSfx('tap');
      showToast('Undone');
      return;
    }

    setFlags({ ...flags, [exercise.id]: [...current, flag] });
    flagTokens.current.set(tokenKey, recordFlag(exercise.refs, flag).catch(() => null));
    playSfx('pop');
    if (flag !== 'known') return;
    const answered = result !== null;
    if (answered) {
      knownRestore.current.set(item.sourceId, pendingRetries(queue));
      setQueue(markKnown(queue, true));
      return;
    }
    // Not answered yet: skipped (no attempt is recorded), with Undo for a few seconds.
    stopSpeaking();
    const before = queue;
    const reviewAddedBefore = savedReviewAdded.current;
    const flagsBefore = flags;
    const next = markKnown(queue, false);
    moveTo(next);
    if (isDone(skipPaused(next)) && !hl?.saved.length) return;
    showToast('Skipped: you already know this.', {
      label: 'Undo',
      run: () => {
        undoToken(tokenKey);
        savedReviewAdded.current = reviewAddedBefore;
        setFlags(flagsBefore);
        setResult(null);
        setQueue(before);
      },
    });
  }

  function close() {
    if (!window.confirm('Leave this lesson? Your answers so far are saved.')) return;
    stopSpeaking();
    window.location.hash = href('home');
  }

  // Everything was skipped before the first exercise (e.g. a speaking-only
  // lesson while speaking is paused): show the summary straight away.
  const summary: Finished | null =
    finished ?? (isDone(queue) ? { stats: queueStats(queue), timeMs: 0, newWords: newWordsOf(queue) } : null);

  if (summary) {
    return (
      <div className="lesson-player">
        <LessonSummary
          title={lesson.title}
          stats={summary.stats}
          newWords={summary.newWords}
          savedWords={(hl?.saved ?? []).map((w) => ({
            ko: w.hangul,
            en: w.english ? shortMeaning(w.english) : null,
          }))}
          timeMs={summary.timeMs}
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
  // "Can't ... now" for what isn't paused yet (a dialogue keeps running while speaking is paused).
  const cantKinds = pauseKindsOf(exercise).filter((kind) => pauses[kind] === null);
  const tilesMark =
    (exercise.type === 'tile_build' && exercise.direction === 'en_to_ko') || exercise.type === 'match_pairs';

  // A dialogue grows line by line. While it runs, the player fills the screen and
  // the chat scrolls inside, so the flag buttons stay put under the finger.
  // With the Help panel open, or word marking on (its hint takes room too), there
  // may be no room left for the replies and Check inside one screen (they would
  // slide under "Can't speak now" and the flags), so the page then scrolls as usual.
  const chatLayout = exercise.type === 'dialogue' && !result && helpLevel === 0 && !hl?.marking;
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
        <p className="lesson-section-label">
          {item.label ?? (item.attempt > 0 ? 'Practise again' : item.sectionTitle)}
        </p>
        <div className="lesson-head-tools">
          <MarkWordsButton />
          {!result && (
            <HelpButton exercise={exercise} level={helpLevel} onLevel={(level) => setHelp({ key: item.key, level })} />
          )}
        </div>
      </div>

      <MarkingHint tiles={tilesMark} />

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

      {!result && <SkipButtons kinds={cantKinds} onSkip={handleCant} />}

      {/* Before answering the flags sit under the exercise; afterwards they move into
          the feedback bar so they are never hidden behind it on a phone. */}
      {!result && <FlagButtons set={flags[exercise.id] ?? []} onFlag={handleFlag} />}

      <div className="lesson-player-spacer" />

      <Toast toast={toast} onDone={clearToast} />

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
