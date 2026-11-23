// Smoke tests: the three exercises render on the server without a browser
// (no speech API) and show the right structure in both states.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChooseFormExercise, ListenChooseExercise, NewWordExercise } from '../../lib/lesson/types.ts';
import { NewWord } from './NewWord.tsx';
import { ListenChoose } from './ListenChoose.tsx';
import { ChooseForm } from './ChooseForm.tsx';
import { seededOrder } from './seededShuffle.ts';

const noop = () => {};

const newWord: NewWordExercise = {
  id: 'e03',
  type: 'new_word',
  skill: 'reading',
  refs: ['word:w0050'],
  est_seconds: 30,
  hands_free: false,
  word: { id: 'w0050', ko: '학생', en: 'student' },
  sentence: { ko: '저는 학생이에요.', en: 'I am a student.' },
  tip: '학생 ends in a consonant, so it takes 이에요.',
  formal_tip: 'Formal way: 저는 학생입니다.',
};

const listen: ListenChooseExercise = {
  id: 'e08',
  type: 'listen_choose',
  skill: 'listening',
  refs: ['word:w0050'],
  est_seconds: 20,
  hands_free: false,
  audio_ko: '학생이에요.',
  options: [
    { en: "I'm a student.", ko: '학생이에요.' },
    { en: "It's a school.", ko: '학교예요.' },
    { en: "It's my school year.", ko: '학년이에요.' },
  ],
  answer: 0,
};

const choose: ChooseFormExercise = {
  id: 'e05',
  type: 'choose_form',
  skill: 'grammar',
  refs: ['grammar:g003'],
  est_seconds: 20,
  hands_free: false,
  sentence_ko: '저는 학생___.',
  sentence_en: 'I am a student.',
  options: ['이에요', '예요', '에요'],
  answer: 0,
  explanation: '학생 ends in a consonant (ㅇ), so it takes 이에요.',
};

describe('NewWord', () => {
  it('highlights the word in the sentence and shows tip, not formal_tip', () => {
    const html = renderToStaticMarkup(<NewWord exercise={newWord} onAnswer={noop} answered={false} result={null} />);
    expect(html).toContain('<mark class="new-word-highlight">학생</mark>이에요.');
    expect(html).toContain('student');
    expect(html).toContain('학생 ends in a consonant');
    expect(html).not.toContain('Formal way');
    expect(html).toContain('Got it');
  });

  it('hides Got it once answered', () => {
    const html = renderToStaticMarkup(
      <NewWord exercise={newWord} onAnswer={noop} answered={true} result={{ correct: true, answer: '' }} />,
    );
    expect(html).not.toContain('Got it');
  });
});

describe('ListenChoose', () => {
  it('shows English options in the seeded order, with no Korean before answering', () => {
    const html = renderToStaticMarkup(<ListenChoose exercise={listen} onAnswer={noop} answered={false} result={null} />);
    const positions = seededOrder(3, 'e08').map((i) => html.indexOf(listen.options[i]!.en.replace("'", '&#x27;')));
    expect(positions.every((p) => p > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html).not.toContain('학교예요');
    expect(html).toContain('Slow');
    expect(html).toContain('Check');
  });

  it('marks the chosen wrong option red and the right one green after answering', () => {
    const html = renderToStaticMarkup(
      <ListenChoose exercise={listen} onAnswer={noop} answered={true} result={{ correct: false, answer: "It's a school." }} />,
    );
    expect(html.match(/class="choice correct"/g)).toHaveLength(1);
    expect(html.match(/class="choice wrong"/g)).toHaveLength(1);
    expect(html).toContain('학교예요');
    expect(html).not.toContain('Check');
  });
});

describe('ChooseForm', () => {
  it('renders an empty blank between the sentence parts', () => {
    const html = renderToStaticMarkup(<ChooseForm exercise={choose} onAnswer={noop} answered={false} result={null} />);
    expect(html).toMatch(/저는 학생<span class="choose-form-blank"[^>]*>\s<\/span>\./);
    expect(html).not.toContain('___');
    expect(html).not.toContain('ends in a consonant');
  });

  it('fills the blank with the chosen form and shows the explanation after answering', () => {
    const wrong = renderToStaticMarkup(
      <ChooseForm exercise={choose} onAnswer={noop} answered={true} result={{ correct: false, answer: '예요' }} />,
    );
    expect(wrong).toContain('<span class="choose-form-blank wrong">예요</span>');
    expect(wrong).toContain('ends in a consonant');

    const right = renderToStaticMarkup(
      <ChooseForm exercise={choose} onAnswer={noop} answered={true} result={{ correct: true, answer: '이에요' }} />,
    );
    expect(right).toContain('<span class="choose-form-blank correct">이에요</span>');
  });
});
