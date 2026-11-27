import { describe, expect, it } from 'vitest';
import { MAX_NUMBER_VARIANTS, nativeKorean, numberVariants, sinoKorean } from './numbers.ts';

const flat = (list: string[]) => list.map((s) => s.replace(/\s+/gu, ''));

describe('sinoKorean', () => {
  it('reads 0–10', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => sinoKorean(n))).toEqual([
      '영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구', '십',
    ]);
  });

  it('reads 11–99 without a 1 before 십', () => {
    expect(sinoKorean(11)).toBe('십일');
    expect(sinoKorean(15)).toBe('십오');
    expect(sinoKorean(16)).toBe('십육');
    expect(sinoKorean(20)).toBe('이십');
    expect(sinoKorean(30)).toBe('삼십');
    expect(sinoKorean(47)).toBe('사십칠');
    expect(sinoKorean(99)).toBe('구십구');
  });

  it('covers every number 0–99 with Hangul only', () => {
    for (let n = 0; n <= 99; n++) expect(sinoKorean(n)).toMatch(/^[\p{Script=Hangul}]+$/u);
  });

  it('reads hundreds, thousands and 만', () => {
    expect(sinoKorean(100)).toBe('백');
    expect(sinoKorean(101)).toBe('백일');
    expect(sinoKorean(250)).toBe('이백오십');
    expect(sinoKorean(1000)).toBe('천');
    expect(sinoKorean(1234)).toBe('천이백삼십사');
    expect(sinoKorean(3500)).toBe('삼천오백');
    expect(sinoKorean(10000)).toBe('만');
    expect(sinoKorean(15000)).toBe('만오천');
    expect(sinoKorean(20000)).toBe('이만');
    expect(sinoKorean(110000)).toBe('십일만');
    expect(sinoKorean(1000000)).toBe('백만');
    expect(sinoKorean(10001)).toBe('만일');
  });

  it('reads 억 and beyond, keeping 일억', () => {
    expect(sinoKorean(100000000)).toBe('일억');
    expect(sinoKorean(100010000)).toBe('일억만');
    expect(sinoKorean('1000000000000')).toBe('일조');
  });

  it('accepts digit strings, leading zeros included', () => {
    expect(sinoKorean('0015')).toBe('십오');
    expect(sinoKorean('000')).toBe('영');
  });

  it('reads more than 20 digits one by one', () => {
    expect(sinoKorean('1'.repeat(21))).toBe('일'.repeat(21));
  });

  it('rejects anything that is not a whole number', () => {
    expect(() => sinoKorean(-1)).toThrow(RangeError);
    expect(() => sinoKorean(1.5)).toThrow(RangeError);
    expect(() => sinoKorean('12a')).toThrow(RangeError);
  });
});

describe('nativeKorean', () => {
  it('gives the counter forms 1–10', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => nativeKorean(n))).toEqual([
      '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열',
    ]);
  });

  it('gives the standalone forms 1–10', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => nativeKorean(n, 'standalone'))).toEqual([
      '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열',
    ]);
  });

  it('gives 11–99', () => {
    expect(nativeKorean(11)).toBe('열한');
    expect(nativeKorean(12)).toBe('열두');
    expect(nativeKorean(14, 'standalone')).toBe('열넷');
    expect(nativeKorean(20)).toBe('스무');
    expect(nativeKorean(20, 'standalone')).toBe('스물');
    expect(nativeKorean(21)).toBe('스물한');
    expect(nativeKorean(21, 'standalone')).toBe('스물하나');
    expect(nativeKorean(30)).toBe('서른');
    expect(nativeKorean(40)).toBe('마흔');
    expect(nativeKorean(50)).toBe('쉰');
    expect(nativeKorean(60)).toBe('예순');
    expect(nativeKorean(70)).toBe('일흔');
    expect(nativeKorean(80)).toBe('여든');
    expect(nativeKorean(99)).toBe('아흔아홉');
  });

  it('covers every number 1–99 and nothing else', () => {
    for (let n = 1; n <= 99; n++) {
      expect(nativeKorean(n)).toMatch(/^[\p{Script=Hangul}]+$/u);
      expect(nativeKorean(n, 'standalone')).toMatch(/^[\p{Script=Hangul}]+$/u);
    }
    expect(nativeKorean(0)).toBeNull();
    expect(nativeKorean(100)).toBeNull();
    expect(nativeKorean(2.5)).toBeNull();
  });
});

