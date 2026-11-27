// Which grammar point (data/grammar.json) a word's ending or particle belongs
// to, so vocab control (control.ts) allows it only once that point is taught
// (PLAN §17: "Grammar endings and particles are fine once their grammar point
// has been taught"). Pure: no I/O.
//
// Always fine, whatever is taught (the basics every lesson needs from day 1):
// - the polite 요 form (가요, 먹어요, 좋아요) and the copula 이에요/예요; the
//   요 form is taught formally in u09 (g023), but set phrases and 있어요 use
//   it from the start;
// - the dictionary form (가다) and the formal 습니다/ㅂ니다 forms, which
//   "Formal way:" tips show;
// - the past 았/었/였 itself: control.ts checks it against g042/g043.
//
// The core particles (은/는, 이/가, 을/를, 도, 에, 에서, 랑) are basics too: they
// are fine once the lesson's own unit or an earlier one teaches them (u03
// teaches 도, so a u03 lesson may say 저도 whatever its grammar_ids), see
// BASIC_PARTICLE_GRAMMAR. Every other ending needs its grammar point taught.
//
// An ending or particle that no grammar point teaches (-네요, -겠어요, 한테,
// 의, 만, 들…) is never fine: the learner hasn't met it.
//
// Relative imports carry an explicit .ts so Node (type stripping) can run the
// validator CLI, which imports this module.
import { decomposeSyllable } from '../hangul/jamo.ts';
import { CONTRACTED_FORMS, PARTICLES, matchWord, plainStem, type WordIndex, type WordMatch } from './lookup.ts';

/** One ending or particle of a word and the grammar points that teach it. */
export interface EndingNeed {
  /** How to name it in an error: -고, -(으)ㄹ, 을/를. */
  label: string;
  /** The word is fine when one of these is taught. Empty = no grammar point teaches it. */
  ids: readonly string[];
}

const SUBJECT = ['g008', 'g009', 'g019', 'g020', 'g030'];
const OBJECT = ['g029', 'g030'];
const TOPIC = ['g007'];

/**
 * The grammar points of the core particles: fine from the unit that teaches
 * them on, even when the lesson's grammar_ids (or the --known list) leave them
 * out, because every sentence of that unit needs them.
 */
export const BASIC_PARTICLE_GRAMMAR: ReadonlySet<string> = new Set([
  ...TOPIC,
  ...SUBJECT,
  ...OBJECT,
  'g010', // 도
  'g004', // 랑
  'g021',
  'g022',
  'g033',
  'g037', // 에
  'g034',
  'g040', // 에서
]);

/** Particles after a noun → the grammar points that teach them. */
const PARTICLE_GRAMMAR: Readonly<Record<string, readonly string[]>> = {
  은: TOPIC,
  는: TOPIC,
  은요: TOPIC,
  는요: TOPIC,
  이: SUBJECT,
  가: SUBJECT,
  을: OBJECT,
  를: OBJECT,
  에: ['g021', 'g022', 'g033', 'g037'],
  에서: ['g034', 'g040'],
  까지: ['g040', 'g041'],
  부터: ['g041'],
  로: ['g039'],
  으로: ['g039'],
  하고: ['g035'],
  랑: ['g004', 'g035'],
  이랑: ['g004', 'g035'],
  도: ['g010'],
  보다: ['g068'],
  야: ['g060'],
  이야: ['g060'],
  이고: ['g054'],
  이지만: ['g067'],
  이라서: ['g055'],
  이니까: ['g069'],
  세요: ['g056'],
  이세요: ['g056'],
};

/** The copula, 요 and the formal copula: always fine (the past ones are checked as the past). */
const BASIC_PARTICLES: ReadonlySet<string> = new Set(['이에요', '예요', '이요', '요', '입니다', '입니까', '이었어요', '였어요', '이었습니다', '였습니다']);

/** Particles written as one that are two (에서는 = 에서 + 는). */
const PARTICLE_PARTS: Readonly<Record<string, readonly string[]>> = { 에서는: ['에서', '는'], 에서도: ['에서', '도'] };

