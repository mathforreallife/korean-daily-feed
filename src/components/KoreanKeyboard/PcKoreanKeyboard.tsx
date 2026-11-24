// Drop-in for any Korean text field: physical key mapping on a PC, plus the
// on-screen keyboard under the field when Settings allows it. Renders nothing
// on touch devices (iPhone), where the iOS Korean keyboard is used instead.
import type { RefObject } from 'react';
import { useSettings } from '../../lib/settings/index.ts';
import { usePcKeyboardDevice } from './device.ts';
import { KoreanKeyboard } from './KoreanKeyboard.tsx';
import { useKoreanInput, type KoreanField } from './useKoreanInput.ts';

export interface PcKoreanKeyboardProps {
  /** The field the keys type into. */
  inputRef: RefObject<KoreanField | null>;
  /** On-screen Enter (after the syllable is committed), e.g. Check. */
  onEnter?: () => void;
  /** Hides the keyboard and stops the mapping (e.g. once answered). */
  disabled?: boolean;
}

export function PcKoreanKeyboard({ inputRef, onEnter, disabled = false }: PcKoreanKeyboardProps) {
  const device = usePcKeyboardDevice();
  const { settings } = useSettings();
  const input = useKoreanInput(inputRef, { onEnter, enabled: !disabled });
  if (!device || disabled || settings.pcKeyboard === false) return null;
  return <KoreanKeyboard input={input} />;
}
