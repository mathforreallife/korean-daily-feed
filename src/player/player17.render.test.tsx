// Server renders (no browser here) of the PLAN §17 player pieces: word
// marking, skip buttons, the speaking/listening switches, toggleable flags,
// half-right typing and saved words in the summary.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { Exercise, Lesson, TileBuildExercise, TranslateTypeExercise } from '../lib/lesson/types.ts';
import { FeedbackBar } from './FeedbackBar.tsx';
import { FlagButtons } from './FlagButtons.tsx';
import { LangText } from './LangText.tsx';
import { LessonPlayer } from './LessonPlayer.tsx';
import { LessonSummary } from './LessonSummary.tsx';
import { PauseSwitches } from './PauseSwitches.tsx';
import { SkipButtons } from './SkipButtons.tsx';
import { Toast } from './Toast.tsx';
import { TileBuild } from './exercises/TileBuild.tsx';
import { ChoiceOption } from './exercises/ChoiceOption.tsx';
import { TranslateType } from './exercises/TranslateType.tsx';
import { HighlightContext, type HighlightApi } from './words/context.ts';
import { KoText } from './words/KoText.tsx';
import { MarkingHint, MarkWordsButton } from './words/MarkWordsButton.tsx';
import type { SavedWord } from './words/resolve.ts';

const noop = () => {};

function api(patch: Partial<HighlightApi> = {}, saved: string[] = []): HighlightApi {
  const list: SavedWord[] = saved.map((h) => ({ shown: h, hangul: h, english: null, wordId: null }));
  return {
    marking: false,
    setMarking: noop,
    bank: null,
    saved: list,
    isSaved: (t) => saved.some((h) => t.replace(/[.,?!]/gu, '').startsWith(h)),
    openWord: noop,
    setExercise: noop,
    ...patch,
  };
}

function withHl(value: HighlightApi, node: ReactNode): string {
  return renderToStaticMarkup(<HighlightContext.Provider value={value}>{node}</HighlightContext.Provider>);
}