describe('numberVariants', () => {
  it('leaves text without digits unchanged', () => {
    expect(numberVariants('커피 두 잔 주세요')).toEqual(['커피 두 잔 주세요']);
    expect(numberVariants('')).toEqual(['']);
  });

  it('puts the native reading first before a native counter', () => {
    expect(numberVariants('2잔')).toEqual(['두잔', '이잔']);
    expect(numberVariants('20살')).toEqual(['스무살', '이십살']);
    expect(numberVariants('11시')).toEqual(['열한시', '십일시']);
    expect(numberVariants('3시간')[0]).toBe('세시간');
    expect(numberVariants('2 잔')[0]).toBe('두 잔');
    expect(numberVariants('2번째')[0]).toBe('두번째');
  });

  it('puts the Sino reading first before a Sino counter', () => {
    expect(numberVariants('30분')).toEqual(['삼십분', '서른분']);
    expect(numberVariants('3층')[0]).toBe('삼층');
    expect(numberVariants('2개월')[0]).toBe('이개월');
  });

  it('removes thousands separators', () => {
    expect(numberVariants('1,000원')).toEqual(['천원']);
    expect(numberVariants('12,500원')).toEqual(['만이천오백원']);
  });

  it('reads months as Sino only, with 유월 and 시월', () => {
    expect(numberVariants('6월')).toEqual(['유월']);
    expect(numberVariants('10월')).toEqual(['시월']);
    expect(numberVariants('3월')).toEqual(['삼월']);
  });

  it('reads clock times', () => {
    expect(flat(numberVariants('3:30'))).toEqual(['세시삼십분', '세시반']);
    expect(flat(numberVariants('3:00'))).toEqual(['세시']);
    expect(flat(numberVariants('3:00예요'))).toEqual(['세시예요']);
    expect(flat(numberVariants('12:05'))).toEqual(['열두시오분']);
    expect(flat(numberVariants('0:15'))).toEqual(['영시십오분']);
  });

  it('gives the counting forms at the end of a phrase', () => {
    expect(numberVariants('1')).toEqual(['일', '하나', '한']);
    expect(numberVariants('4.')).toEqual(['사.', '넷.', '네.']);
  });

  it('reads zero and leading zeros', () => {
    expect(numberVariants('0')).toEqual(['영', '공']);
    expect(numberVariants('010')[0]).toBe('공일공');
  });

  it('reads phone-number groups digit by digit', () => {
    expect(numberVariants('010-1234-5678')[0]).toBe('공일공-일이삼사-오육칠팔');
  });

  it('reads decimals as Sino', () => {
    expect(numberVariants('1.5킬로')).toEqual(['일점오킬로']);
  });

  it('accepts fullwidth digits', () => {
    expect(numberVariants('２잔')[0]).toBe('두잔');
  });

  it('reads numbers above 99 as Sino only', () => {
    expect(numberVariants('100원')).toEqual(['백원']);
    expect(numberVariants('300개')).toEqual(['삼백개']);
  });

  it('combines several digit runs, most likely first', () => {
    const v = numberVariants('3시 30분');
    expect(v[0]).toBe('세시 삼십분');
    expect(v).toContain('삼시 삼십분');
    expect(v).toContain('세시 서른분');
  });

  it('caps the variants at 8, keeping the all-first readings first', () => {
    const v = numberVariants('1 2 3 4 5');
    expect(v).toHaveLength(MAX_NUMBER_VARIANTS);
    expect(v[0]).toBe('일 이 삼 사 오');
    expect(new Set(v).size).toBe(v.length);
  });

  it('never returns digits for a number it spells out', () => {
    for (const t of ['2잔', '3:30', '1,000원', '20살', '커피 2잔 하고 물 3병']) {
      for (const v of numberVariants(t)) expect(v).not.toMatch(/\d/);
    }
  });
});
