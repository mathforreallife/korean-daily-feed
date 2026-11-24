// Test helper: a small valid dialogue that fits the basic-lesson fixture, so
// the dialogue rules can be tested without changing the fixture's numbers.
import type { DialogueExercise, Lesson } from '../types.ts';

export function sampleDialogue(id = 'e16'): DialogueExercise {
  return {
    id,
    type: 'dialogue',
    skill: 'speaking',
    refs: ['word:w0050', 'grammar:g003'],
    est_seconds: 40,
    hands_free: false,
    scenario: 'You meet a classmate on the first day.',
    lines: [
      { speaker: 'them', ko: '학생이에요?', en: 'Are you a student?' },
      {
        speaker: 'you',
        ko: '네, 저는 학생이에요.',
        en: "Yes, I'm a student.",
        options: ['네, 저는 학생이에요.', '네, 저는 학생예요.', '네, 제는 학생이에요.'],
        answer: 0,
        refs: ['word:w0050', 'grammar:g003'],
      },
      { speaker: 'them', ko: '저도 학생이에요.', en: "I'm a student too." },
    ],
  };
}

/** Adds sampleDialogue() to the practice section (s3) and returns it. */
export function addDialogue(l: Lesson, id = 'e16'): DialogueExercise {
  const d = sampleDialogue(id);
  const s3 = l.sections.find((s) => s.id === 's3');
  if (!s3) throw new Error('no section s3');
  s3.exercises.push(d);
  return d;
}