/** Splits what follows a noun into particles, fewest pieces first (이에요, not 이 + 에 + 요); null if it doesn't split. */
export function splitParticles(rest: string): string[] | null {
  const best: (string[] | null)[] = [[]];
  for (let i = 1; i <= rest.length; i++) {
    best[i] = null;
    for (let j = 0; j < i; j++) {
      const prev = best[j];
      const piece = rest.slice(j, i);
      if (prev && PARTICLES.includes(piece) && (!best[i] || prev.length + 1 < best[i]!.length)) best[i] = [...prev, piece];
    }
  }
  return best[rest.length] ?? null;
}

function particleNeeds(rest: string): EndingNeed[] {
  if (!rest) return [];
  const pieces = splitParticles(rest);
  if (!pieces) return [{ label: rest, ids: [] }];
  const out: EndingNeed[] = [];
  for (const p of pieces.flatMap((p) => PARTICLE_PARTS[p] ?? [p])) {
    if (BASIC_PARTICLES.has(p)) continue;
    out.push({ label: p, ids: PARTICLE_GRAMMAR[p] ?? [] });
  }
  return out;
}

/** 요 forms, the dictionary form and the formal forms: always fine. */
const BASIC_ENDINGS: ReadonlySet<string> = new Set(['', '요', '아요', '어요', '여요', '에요', '예요', '다', '습니다', '습니까', '니다']);

/** Fixed endings → the grammar points that teach them; each inner list needs one taught id. */
const ENDING_GRAMMAR: readonly [readonly string[], readonly (readonly string[])[]][] = [
  [['아야', '어야'], [['g066']]],
  [['세요', '으세요', '셔요', '십니다', '으십니다', '십니까', '으십니까', '십시오', '으십시오'], [['g056']]],
  // 셨 is the past too, which the past check doesn't see after 시.
  [['셨어요', '으셨어요'], [['g056'], ['g042']]],
  [['시고', '으시고'], [['g056'], ['g054']]],
  [['시면', '으시면'], [['g056'], ['g072']]],
  [['시는', '으시는', '신', '으신'], [['g056'], ['g028', 'g070']]],
  [['서', '서요', '아서', '어서', '아서요', '어서요'], [['g055']]],
  [['고요'], [['g054']]],
  [['지만'], [['g067']]],
  [['는'], [['g028']]],
  [['은', 'ㄴ'], [['g028', 'g070']]],
  [['면', '으면'], [['g072']]],
  [['니까', '니까요', '으니까', '으니까요'], [['g069']]],
  [['게요', '을게요'], [['g073']]],
  [['까요', '을까요'], [['g049']]],
  [['까', '을까'], [['g062']]],
  [['러', '으러'], [['g045']]],
  [['기'], [['g070']]],
  [['자'], [['g063']]],
];
const ENDING_MAP = new Map<string, readonly (readonly string[])[]>(ENDING_GRAMMAR.flatMap(([ends, need]) => ends.map((e) => [e, need] as const)));

const label = (ending: string) => (ending === 'ㄴ' ? '-(으)ㄴ' : ending === 'ㄹ' ? '-(으)ㄹ' : ending === '아' ? '-아/어' : `-${ending}`);
const needs = (ending: string, groups: readonly (readonly string[])[]): EndingNeed[] => groups.map((ids) => ({ label: label(ending), ids }));

/**
 * The grammar a verb ending needs. Some depend on the next word: 가고 싶어요
 * (g044) vs 가고 (g054), 갈 거예요 (g047) vs 갈 수 있어요 (g053), 가지 마세요
 * (g058) vs 가지 않아요 (g074), 써 주세요 (g057) vs 반말 써 (g059).
 */
