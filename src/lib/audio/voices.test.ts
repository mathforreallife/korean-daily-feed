import { describe, expect, it } from 'vitest';
import { chooseVoice, describeVoice, rankKoreanVoices, voiceQuality, type VoiceLike } from './voices.ts';
import { effectiveRate } from './speak.ts';

const apple: VoiceLike[] = [
  { name: 'Samantha', lang: 'en-US', voiceURI: 'com.apple.voice.compact.en-US.Samantha', localService: true },
  { name: 'Yuna', lang: 'ko-KR', voiceURI: 'com.apple.voice.compact.ko-KR.Yuna', localService: true },
  { name: 'Yuna (Enhanced)', lang: 'ko-KR', voiceURI: 'com.apple.voice.enhanced.ko-KR.Yuna', localService: true },
  { name: 'Yuna (Premium)', lang: 'ko-KR', voiceURI: 'com.apple.voice.premium.ko-KR.Yuna', localService: true },
  { name: 'Eddy (Korean (South Korea))', lang: 'ko-KR', voiceURI: 'com.apple.eloquence.ko-KR.Eddy', localService: true },
];

const microsoft: VoiceLike[] = [
  { name: 'Microsoft Heami - Korean (Korean)', lang: 'ko-KR', localService: true },
  { name: 'Microsoft SunHi Online (Natural) - Korean (Korea)', lang: 'ko-KR', localService: false },
  { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', localService: false },
];

const google: VoiceLike[] = [
  { name: 'Google US English', lang: 'en-US', localService: false },
  { name: 'Google 한국의', lang: 'ko-KR', localService: false },
];

const names = (vs: VoiceLike[]) => vs.map((v) => v.name);

describe('rankKoreanVoices', () => {
  it('ranks Apple voices Premium > Enhanced > standard, novelty last, no other languages', () => {
    expect(names(rankKoreanVoices(apple))).toEqual([
      'Yuna (Premium)',
      'Yuna (Enhanced)',
      'Yuna',
      'Eddy (Korean (South Korea))',
    ]);
  });

  it('prefers Microsoft natural online voices over the old local one', () => {
    expect(names(rankKoreanVoices(microsoft))).toEqual([
      'Microsoft SunHi Online (Natural) - Korean (Korea)',
      'Microsoft Heami - Korean (Korean)',
    ]);
  });

  it('prefers Google over a plain local voice, and Natural over Google', () => {
    const all = [...microsoft, ...google];
    expect(names(rankKoreanVoices(all))).toEqual([
      'Microsoft SunHi Online (Natural) - Korean (Korea)',
      'Google 한국의',
      'Microsoft Heami - Korean (Korean)',
    ]);
  });

  it('accepts ko_KR and plain ko, and drops duplicates', () => {
    const vs: VoiceLike[] = [
      { name: 'A', lang: 'ko_KR' },
      { name: 'B', lang: 'ko' },
      { name: 'B', lang: 'ko' },
      { name: 'C', lang: 'kok-IN' },
    ];
    expect(names(rankKoreanVoices(vs)).sort()).toEqual(['A', 'B']);
  });
});

describe('chooseVoice', () => {
  it('picks the best voice when nothing is chosen', () => {
    expect(chooseVoice(apple)?.name).toBe('Yuna (Premium)');
    expect(chooseVoice(google)?.name).toBe('Google 한국의');
  });

  it('honours the chosen voice when available', () => {
    expect(chooseVoice(apple, ['Yuna'])?.name).toBe('Yuna');
  });

  it('falls back through the preference list, then to the best voice', () => {
    expect(chooseVoice(apple, ['Microsoft SunHi Online (Natural) - Korean (Korea)', 'Yuna (Enhanced)'])?.name).toBe(
      'Yuna (Enhanced)',
    );
    expect(chooseVoice(microsoft, ['Yuna (Premium)'])?.name).toBe('Microsoft SunHi Online (Natural) - Korean (Korea)');
  });

  it('never picks a non-Korean voice', () => {
    expect(chooseVoice(apple, ['Samantha'])?.name).toBe('Yuna (Premium)');
    expect(chooseVoice([{ name: 'Samantha', lang: 'en-US' }])).toBeNull();
  });
});

describe('voiceQuality', () => {
  it('labels voices', () => {
    expect(apple.filter((v) => v.lang === 'ko-KR').map(voiceQuality)).toEqual([
      'standard',
      'enhanced',
      'premium',
      'standard',
    ]);
    expect(microsoft.slice(0, 2).map(voiceQuality)).toEqual(['standard', 'premium']);
    expect(voiceQuality(google[1]!)).toBe('enhanced');
  });

  it('describes a voice for the picker', () => {
    expect(describeVoice(microsoft[1]!)).toEqual({
      name: 'Microsoft SunHi Online (Natural) - Korean (Korea)',
      lang: 'ko-KR',
      quality: 'premium',
      local: false,
    });
  });
});

describe('effectiveRate', () => {
  it('uses the settings rate when the caller gives none', () => {
    expect(effectiveRate(undefined, 0.9)).toBe(0.9);
    expect(effectiveRate(undefined, 1.1)).toBe(1.1);
  });

  it('scales an explicit rate so slow stays relatively slow', () => {
    expect(effectiveRate(0.6, 0.9)).toBe(0.6);
    expect(effectiveRate(0.6, 0.75)).toBe(0.5);
    expect(effectiveRate(0.9, 1.2)).toBe(1.2);
  });
});