describe('KoText', () => {
  it('is plain Korean text outside a lesson', () => {
    expect(renderToStaticMarkup(<KoText text="저는 학생이에요." className="ko-sentence" as="p" />)).toBe(
      '<p class="ko-sentence" lang="ko">저는 학생이에요.</p>',
    );
  });

  it('bare: no wrapper while nothing is marked', () => {
    expect(renderToStaticMarkup(<p lang="ko"><KoText text="저는 " bare /></p>)).toBe('<p lang="ko">저는 </p>');
  });

  it('emphasis marks the new word inside its eojeol', () => {
    const html = renderToStaticMarkup(<KoText text="저는 학생이에요." emphasis={{ start: 3, end: 5 }} />);
    expect(html).toBe('<span lang="ko">저는 <mark class="new-word-highlight">학생</mark>이에요.</span>');
  });

  it('in marking mode every Korean word is a button; punctuation and English are not', () => {
    const html = withHl(api({ marking: true }), <KoText text="네, Kevin 씨. 좋아요!" />);
    const words = [...html.matchAll(/<button type="button" class="ko-word"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(words).toEqual(['네', '씨', '좋아요']);
    expect(html).toContain('class="ko-marking"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html.replace(/<[^>]*>/g, '')).toBe('네, Kevin 씨. 좋아요!');
  });

  it('saved words stay highlighted when marking is off (and look saved when on)', () => {
    const off = withHl(api({}, ['학생']), <KoText text="저는 학생이에요." />);
    expect(off).toContain('<mark class="ko-word-saved pop">학생이에요</mark>');
    expect(off).not.toContain('<button');
    const on = withHl(api({ marking: true }, ['학생']), <KoText text="저는 학생이에요." />);
    expect(on).toContain('class="ko-word saved"');
  });

  it('LangText marks only Korean parts, and only when markable', () => {
    const parts = [
      { text: 'Answer: ', lang: 'en' as const },
      { text: '물 주세요.', lang: 'ko' as const },
    ];
    const plain = withHl(api({ marking: true }), <LangText parts={parts} />);
    expect(plain).not.toContain('<button');
    const markable = withHl(api({ marking: true }), <LangText parts={parts} markable />);
    expect(markable.match(/class="ko-word"/g)).toHaveLength(2);
    expect(markable).toContain('<span lang="en">Answer: </span>');
  });
});

describe('MarkWordsButton', () => {
  it('is a labelled toggle, hidden outside a lesson', () => {
    expect(renderToStaticMarkup(<MarkWordsButton />)).toBe('');
    const off = withHl(api(), <MarkWordsButton />);
    expect(off).toContain('aria-pressed="false"');
    expect(off).toContain('aria-label="Mark words I don&#x27;t know"');
    expect(off).toContain('<svg');
    expect(withHl(api({ marking: true }), <MarkWordsButton />)).toContain('aria-pressed="true"');
  });

  it('the hint shows only while marking, and explains tiles', () => {
    expect(withHl(api(), <MarkingHint tiles={false} />)).toBe('');
    expect(withHl(api({ marking: true }), <MarkingHint tiles />)).toContain('Tiles won’t move');
  });
});

const tiles: TileBuildExercise = {
  id: 'e09',
  type: 'tile_build',
  skill: 'reading',
  hands_free: false,
  refs: [],
  est_seconds: 30,
  direction: 'en_to_ko',
  prompt: 'I go to school.',
  answer_tiles: ['학교에', '가요'],
  distractor_tiles: ['가세요'],
  answer_text: '학교에 가요.',
};

describe('TileBuild in marking mode', () => {
  it('Korean tiles are marked as tappable words and Check waits', () => {
    const html = withHl(api({ marking: true }, ['가요']), <TileBuild exercise={tiles} onAnswer={noop} answered={false} result={null} />);
    expect(html.match(/class="tile marking/g)).toHaveLength(3);
    expect(html).toContain('class="tile marking saved"');
    expect(html).toMatch(/<button type="button" class="button primary" disabled="">Check<\/button>/);
  });

  it('normal tiles otherwise', () => {
    const html = withHl(api(), <TileBuild exercise={tiles} onAnswer={noop} answered={false} result={null} />);
    expect(html).not.toContain('marking');
  });
});

const typing: TranslateTypeExercise = {
  id: 'e12',
  type: 'translate_type',
  skill: 'writing',
  hands_free: false,
  refs: ['word:w0013'],
  est_seconds: 40,
  prompt_en: 'Coffee, please.',
  answer_ko: '커피 주세요.',
  hint: 'Use 주세요.',
};

describe('TranslateType', () => {
  it('has no "Show hint" of its own (the hint is Help’s first step)', () => {
    const html = renderToStaticMarkup(<TranslateType exercise={typing} onAnswer={noop} answered={false} result={null} />);
    expect(html).not.toContain('Show hint');
    expect(html).not.toContain('Use 주세요');
    expect(html).toContain('>Check</button>');
  });
});

describe('FlagButtons', () => {
  it('a pressed flag stays tappable (to clear it)', () => {
    const html = renderToStaticMarkup(<FlagButtons set={['challenging']} onFlag={noop} />);
    expect(html).not.toContain('aria-disabled');
    expect(html).toContain('class="flag-button flag-challenging pressed pop" aria-pressed="true"');
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(3);
  });
});

describe('SkipButtons and PauseSwitches', () => {
  it('shows one "Can’t … now" per kind', () => {
    const html = renderToStaticMarkup(<SkipButtons kinds={['speaking', 'listening']} onSkip={noop} />);
    expect(html).toContain('>Can’t speak now</button>');
    expect(html).toContain('>Can’t listen now</button>');
    expect(renderToStaticMarkup(<SkipButtons kinds={[]} onSkip={noop} />)).toBe('');
  });

  it('two switches, on when nothing is paused', () => {
    const html = renderToStaticMarkup(<PauseSwitches />);
    expect(html.match(/role="switch" aria-checked="true"/g)).toHaveLength(2);
    expect(html).toContain('Speaking on');
    expect(html).toContain('Listening on');
  });
});

describe('Toast', () => {
  it('pops a message with an optional action', () => {
    const html = renderToStaticMarkup(
      <Toast toast={{ id: 1, text: 'Skipped: you already know this.', action: { label: 'Undo', run: noop } }} onDone={noop} />,
    );
    expect(html).toContain('class="player-toast pop"');
    expect(html).toContain('>Undo</button>');
    expect(renderToStaticMarkup(<Toast toast={null} onDone={noop} />)).toContain('role="status"');
  });
});

describe('FeedbackBar', () => {
  it('half right after a fix has its own title', () => {
    const html = renderToStaticMarkup(
      <FeedbackBar exercise={typing as Exercise} result={{ correct: true, partial: true, answer: '커피 주세요' }} onContinue={noop} />,
    );
    expect(html).toContain('Right, after a small fix');
    expect(html).toContain('anim-correct');
  });

  it('the correct answer can be marked word by word', () => {
    const html = withHl(
      api({ marking: true }),
      <FeedbackBar exercise={typing as Exercise} result={{ correct: false, answer: '물' }} onContinue={noop} />,
    );
    expect(html).toContain('anim-wrong');
    expect(html.match(/class="ko-word"/g)).toHaveLength(2);
  });
});

describe('LessonSummary', () => {
  it('lists the words saved in the lesson', () => {
    const html = renderToStaticMarkup(
      <LessonSummary
        title="Test"
        stats={{ firstTries: 1, firstTryCorrect: 1, accuracy: 100, retried: 0, skipped: 0 }}
        newWords={[]}
        savedWords={[
          { ko: '학생', en: 'student' },
          { ko: '지수', en: null },
        ]}
        timeMs={60_000}
        onDone={noop}
      />,
    );
    expect(html).toContain('Words you saved');
    expect(html).toContain('>학생</span><span class="muted">student</span>');
    expect(html).toContain('Not in the word bank yet');
  });

  it('no section when nothing was saved', () => {
    const html = renderToStaticMarkup(
      <LessonSummary
        title="Test"
        stats={{ firstTries: 0, firstTryCorrect: 0, accuracy: null, retried: 0, skipped: 0 }}
        newWords={[]}
        timeMs={0}
        onDone={noop}
      />,
    );
    expect(html).not.toContain('Words you saved');
  });
});

function lessonOf(exercises: Exercise[]): Lesson {
  return {
    schema_version: 1,
    id: '2026-11-24-sample',
    for_date: '2026-11-24',
    kind: 'sample',
    unit_id: 'u01',
    title: 'Test',
    summary: 'Test.',
    new_word_ids: [],
    review_refs: [],
    grammar_ids: [],
    sections: [{ id: 's1', kind: 'speaking', title: 'Speaking', minutes: 2, exercises }],
  };
}

describe('LessonPlayer', () => {
  it('has the marker next to Help, and "Can’t speak now" under a speaking exercise', () => {
    const html = renderToStaticMarkup(
      <LessonPlayer
        lessonId={null}
        lesson={lessonOf([
          {
            id: 'e01',
            type: 'speak_repeat',
            skill: 'speaking',
            hands_free: true,
            refs: [],
            est_seconds: 20,
            ko: '안녕하세요.',
            en: 'Hello.',
          },
        ])}
      />,
    );
    expect(html).toMatch(/class="lesson-head-tools"><button[^>]*class="mark-words-button"/);
    expect(html).toContain('>Help</button>');
    expect(html).toContain('>Can’t speak now</button>');
    expect(html).not.toContain('Can’t listen now');
  });

  it('a listening exercise offers "Can’t listen now"', () => {
    const html = renderToStaticMarkup(
      <LessonPlayer
        lessonId={null}
        lesson={lessonOf([
          {
            id: 'e01',
            type: 'listen_choose',
            skill: 'listening',
            hands_free: false,
            refs: [],
            est_seconds: 20,
            audio_ko: '네.',
            options: [
              { ko: '네.', en: 'Yes.' },
              { ko: '아니요.', en: 'No.' },
            ],
            answer: 0,
          },
        ])}
      />,
    );
    expect(html).toContain('>Can’t listen now</button>');
    // The listening answer is never shown before answering.
    expect(html).not.toContain('You heard');
  });
});

describe('ChoiceOption (regression: options and replies could not be marked)', () => {
  const option = (
    <ChoiceOption checked={false} className="choice" lang="ko" onSelect={noop}>
      <KoText text="저도 반가워요." bare />
    </ChoiceOption>
  );

  it('is a radio button that picks when marking is off', () => {
    const html = withHl(api(), option);
    expect(html).toBe('<button type="button" role="radio" aria-checked="false" class="choice" lang="ko">저도 반가워요.</button>');
  });

  it('while marking: a plain radio (a tap never picks) whose Korean words are buttons', () => {
    const html = withHl(api({ marking: true }), option);
    expect(html.startsWith('<div role="radio" aria-checked="false" class="choice marking" lang="ko">')).toBe(true);
    expect(html).not.toContain('aria-disabled');
    const words = [...html.matchAll(/<button type="button" class="ko-word"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(words).toEqual(['저도', '반가워요']);
  });
});
