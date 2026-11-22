import { describe, expect, it } from 'vitest';
import * as grading from './index.ts';

describe('grading index', () => {
  it('re-exports the public API', () => {
    expect(typeof grading.normalizeAnswer).toBe('function');
    expect(typeof grading.stripSpaces).toBe('function');
    expect(typeof grading.gradeTyped).toBe('function');
    expect(typeof grading.gradeSpeech).toBe('function');
    expect(typeof grading.jamoSimilarity).toBe('function');
    expect(typeof grading.levenshtein).toBe('function');
    expect(typeof grading.toJamoSequence).toBe('function');
    expect(grading.SPEECH_PASS).toBe(0.8);
  });
});
