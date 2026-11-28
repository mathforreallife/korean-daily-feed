// The PC keyboard for a field you manage yourself: physical key mapping on a
// PC, plus the on-screen keyboard under the field when Settings allows it (or
// only the 한/EN chip when it doesn't). Renders nothing on touch devices
// (iPhone), where the iOS Korean keyboard is used instead.
// Most fields should use KoreanTextInput / KoreanTextArea, which include this.
import { PcKeyboardArea } from './KoreanTextField.tsx';
import { useKoreanInput, type KoreanField, type MappingDefault } from './useKoreanInput.ts';

export interface PcKoreanKeyboardProps {
  /** The field the keys type into (an element, so the keyboard follows it if it changes). */
  field: KoreanField | null;
  /** On-screen Enter (after the syllable is committed), e.g. Check. Return false for the default. */
  onEnter?: () => boolean | void;
  /** Hides the keyboard and stops the mapping (e.g. once answered). */
  disabled?: boolean;
  defaultMapping?: MappingDefault;
  mappingKey?: string;
}

export function PcKoreanKeyboard({ field, onEnter, disabled = false, defaultMapping, mappingKey }: PcKoreanKeyboardProps) {
  const input = useKoreanInput(field, { onEnter, enabled: !disabled, defaultMapping, mappingKey });
  return <PcKeyboardArea input={input} disabled={disabled} />;
}
