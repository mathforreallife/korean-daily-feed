// Word lookup: finds the word-bank entry behind one word (eojeol) of a Korean
// sentence. Used by "What does this mean?" / word marking in the player and by
// the vocab-control rule of the lesson validator. Pure: no React, no I/O.
//
// Lookup order for one word:
//   1. exact match (multi-word entries such as 안녕히 가세요 are matched by
//      breakdownSentence / the vocab checker, a word at a time)
//   2. a verb/adjective stem (dictionary form minus 다, plus its contracted and
//      irregular forms: 하→해, 마시→마셔, 보→봐, 가→갔, 덥→더워, 듣→들, 살→사,
//      모르→몰라, 그렇→그래) followed by a known ending (요, 어요, 세요, 고, 서…)
//   3. particles and copula endings stripped from the end (은/는/이/가/을/를/에/
//      에서/도/요/이에요/예요/…), up to three in a row, checking for an exact
//      match each time
//   4. an everyday contraction of a pronoun and a particle (이게 = 이거 + 이,
//      전 = 저 + 는) or a short native number before a counter (스무 = 스물)
//   5. (lenient lookup only) the longest word-bank prefix of two syllables or more
//
// Relative imports carry an explicit .ts so Node (type stripping) can run the
// validator CLI, which imports this module.
import { composeSyllable, decomposeSyllable } from '../hangul/jamo.ts';

export interface WordEntry {
  id: string;
  hangul: string;
  english: string;
  pos?: string;
  /** The 요 form when it is irregular (뜨겁다 → 뜨거워요); adds its stem as a form. */
  polite_form?: string;
}

/** Particles and copula endings that follow a noun, longest first. */
export const PARTICLES: readonly string[] = [
  '이었어요',
  '이었습니다',
  '이에요',
  '이세요',
  '입니다',
  '입니까',
  '에서는',
  '에서도',
  '에게서',
  '한테서',
  '이지만',
  '이라서',
  '이니까',
  '였어요',
  '였습니다',
  '에게',
  '한테',
  '까지',
  '부터',
  '이랑',
  '으로',
  '에서',
  '처럼',
  '보다',
  '예요',
  '이요',
  '하고',
  '이야',
  '이고',
  '이나',
  '께서',
  '마다',
  '밖에',
  '세요',
  '은요',
  '는요',
  '랑',
  '로',
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '에',
  '도',
  '의',
  '와',
  '과',
  '만',
  '요',
  '야',
  '께',
  '쯤',
  '씩',
  '들',
  '나',
].sort((a, b) => b.length - a.length);

const BASE_ENDINGS = [
  '',
  '요',
  '아요',
  '어요',
  '여요',
  '에요',
  '예요',
  '아',
  '어',
  '야',
  '아야',
  '어야',
  '세요',
  '으세요',
  '셔요',
  '셨어요',
  '으셨어요',
  '십니다',
  '으십니다',
  '십니까',
  '으십니까',
  '십시오',
  '으십시오',
  '시고',
  '으시고',
  '시면',
  '으시면',
  '시는',
  '으시는',
  '신',
  '으신',
  '서',
  '서요',
  '아서',
  '어서',
  '어서요',
  '아서요',
  '아도',
  '어도',
  '고',
  '고요',
  '지',
  '지요',
  '죠',
  '지만',
  '는',
  '는데',
  '는데요',
  '은데',
  '은데요',
  '데',
  '데요',
  '면',
  '으면',
  '면서',
  '으면서',
  '네요',
  '네',
  '군요',
  '는군요',
  '나요',
  '는지',
  '거든요',
  '잖아요',
  '니다',
  '습니다',
  '습니까',
  '니까',
  '니까요',
  '으니까',
  '으니까요',
  '게요',
  '을게요',
  '까요',
  '을까요',
  '까',
  '을까',
  '래요',
  '을래요',
  '래',
  '을래',
  '러',
  '으러',
  '려고',
  '으려고',
  '은',
  '을',
  '기',
  '게',
  '자',
  '읍시다',
  '시다',
  '겠어요',
  '겠습니다',
  '다',
];

/** What can follow a past 았/었/였 (먹+었어요, 좋+았고). */
const PAST_TAILS = ['어요', '어', '습니다', '습니까', '고', '지만', '네요', '는데', '는데요', '죠', '지요', '어서', '으면', '을까요', '다'];