function verbEndingNeeds(ending: string, next: string, copulaLike: boolean): EndingNeed[] {
  if (BASIC_ENDINGS.has(ending)) return [];
  const fixed = ENDING_MAP.get(ending);
  if (fixed) return needs(ending, fixed);
  switch (ending) {
    case '아':
    case '어':
      // 주세요 / 줘요 / 줬어요; 보세요 / 봐요 / 봤어요.
      if (/^[주줘줬]/u.test(next)) return needs('아', [['g057']]);
      if (/^[보봐봤]/u.test(next)) return needs('아', [['g071']]);
      return needs('아', [['g059']]);
    case '야':
      // 아니야 is the casual copula (g060); 가야 is 가 + 아야 (g066).
      return needs(ending, [[copulaLike ? 'g060' : 'g066']]);
    case '고':
      if (next.startsWith('싶')) return needs(ending, [['g044']]);
      if (next.startsWith('있') || next.startsWith('계')) return needs(ending, [['g065']]);
      return needs(ending, [['g054']]);
    case '지':
      if (next.startsWith('않')) return needs(ending, [['g074']]);
      if (next.startsWith('마')) return needs(ending, [['g058']]);
      return needs(ending, [[]]);
    case '을':
    case 'ㄹ':
      if (next.startsWith('거')) return needs(ending, [['g047', 'g064']]);
      if (next.startsWith('수')) return needs(ending, [['g053']]);
      return needs(ending, [['g047', 'g053', 'g064']]);
    default:
      return needs(ending, [[]]);
  }
}

/** A stem form + ending: works out the ending from the form (큰 = 크 + ㄴ, 해 = 하 + 어, 갑니다 = formal). */
function stemNeeds(m: WordMatch, word: string, next: string): EndingNeed[] {
  const rest = word.slice(m.base.length);
  const stem = plainStem(m.entry);
  const last = decomposeSyllable(m.base.slice(-1));
  const stemLast = stem ? decomposeSyllable(stem.slice(-1)) : null;
  if (!last) return [];
  // The final consonant the form adds to the stem: ㅆ past, ㅂ formal, ㄹ/ㄴ modifier.
  const added = stem && m.base !== stem && m.base.length === stem.length && last.jong && last.jong !== stemLast?.jong ? last.jong : '';
  if (added === 'ㅂ') return []; // 갑니다, 갑니까: the formal form
  let ending = rest;
  if (rest === '') {
    if (added === 'ㄴ') ending = 'ㄴ';
    else if (added === 'ㄹ' || (m.base === stem && stemLast?.jong === 'ㄹ')) ending = 'ㄹ';
    else if (added === 'ㅆ' || (m.base === stem && stemLast?.jong)) return []; // never a whole word
    else ending = '아'; // 가, 해, 봐, 더워, 몰라: the bare 아/어 form
  }
  // After the past 았/었/였 (먹었고, 좋았지만), the rest is an ending of its own.
  const tail = ending.replace(/^(았|었|였)/u, '');
  if (tail !== ending) ending = tail === '' ? '아' : tail;
  const copulaLike = m.base === stem && last.jung === 'ㅣ';
  return verbEndingNeeds(ending, next, copulaLike);
}

/** A contraction carries its particle: 이게/누가 = 이/가, 이건/전 = 은/는, 이걸/뭘 = 을/를. */
function contractionNeeds(word: string): EndingNeed[] {
  const forms = [word, ...PARTICLES.filter((p) => word.length > p.length && word.endsWith(p)).map((p) => word.slice(0, -p.length))];
  const c = forms.find((f) => CONTRACTED_FORMS[f] !== undefined);
  if (!c) return []; // a short number before a counter (스무 살)
  const jong = decomposeSyllable(c.slice(-1))?.jong;
  const own = jong === 'ㄴ' ? '는' : jong === 'ㄹ' ? '를' : '가';
  return [{ label: own, ids: PARTICLE_GRAMMAR[own]! }, ...particleNeeds(word.slice(c.length))];
}

/**
 * The endings and particles of one word as `matchWord` read it, each with the
 * grammar points that teach it. `word` is the cleaned word; `next` the next
 * word of the sentence (some endings depend on it); `index` the index the
 * match came from (for a compound's second half).
 */
export function endingNeeds(m: WordMatch, word: string, next = '', index?: WordIndex): EndingNeed[] {
  switch (m.via) {
    case 'exact':
      return [];
    case 'particles':
      return particleNeeds(word.slice(m.base.length));
    case 'stem':
      return stemNeeds(m, word, next);
    case 'contraction':
      return contractionNeeds(word);
    case 'compound': {
      // 숙제해서 = 숙제 + 해서; 점심시간이 = 점심 + 시간이.
      const rest = word.slice(m.base.length);
      const second = index ? matchWord(index, rest) : null;
      return second ? endingNeeds(second, rest, next, index) : [];
    }
  }
}
