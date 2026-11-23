// Smoke tests: the speaking exercises render on the server without a browser
// (no speech API), use Hangul with no romanization, and lock when answered.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  ListenRepeatChainExercise,
  SpeakRepeatExercise,
  SpeakRespondExercise,
} from '../../lib/lesson/types.ts';
import { SpeakRepeat } from './SpeakRepeat.tsx';
import { SpeakRespond } from './SpeakRespond.tsx';
import { ListenRepeatChain } from './ListenRepeatChain.tsx';
import { SpeakControls } from './SpeakControls.tsx';

const noop = () => {};

const repeat: SpeakRepeatExercise = {
  id: 'e10',
  type: 'speak_repeat',
  skill: 'speaking',
  refs: ['word:w0050'],
  est_seconds: 20,
  hands_free: true,
  ko: '저는 학생이에요.',
  en: 'I am a student.',
};

const respond: SpeakRespondExercise = {
  id: 'e11',
  type: 'speak_respond',
  skill: 'speaking',
  refs: ['word:w0050'],
  est_seconds: 30,
  hands_free: false,
  prompt_ko: '선생님이에요?',
  prompt_en: 'Are you a teacher? Say no, you are a student.',
  expected_ko: ['아니요, 학생이에요.', '아니요, 저는 학생이에요.'],
  model_answer_ko: '아니요, 저는 학생이에요.',
};

const chain: ListenRepeatChainExercise = {
  id: 'e12',
  type: 'listen_repeat_chain',
  skill: 'speaking',
  refs: ['word:w0050'],
  est_seconds: 45,
  hands_free: true,
  steps: [
    { ko: '학생', en: 'student' },
    { ko: '저는 학생이에요.', en: 'I am a student.' },
    { ko: '학생이에요?', en: 'Are you a student?' },
  ],
  pause_seconds: 3,
};

function disabledButtons(html: string): number {
  return (html.match(/<button[^>]*disabled/g) ?? []).length;
}

describe('SpeakControls', () => {
  it('shows the two self-grading buttons and the note', () => {
    const html = renderToStaticMarkup(<SpeakControls expected={['학생']} onResult={noop} disabled={false} />);
    expect(html).toContain('I said it');
    expect(html).toContain('I couldn&#x27;t');
    expect(html).toContain('Speech checking comes soon.');
    expect(disabledButtons(html)).toBe(0);
  });

  it('locks both buttons when disabled', () => {
    const html = renderToStaticMarkup(<SpeakControls expected={['학생']} onResult={noop} disabled />);
    expect(disabledButtons(html)).toBe(2);
  });
});

describe('SpeakRepeat', () => {
  it('shows the Korean big, the English, and play + slow buttons', () => {
    const html = renderToStaticMarkup(<SpeakRepeat exercise={repeat} onAnswer={noop} answered={false} result={null} />);
    expect(html).toContain('Listen, then say it');
    expect(html).toMatch(/class="ko-big"[^>]*>저는 학생이에요\.</);
    expect(html).toContain('I am a student.');
    expect(html).toContain('aria-label="Play again"');
    expect(html).toContain('aria-label="Play slowly"');
    expect(html).toContain('I said it');
  });

  it('is read-only once answered', () => {
    const html = renderToStaticMarkup(
      <SpeakRepeat exercise={repeat} onAnswer={noop} answered result={{ correct: true, answer: '', selfGraded: true }} />,
    );
    expect(disabledButtons(html)).toBe(2);
  });
});

describe('SpeakRespond', () => {
  it('shows the prompt and hides the example answer until asked', () => {
    const html = renderToStaticMarkup(<SpeakRespond exercise={respond} onAnswer={noop} answered={false} result={null} />);
    expect(html).toContain('선생님이에요?');
    expect(html).toContain('Are you a teacher?');
    expect(html).toContain('Show an example answer');
    expect(html).not.toContain(respond.model_answer_ko);
    expect(html).toContain('aria-expanded="false"');
  });
});

describe('ListenRepeatChain', () => {
  it('lists every step, shows 0/3 and a Start button before it runs', () => {
    const html = renderToStaticMarkup(<ListenRepeatChain exercise={chain} onAnswer={noop} answered={false} result={null} />);
    for (const s of chain.steps) expect(html).toContain(s.ko);
    expect(html).toContain('<span class="lrc-progress">0/3</span>');
    expect(html).toContain('>Start<');
    expect(html).not.toContain('Done');
  });

  it('shows Done and Play again once answered', () => {
    const html = renderToStaticMarkup(
      <ListenRepeatChain exercise={chain} onAnswer={noop} answered result={{ correct: true, answer: '', selfGraded: true }} />,
    );
    expect(html).toContain('Done');
    expect(html).toContain('<span class="lrc-progress">3/3</span>');
    expect(html).toContain('Play again');
  });
});