/** Endings that may follow a verb/adjective stem (or one of its contracted forms). */
export const VERB_ENDINGS: ReadonlySet<string> = new Set([
  ...BASE_ENDINGS,
  ...['았', '었', '였'].flatMap((p) => PAST_TAILS.map((t) => p + t)),
]);

const PUNCT = /^[\s.,?!~…·'"“”‘’()[\]:;/-]+|[\s.,?!~…·'"“”‘’()[\]:;/-]+$/gu;
const HANGUL = /[가-힣]/u;
const ALL_SYLLABLES = /^[가-힣]+$/u;

/** Trims punctuation and spaces from both ends, NFC. */
export function cleanWord(token: string): string {
  return token.normalize('NFC').replace(PUNCT, '');
}

/** Replaces the last syllable of s with one built from new parts. */
function withLast(s: string, cho: string, jung: string, jong = ''): string | null {
  try {
    return s.slice(0, -1) + composeSyllable(cho, jung, jong);
  } catch {
    return null;
  }
}

/** Contracted vowel per stem-final vowel (가+아요 → 가요, 마시+어요 → 마셔요, 보+아요 → 봐요). */
const CONTRACT: Readonly<Record<string, readonly string[]>> = {
  ㅣ: ['ㅕ'],
  ㅗ: ['ㅘ'],
  ㅜ: ['ㅝ'],
  ㅡ: ['ㅓ', 'ㅏ'],
  ㅚ: ['ㅙ'],
};

/**
 * The forms a stem takes before an ending: the stem itself, its contracted
 * forms, and those forms with ㅆ (past), ㅂ (습니다 form), ㄹ (을까요 form) and
 * ㄴ (modifier: 큰, 간) as the final consonant.
 */
export function stemForms(stem: string): string[] {
  const last = decomposeSyllable(stem.slice(-1));
  if (!last) return [stem];
  const forms = new Set<string>([stem]);
  if (last.jong === '') {
    const open: string[] = [stem];
    if (last.cho === 'ㅎ' && last.jung === 'ㅏ') {
      const hae = withLast(stem, 'ㅎ', 'ㅐ');
      if (hae) open.push(hae);
    }
    for (const v of CONTRACT[last.jung] ?? []) {
      const c = withLast(stem, last.cho, v);
      if (c) open.push(c);
    }
    for (const f of open) {
      forms.add(f);
      const p = decomposeSyllable(f.slice(-1));
      if (!p) continue;
      const past = withLast(f, p.cho, p.jung, 'ㅆ');
      if (past) forms.add(past);
    }
    for (const jong of ['ㅂ', 'ㄹ', 'ㄴ']) {
      const f = withLast(stem, last.cho, last.jung, jong);
      if (f) forms.add(f);
    }
  }
  return [...forms];
}

/**
 * Irregular forms of a stem: ㄹ drop (살 → 사, 삽, 산), ㅂ irregular (덥 →
 * 더우, 더워, 더웠; 돕 → 도와), ㄷ irregular (듣 → 들), ㅎ irregular (그렇 →
 * 그래, 그랬, 그런) and 르 irregular (모르 → 몰라, 몰랐). Regular stems with
 * the same final get these too; that only lets a few non-words through.
 */
export function irregularForms(stem: string): string[] {
  return irregularFormsTagged(stem).map((f) => f.form);
}

/** irregularForms with, per form, whether it needs an ending (사 of 살다, 들 of 듣다) or can end a word (산, 더워, 몰라). */
function irregularFormsTagged(stem: string): { form: string; bound: boolean }[] {
  const last = decomposeSyllable(stem.slice(-1));
  if (!last) return [];
  const out: { form: string; bound: boolean }[] = [];
  const add = (form: string | null, bound: boolean) => {
    if (form && form !== stem) out.push({ form, bound });
  };
  const open = withLast(stem, last.cho, last.jung);
  switch (last.jong) {
    case 'ㄹ':
      add(open, true);
      add(withLast(stem, last.cho, last.jung, 'ㅂ'), true);
      add(withLast(stem, last.cho, last.jung, 'ㄴ'), false);
      break;
    case 'ㅂ':
      if (open) {
        for (const [tail, bound] of [['우', true], ['워', false], ['웠', true], ['와', false], ['왔', true]] as const) {
          add(open + tail, bound);
        }
      }
      break;
    case 'ㄷ':
      add(withLast(stem, last.cho, last.jung, 'ㄹ'), true);
      break;
    case 'ㅎ':
      add(open, true);
      add(withLast(stem, last.cho, 'ㅐ'), false);
      add(withLast(stem, last.cho, 'ㅐ', 'ㅆ'), true);
      add(withLast(stem, last.cho, last.jung, 'ㄴ'), false);
      break;
    case '': {
      // 르 irregular: 모르 → 몰라/몰랐, 부르 → 불러/불렀.
      const head = stem.slice(0, -1);
      const prev = decomposeSyllable(head.slice(-1));
      if (last.cho === 'ㄹ' && last.jung === 'ㅡ' && prev && prev.jong === '') {
        const p = withLast(head, prev.cho, prev.jung, 'ㄹ');
        if (p) for (const [tail, bound] of [['라', false], ['랐', true], ['러', false], ['렀', true]] as const) add(p + tail, bound);
      }
      break;
    }
  }
  return out;
}

/** The stem of a one-word expression in a conjugated form, or null. */
function expressionStem(hangul: string): { plain?: string; polite?: string } | null {
  if (hangul.length < 2) return null;
  if (hangul.endsWith('습니다')) return hangul.length > 3 ? { plain: hangul.slice(0, -3) } : null;
  if (hangul.endsWith('니다')) {
    const body = hangul.slice(0, -2);
    const last = decomposeSyllable(body.slice(-1));
    if (last?.jong === 'ㅂ') {
      const plain = withLast(body, last.cho, last.jung);
      return plain ? { plain } : null;
    }
    return null;
  }
  if (hangul.endsWith('세요')) return hangul.length > 2 ? { plain: hangul.slice(0, -2) } : null;
  if (hangul.endsWith('요')) return { polite: hangul.slice(0, -1) };
  return null;
}

/**
 * The plain stem endings attach to: 가 of 가다, 감사하 of 감사합니다, 주 of
 * 주세요. Null for a word without one (a noun, or 반가워요, whose stem is
 * only its 요 form).
 */
export function plainStem(w: WordEntry): string | null {
  const hangul = w.hangul.normalize('NFC').trim();
  if (isVerbLike(w)) return hangul.slice(0, -1);
  if (w.pos === 'expression') return expressionStem(hangul)?.plain ?? null;
  return null;
}

function isVerbLike(w: WordEntry): boolean {
  if (!w.hangul.endsWith('다') || w.hangul.length < 2) return false;
  return w.pos === 'verb' || w.pos === 'adjective' || w.hangul.includes(' ');
}

export interface WordIndex {
  /** Exact one-word entries. */
  exact: Map<string, WordEntry>;
  /** Stem form → verb/adjective entry. Plain stems win over contracted forms. */
  stems: Map<string, WordEntry>;
  /** Multi-word entries, split into words, longest first. */
  phrases: { words: string[]; entry: WordEntry }[];
  /** Stem forms that need an ending (갔, 갑, 사 of 살다, 더우): never a whole word alone. */
  bound?: Set<string>;
  /** Number words by Hangul (일 the number, even when 일 "work" holds the exact slot). */
  numbers?: Map<string, WordEntry>;
}

/** True for a regular stem form that can't end a word: past ㅆ and the ㅂ of 습니다 (갔, 갑). */
function isBoundForm(form: string, stem: string): boolean {
  if (form === stem) return false;
  const last = decomposeSyllable(form.slice(-1));
  return last?.jong === 'ㅆ' || last?.jong === 'ㅂ';
}

export function createWordIndex(words: readonly WordEntry[]): WordIndex {
  const exact = new Map<string, WordEntry>();
  const stems = new Map<string, WordEntry>();
  const bound = new Set<string>();
  const numbers = new Map<string, WordEntry>();
  const phrases: { words: string[]; entry: WordEntry }[] = [];
  const politeStems: [string, WordEntry][] = [];
  for (const w of words) {
    const hangul = w.hangul.normalize('NFC').trim();
    if (!hangul) continue;
    if (hangul.includes(' ')) {
      phrases.push({ words: hangul.split(/\s+/u), entry: w });
      continue;
    }
    if (!exact.has(hangul)) exact.set(hangul, w);
    if ((w.pos === 'number' || NATIVE_SHORT_NUMBERS.has(hangul)) && !numbers.has(hangul)) numbers.set(hangul, w);
    if (w.pos === 'expression') {
      // A set phrase in one conjugated form still has a stem: 감사합니다 → 감사하
      // (감사하세요), 주세요 → 주, 반가워요 → 반가워 (반가웠어요).
      const stem = expressionStem(hangul);
      if (stem?.plain && !stems.has(stem.plain)) stems.set(stem.plain, w);
      if (stem?.polite) politeStems.push([stem.polite, w]);
    }
    if (isVerbLike(w)) {
      const stem = hangul.slice(0, -1);
      if (!stems.has(stem)) stems.set(stem, w);
      const polite = w.polite_form?.normalize('NFC').trim();
      if (polite && polite.endsWith('요') && polite.length >= 2 && !polite.includes(' ')) {
        politeStems.push([polite.slice(0, -1), w]);
      }
    }
  }
  // Contracted forms after every plain stem, so a plain stem is never shadowed;
  // irregular forms last.
  const plain = [...stems];
  for (const [stem, w] of plain) {
    for (const f of stemForms(stem)) {
      if (stems.has(f)) continue;
      stems.set(f, w);
      if (isBoundForm(f, stem)) bound.add(f);
    }
  }
  // The irregular 요 form's stem and its past: 뜨거워(요) → 뜨거워, 뜨거웠.
  for (const [form, w] of politeStems) {
    if (!stems.has(form)) stems.set(form, w);
    const p = decomposeSyllable(form.slice(-1));
    const past = p ? withLast(form, p.cho, p.jung, 'ㅆ') : null;
    if (past && !stems.has(past)) {
      stems.set(past, w);
      bound.add(past);
    }
  }
  for (const [stem, w] of plain) {
    for (const { form, bound: needsEnding } of irregularFormsTagged(stem)) {
      if (stems.has(form)) continue;
      stems.set(form, w);
      if (needsEnding) bound.add(form);
    }
    // X하다 → the noun X (공부하다 → 공부 in 공부 안 해요).
    if (stem.length >= 3 && stem.endsWith('하') && !stem.includes(' ')) {
      const noun = stem.slice(0, -1);
      if (!exact.has(noun)) exact.set(noun, w);
    }
  }
  phrases.sort((a, b) => b.words.length - a.words.length);
  return { exact, stems, phrases, bound, numbers };
}

/** One way a word was read: the entry and the part of the word that is the entry's stem/noun. */
export interface WordMatch {
  entry: WordEntry;
  /** The part of the word that matched the entry (stem form or noun), before any ending or particle. */
  base: string;
  /**
   * How the word was read: the whole word, a stem + ending, a noun + particles,
   * a noun + another noun or 하다 form, or a contraction (이게, 전). Vocab
   * control uses it to find the ending or particle after `base`.
   */
  via: 'exact' | 'stem' | 'particles' | 'compound' | 'contraction';
}

function matchStem(token: string, index: WordIndex): WordMatch | null {
  for (let k = token.length; k >= 1; k--) {
    const base = token.slice(0, k);
    const entry = index.stems.get(base);
    if (!entry || !VERB_ENDINGS.has(token.slice(k))) continue;
    if (k === token.length && index.bound?.has(base)) continue;
    return { entry, base, via: 'stem' };
  }
  return null;
}

function stripParticles(token: string, index: WordIndex, depth: number): WordMatch | null {
  if (depth >= 3) return null;
  for (const p of PARTICLES) {
    if (token.length <= p.length || !token.endsWith(p)) continue;
    const rest = token.slice(0, -p.length);
    const hit = index.exact.get(rest);
    if (hit) return { entry: hit, base: rest, via: 'particles' };
    const deeper = stripParticles(rest, index, depth + 1);
    if (deeper) return deeper;
  }
  return null;
}

/**
 * Everyday contractions of a pronoun with a particle (이거 + 이 → 이게, 저 +
 * 는 → 전), mapped to the pronoun. Spoken A1 Korean uses them all the time.
 */
export const CONTRACTED_FORMS: Readonly<Record<string, string>> = {
  이게: '이거',
  이건: '이거',
  이걸: '이거',
  그게: '그거',
  그건: '그거',
  그걸: '그거',
  저게: '저거',
  저건: '저거',
  저걸: '저거',
  뭘: '뭐',
  누가: '누구',
  여긴: '여기',
  거긴: '거기',
  저긴: '저기',
  전: '저',
  절: '저',
  난: '나',
  날: '나',
  넌: '너',
  널: '너',
};

/** Native numbers in the short form used before a counter (스무 살), mapped to the number word. */
export const SHORT_NUMBER_FORMS: Readonly<Record<string, string>> = {
  한: '하나',
  두: '둘',
  세: '셋',
  네: '넷',
  스무: '스물',
};

/** A contraction (이게, 전) or a short number (스무), maybe with 요 or another particle after it. */
function matchContraction(token: string, index: WordIndex): WordMatch | null {
  const candidates = [token, ...PARTICLES.filter((p) => token.length > p.length && token.endsWith(p)).map((p) => token.slice(0, -p.length))];
  for (const c of candidates) {
    const full = CONTRACTED_FORMS[c] ?? (c === token ? SHORT_NUMBER_FORMS[c] : undefined);
    const entry = full === undefined ? undefined : index.exact.get(full);
    if (entry) return { entry, base: token, via: 'contraction' };
  }
  return null;
}

/**
 * Strict lookup of one word: exact, stem + ending, noun + particles, or an
 * everyday contraction (이게 = 이거 + 이, 스무 = 스물 before a counter). No
 * prefix guessing, so an unknown word is never passed off as a known one.
 */
export function matchWord(index: WordIndex, raw: string): WordMatch | null {
  const token = cleanWord(raw);
  if (!token || !HANGUL.test(token)) return null;
  const exact = index.exact.get(token);
  if (exact) return { entry: exact, base: token, via: 'exact' };
  return (
    matchStem(token, index) ??
    stripParticles(token, index, 0) ??
    matchCompound(token, index) ??
    matchContraction(token, index)
  );
}

/**
 * A known noun followed by a form of a known 하다 (숙제해요, 숙제해야) or by
 * another known noun, with particles (점심시간이, 옆집이). The match is the
 * first noun; its base is that noun, so a longer bank word (a compound noun
 * the learner hasn't met) still wins in the vocab check.
 */
function matchCompound(token: string, index: WordIndex): WordMatch | null {
  const hada = index.stems.get('하');
  for (let k = token.length - 1; k >= 1; k--) {
    const head = token.slice(0, k);
    const noun = index.exact.get(head);
    if (!noun || noun.pos !== 'noun') continue;
    const rest = token.slice(k);
    if (hada?.hangul === '하다' && matchStem(rest, index)?.entry === hada) return { entry: noun, base: head, via: 'compound' };
    const second = index.exact.get(rest) ?? stripParticles(rest, index, 1)?.entry;
    if (second?.pos === 'noun') return { entry: noun, base: head, via: 'compound' };
  }
  return null;
}

/**
 * Finds the word-bank entry for one word (eojeol) of a sentence, falling back
 * to the longest known prefix of two syllables or more (for the breakdown,
 * where a near guess helps more than nothing). Takes (index, word); the older
 * (word, index) order also works.
 */
export function lookupWord(index: WordIndex, eojeol: string): WordEntry | null;
export function lookupWord(eojeol: string, index: WordIndex): WordEntry | null;
export function lookupWord(a: WordIndex | string, b: WordIndex | string): WordEntry | null {
  const [index, raw] = typeof a === 'string' ? [b as WordIndex, a] : [a, b as string];
  const hit = matchWord(index, raw);
  if (hit) return hit.entry;
  const token = cleanWord(raw);
  if (!token || !HANGUL.test(token)) return null;
  for (let k = token.length - 1; k >= 2; k--) {
    const prefix = token.slice(0, k);
    const found = index.exact.get(prefix) ?? index.stems.get(prefix);
    if (found) return found;
  }
  return null;
}

/** True if a sentence word matches one word of a multi-word entry (the last may be conjugated or take particles). */
export function phraseWordMatches(token: string, word: string, isLast: boolean): boolean {
  if (token === word) return true;
  if (!isLast) return false;
  if (word.endsWith('다') && word.length >= 2) {
    const stem = word.slice(0, -1);
    const forms = [...stemForms(stem), ...irregularForms(stem)];
    if (forms.some((f) => token.startsWith(f) && VERB_ENDINGS.has(token.slice(f.length)))) return true;
  }
  return PARTICLES.some((p) => token === word + p);
}

/** Finds the longest multi-word entry starting at tokens[i], or null. */
export function matchPhrase(
  index: WordIndex,
  tokens: readonly string[],
  i: number,
): { words: string[]; entry: WordEntry } | null {
  return (
    index.phrases.find(({ words }) =>
      words.every((w, j) => {
        const t = tokens[i + j];
        return t !== undefined && phraseWordMatches(t, w, j === words.length - 1);
      }),
    ) ?? null
  );
}

/** Short native numbers used before counters (한 잔, 두 시, 스무 살), and 공/영 (zero). */
export const NATIVE_SHORT_NUMBERS: ReadonlySet<string> = new Set(['한', '두', '세', '네', '스무', '공', '영']);

/**
 * Splits a compound number (오천, 삼십, 열한, 이천이십육, 일이삼사) into known
 * number words, or returns null. Number words are entries with pos "number"
 * and the short native numbers when they are in the index.
 */
export function splitNumber(index: WordIndex, token: string): WordEntry[] | null {
  if (!ALL_SYLLABLES.test(token) || token.length < 2) return null;
  const isNumber = (s: string): WordEntry | null => {
    const n = index.numbers?.get(s);
    if (n) return n;
    const e = index.exact.get(s);
    if (e && (e.pos === 'number' || NATIVE_SHORT_NUMBERS.has(s))) return e;
    // The short form of a native number before a counter: 스무살 (스물), 두개 (둘).
    const full = SHORT_NUMBER_FORMS[s];
    const f = full === undefined ? undefined : (index.numbers?.get(full) ?? index.exact.get(full));
    return f && f.pos === 'number' ? f : null;
  };
  // best[i] = a split of token[0..i)
  const best: (WordEntry[] | null)[] = [[]];
  for (let i = 1; i <= token.length; i++) {
    best[i] = null;
    for (let j = Math.max(0, i - 3); j < i; j++) {
      const prev = best[j];
      const e = prev ? isNumber(token.slice(j, i)) : null;
      if (prev && e) {
        best[i] = [...prev, e];
        break;
      }
    }
  }
  const out = best[token.length] ?? null;
  if (out && out.length >= 2) return out;
  // A counter written on: 오천원, 세시 (number words, then a counter).
  for (let k = token.length - 1; k >= 1; k--) {
    const counter = index.exact.get(token.slice(k));
    const head = best[k];
    if (head && head.length >= 1 && counter && (counter.pos === 'counter' || counter.pos === 'number')) return [...head, counter];
  }
  // With a particle or copula: 칠일칠일이에요, 오천원이에요 (no space).
  for (const p of PARTICLES) {
    if (token.length > p.length + 1 && token.endsWith(p)) {
      const inner = splitNumber(index, token.slice(0, -p.length));
      if (inner) return inner;
    }
  }
  return null;
}

export interface BreakdownRow {
  /** The word (or words, for a phrase) as written in the sentence, without punctuation. */
  text: string;
  /** The word-bank entry, or null when nothing was found. */
  word: WordEntry | null;
}

/** Splits one Korean sentence into words and looks each one up (lenient). */
export function breakdownSentence(sentence: string, index: WordIndex): BreakdownRow[] {
  const tokens = sentence
    .normalize('NFC')
    .split(/\s+/u)
    .map(cleanWord)
    .filter((t) => t && HANGUL.test(t));
  const rows: BreakdownRow[] = [];
  let i = 0;
  while (i < tokens.length) {
    const phrase = matchPhrase(index, tokens, i);
    if (phrase) {
      rows.push({ text: tokens.slice(i, i + phrase.words.length).join(' '), word: phrase.entry });
      i += phrase.words.length;
      continue;
    }
    const token = tokens[i]!;
    rows.push({ text: token, word: lookupWord(index, token) });
    i += 1;
  }
  return rows;
}
