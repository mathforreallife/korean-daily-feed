// Numbers in recognised speech (step 6 spec §2, step 2).
//
// Speech recognisers write digits: "커피 2잔", "3시", "3:30". Lessons are written
// in Hangul only, so before grading, every digit run in what was heard is spelt
// out the ways a Korean speaker could have said it:
// - Sino-Korean (일 이 삼 … 십 백 천 만): 15 → 십오, 1000 → 천, 10000 → 만;
// - for 1–99 also native Korean, in the form used before a counter (한 두 세 네
//   … 스무 … 아흔아홉: 2잔 → 두잔, 20살 → 스무살) and, at the end of a phrase, the
//   standalone form (하나 둘 셋 넷 … 스물);
// - clock times: 3:30 → 세시 삼십분 or 세시 반, 3:00 → 세시.
// The counter after a number decides which reading comes first (시, 살, 개, 잔,
// 명 … take native numbers; 분, 원, 월, 일, 년, 층 … take Sino numbers). Every
// variant is tried by the grader, so the order only matters when the variant
// cap is reached or two variants tie.
//
// Self-contained on purpose (no app imports) so the lesson validator script can
// use it too.

/** At most this many variants are returned for one heard text. */
export const MAX_NUMBER_VARIANTS = 8;

const SINO_DIGITS = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const DIGIT_NAMES = ['영', ...SINO_DIGITS.slice(1)];
const SMALL_UNITS = ['', '십', '백', '천'];
const BIG_UNITS = ['', '만', '억', '조', '경'];

const NATIVE_UNITS_COUNTER = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉'];
const NATIVE_UNITS = ['', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉'];
const NATIVE_TENS = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];

/** Reads a digit string one digit at a time: '010' → '공일공' (or '영일영'). */
function digitByDigit(digits: string, zero: '공' | '영'): string {
  return Array.from(digits, (d) => (d === '0' ? zero : DIGIT_NAMES[Number(d)]!)).join('');
}

/**
 * The Sino-Korean reading of a whole number (a non-negative integer, or a
 * string of digits): 0 → 영, 15 → 십오, 100 → 백, 1000 → 천, 10000 → 만,
 * 110000 → 십일만, 100000000 → 일억. A 1 before 십, 백, 천 and a lone 만 is
 * not said. More than 20 digits are read one by one.
 */
export function sinoKorean(n: number | string): string {
  const raw = typeof n === 'number' ? (Number.isSafeInteger(n) && n >= 0 ? String(n) : '') : n;
  if (!/^\d+$/.test(raw)) throw new RangeError(`Not a whole number: ${String(n)}`);
  const digits = raw.replace(/^0+/, '');
  if (digits === '') return '영';
  if (digits.length > 20) return digitByDigit(digits, '영');

  const groups: string[] = [];
  for (let end = digits.length, k = 0; end > 0; end -= 4, k++) {
    const group = digits.slice(Math.max(0, end - 4), end);
    let words = '';
    for (let i = 0; i < group.length; i++) {
      const d = Number(group[i]);
      const place = group.length - 1 - i; // 0 units, 1 십, 2 백, 3 천
      if (d === 0) continue;
      words += (d === 1 && place > 0 ? '' : SINO_DIGITS[d]!) + SMALL_UNITS[place]!;
    }
    if (words === '') continue;
    if (k === 1 && words === '일') words = ''; // 10000 is 만, not 일만
    groups.unshift(words + BIG_UNITS[k]!);
  }
  return groups.join('');
}

/**
 * The native Korean reading of 1–99, or null outside that range.
 * 'counter' (the default) is the form said before a counter: 한 두 세 네, 스무,
 * 스물한, 열두. 'standalone' is the counting form: 하나 둘 셋 넷, 스물, 스물하나.
 */
export function nativeKorean(n: number, form: 'counter' | 'standalone' = 'counter'): string | null {
  if (!Number.isInteger(n) || n < 1 || n > 99) return null;
  if (form === 'counter' && n === 20) return '스무';
  const units = form === 'counter' ? NATIVE_UNITS_COUNTER : NATIVE_UNITS;
  return NATIVE_TENS[Math.floor(n / 10)]! + units[n % 10]!;
}

// Counters checked longest first, so 개월 (Sino) wins over 개 (native) and
// 번째 (native) over 번.
const SINO_COUNTERS = [
  '개월', '인분', '학년', '퍼센트', '페이지', '호선', '번지', '킬로', '미터', '센티',
  '분', '초', '원', '월', '일', '년', '층', '호', '주', '쪽', '도', '점', '동', '등', '세',
];
const NATIVE_COUNTERS = [
  '번째', '시간', '사람', '그릇', '마리', '켤레', '송이', '봉지', '접시', '군데', '가지',
  '시', '살', '개', '잔', '명', '병', '권', '장', '번', '달', '대', '곳', '줄', '컵', '판', '통', '벌', '캔',
];
const COUNTERS = [
  ...SINO_COUNTERS.map((c) => ({ c, native: false })),
  ...NATIVE_COUNTERS.map((c) => ({ c, native: true })),
].sort((a, b) => b.c.length - a.c.length);

type Following = 'native' | 'sino' | 'other' | 'none';

