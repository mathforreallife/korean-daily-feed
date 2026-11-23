// Pure tile state for tile_build.
// The bank keeps every tile in a fixed slot; placing a tile only marks its slot
// as used, so the bank layout never jumps.
import { seededShuffle } from './seededShuffle.ts';

export interface TileState {
  /** Tile texts in bank order (shuffled once, then fixed). */
  bank: string[];
  /** Bank indexes of the placed tiles, in answer-area order. */
  placed: number[];
}

/** True if the answer tiles appear in the bank in their correct order (a giveaway). */
function answerInOrder(bank: readonly string[], answer: readonly string[]): boolean {
  const positions = answer.map((t) => bank.indexOf(t));
  return positions.every((p, i) => i === 0 || p > (positions[i - 1] ?? -1));
}

/**
 * Builds the bank from the answer and distractor tiles, shuffled by `seed`
 * (use the exercise id). If the shuffle happens to leave the answer tiles in
 * their correct order, it tries the next few seeds so the bank does not give
 * the answer away.
 */
export function initTiles(answer: readonly string[], distractors: readonly string[], seed: string): TileState {
  const all = [...answer, ...distractors];
  let bank = seededShuffle(all, seed);
  for (let attempt = 1; attempt < 12 && answer.length > 1 && answerInOrder(bank, answer); attempt++) {
    bank = seededShuffle(all, `${seed}#${attempt}`);
  }
  return { bank, placed: [] };
}

/** True if the bank slot is in the answer area. */
export function isPlaced(state: TileState, bankIndex: number): boolean {
  return state.placed.includes(bankIndex);
}

/** Moves a bank tile to the end of the answer area. No-op if already placed or out of range. */
export function placeTile(state: TileState, bankIndex: number): TileState {
  if (bankIndex < 0 || bankIndex >= state.bank.length || isPlaced(state, bankIndex)) return state;
  return { ...state, placed: [...state.placed, bankIndex] };
}

/** Returns the tile at this answer-area position to its bank slot. No-op if out of range. */
export function returnTile(state: TileState, position: number): TileState {
  if (position < 0 || position >= state.placed.length) return state;
  return { ...state, placed: state.placed.filter((_, i) => i !== position) };
}

/** Texts of the placed tiles, in order. */
export function placedTexts(state: TileState): string[] {
  return state.placed.map((i) => state.bank[i] ?? '');
}

/** Correct iff the placed sequence equals the answer tiles exactly (NFC-compared). */
export function checkTiles(state: TileState, answer: readonly string[]): { correct: boolean; answer: string } {
  const placed = placedTexts(state);
  const correct =
    placed.length === answer.length && placed.every((t, i) => t.normalize('NFC') === (answer[i] ?? '').normalize('NFC'));
  return { correct, answer: placed.join(' ') };
}
