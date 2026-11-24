// The exercise registry: one component per exercise type.
import type { ExerciseRegistry } from '../contract.ts';
import { NewWord } from './NewWord.tsx';
import { ListenChoose } from './ListenChoose.tsx';
import { ChooseForm } from './ChooseForm.tsx';
import { TileBuild } from './TileBuild.tsx';
import { MatchPairs } from './MatchPairs.tsx';
import { TranslateType } from './TranslateType.tsx';
import { SpeakRepeat } from './SpeakRepeat.tsx';
import { SpeakRespond } from './SpeakRespond.tsx';
import { ListenRepeatChain } from './ListenRepeatChain.tsx';
import { Dialogue } from './Dialogue.tsx';

export const EXERCISES: ExerciseRegistry = {
  dialogue: Dialogue,
  new_word: NewWord,
  listen_choose: ListenChoose,
  choose_form: ChooseForm,
  tile_build: TileBuild,
  match_pairs: MatchPairs,
  translate_type: TranslateType,
  speak_repeat: SpeakRepeat,
  speak_respond: SpeakRespond,
  listen_repeat_chain: ListenRepeatChain,
};