/** What comes right after a number (spaces skipped): a known counter, other Hangul, or nothing. */
function followingKind(rest: string): Following {
  const after = rest.replace(/^\s+/u, '');
  if (!/^\p{Script=Hangul}/u.test(after)) return 'none';
  const hit = COUNTERS.find(({ c }) => after.startsWith(c));
  if (!hit) return 'other';
  return hit.native ? 'native' : 'sino';
}

function uniq(list: string[]): string[] {
  return [...new Set(list)];
}

/**
 * The ways one plain digit run (no clock time) can be read, most likely first.
 * `grouped` is true inside a hyphenated digit group (010-1234-5678); groups of
 * 3 or more digits there are read digit by digit.
 */
function readingsOfRun(digits: string, rest: string, grouped = false): string[] {
  const follow = followingKind(rest);
  if ((grouped && digits.length >= 3) || (digits.length > 1 && digits.startsWith('0'))) {
    // Phone numbers and codes: 010 → 공일공.
    return uniq([digitByDigit(digits, '공'), digitByDigit(digits, '영'), sinoKorean(digits)]);
  }
  const sino = sinoKorean(digits);
  const n = digits.length <= 2 ? Number(digits) : NaN;
  if (/^\s*월/u.test(rest)) {
    // Months are always Sino, and 6월 and 10월 drop a final: 유월, 시월.
    return [n === 6 ? '유' : n === 10 ? '시' : sino];
  }
  if (digits === '0') return ['영', '공'];
  const counter = nativeKorean(n);
  const standalone = nativeKorean(n, 'standalone');
  if (counter === null || standalone === null) return [sino];
  switch (follow) {
    case 'native':
      return uniq([counter, sino]);
    case 'sino':
      return uniq([sino, counter]);
    case 'other':
      return uniq([sino, counter, standalone]);
    case 'none':
      return uniq([sino, standalone, counter]);
  }
}

/** The ways a clock time H:MM can be read: 3:30 → 세시 삼십분 / 세시 반. */
function readingsOfTime(h: string, mm: string): string[] {
  const hour = Number(h);
  const hourWord = (nativeKorean(hour) ?? sinoKorean(hour)) + '시';
  const minutes = Number(mm);
  if (minutes === 0) return [hourWord];
  const out = [`${hourWord} ${sinoKorean(minutes)}분`];
  if (minutes === 30) out.push(`${hourWord} 반`);
  return out;
}

/** Fullwidth digits (０–９) as ASCII digits. */
function asciiDigits(s: string): string {
  return s.replace(/[０-９]/gu, (d) => String.fromCharCode(d.charCodeAt(0) - 0xff10 + 48));
}

// A clock time, a decimal, or a plain digit run.
const NUMBER_TOKEN = /(\d{1,2}):([0-5]\d)(?!\d)|(\d+)\.(\d+)|\d+/gu;

/**
 * Heard text with every number spelt out in Hangul, in each likely reading,
 * at most MAX_NUMBER_VARIANTS of them. Readings are combined per digit run,
 * the most likely combinations first. Text without digits comes back as the
 * only entry: numberVariants('네') → ['네'].
 *
 *   numberVariants('2잔')  → ['두잔', '이잔']
 *   numberVariants('3:30') → ['세시 삼십분', '세시 반']
 *   numberVariants('1,000원') → ['천원']
 */
export function numberVariants(text: string): string[] {
  const src = asciiDigits(text).replace(/(?<=\d),(?=\d{3}(?!\d))/gu, '');
  if (!/\d/.test(src)) return [text];

  // Split into literal text and the readings of each number.
  const pieces: (string | string[])[] = [];
  let last = 0;
  for (const m of src.matchAll(NUMBER_TOKEN)) {
    const at = m.index;
    pieces.push(src.slice(last, at));
    last = at + m[0].length;
    const rest = src.slice(last);
    if (m[1] !== undefined && m[2] !== undefined) {
      pieces.push(readingsOfTime(m[1], m[2]));
    } else if (m[3] !== undefined && m[4] !== undefined) {
      // Decimals are always Sino: 1.5 → 일점오.
      pieces.push([`${sinoKorean(m[3])}점${digitByDigit(m[4], '영')}`]);
    } else {
      const grouped = /\d-$/u.test(src.slice(0, at)) || /^-\d/u.test(rest);
      pieces.push(readingsOfRun(m[0], rest, grouped));
    }
  }
  pieces.push(src.slice(last));

  // Combine, keeping the combinations whose readings are most likely (the
  // lowest sum of reading positions). Pruning to the cap after every number
  // keeps the true best ones: a best combination's prefix is always among the
  // best prefixes.
  type Combo = { text: string; cost: number };
  let combos: Combo[] = [{ text: '', cost: 0 }];
  for (const piece of pieces) {
    if (typeof piece === 'string') {
      combos = combos.map((c) => ({ text: c.text + piece, cost: c.cost }));
      continue;
    }
    const next: Combo[] = [];
    for (const c of combos) piece.forEach((r, i) => next.push({ text: c.text + r, cost: c.cost + i }));
    combos = next
      .map((c, order) => ({ c, order }))
      .sort((a, b) => a.c.cost - b.c.cost || a.order - b.order)
      .slice(0, MAX_NUMBER_VARIANTS)
      .map(({ c }) => c);
  }
  return uniq(combos.map((c) => c.text)).slice(0, MAX_NUMBER_VARIANTS);
}
