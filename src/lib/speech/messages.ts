// Friendly texts for speech errors (spec §3.3). English only; Korean never
// appears here, and nothing is romanized.

import type { SpeechErrorCode } from './types.ts';

export interface MessageContext {
  /** Running as a Home Screen web app. */
  standalone: boolean;
  /** A Gemini key is saved. */
  hasKey: boolean;
  /** iPhone or iPad (the mic and Dictation steps differ from a PC). */
  isIOS: boolean;
  /** The Gemini model from Settings, for the "model not found" text. */
  model?: string;
}

export interface SpeechMessage {
  title: string;
  body: string;
}

/** Label of the fallback button (spec §3.2). */
export const GEMINI_OFFER_LABEL = 'Check with Gemini instead';
/** Shown instead of the fallback button when no key is saved (spec §3.2). */
export const GEMINI_NO_KEY_HINT =
  'To check your speaking another way, add a free Gemini key in Settings → Speech recognition.';
/** Shown instead of the fallback button when a key is saved but Gemini refused it on this page load. */
export const GEMINI_REFUSED_HINT =
  "Gemini didn't accept your saved key or model earlier. Check them in Settings → Speech recognition (Test key).";
export const SELF_GRADE_LABEL = 'Skip, I said it';

export function messageFor(code: SpeechErrorCode, ctx: MessageContext): SpeechMessage {
  const geminiOr = (withKey: string, withoutKey: string) => (ctx.hasKey ? withKey : withoutKey);
  switch (code) {
    case 'no-speech':
      return { title: "I didn't hear anything.", body: 'Tap Try again, then speak a little louder and closer.' };
    case 'aborted':
      return { title: 'Listening stopped.', body: 'Tap Try again to have another go.' };
    case 'audio-capture':
    case 'mic-busy':
      return { title: "Couldn't use the microphone.", body: 'Another app may be using it. Close it and try again.' };
    case 'no-mic':
      return { title: 'No microphone found.', body: "Plug one in, or tap “Can't speak now”." };
    case 'network':
      return { title: 'Speech checking needs the internet.', body: 'Check your connection and try again.' };
    case 'not-allowed':
      return {
        title: 'The microphone is blocked for this site.',
        body:
          ctx.isIOS && ctx.standalone
            ? // The Home Screen app has no aA menu.
              "Close the app completely, open it again and tap Allow when it asks for the microphone. If it doesn't ask, check iPhone Settings → Safari → Microphone."
            : ctx.isIOS
              ? 'In Safari tap aA → Website Settings → Microphone → Allow, then try again.'
              : 'Click the mic or lock icon in the address bar and allow the microphone.',
      };
    case 'service-not-allowed':
      return {
        title: ctx.isIOS ? "Safari's speech recognition is off." : "This browser's speech recognition is off.",
        body: ctx.isIOS
          ? 'Turn on Dictation (Settings → General → Keyboard → Enable Dictation) or Siri, then try again.'
          : 'Turn on Dictation (on a Mac) or allow speech recognition in the browser, then try again.',
      };
    case 'unsupported':
      if (ctx.standalone) {
        return {
          title: "Speech checking doesn't work in the Home Screen app.",
          body: geminiOr('Open the app in Safari to use it, or use Gemini.', 'Open the app in Safari to use it.'),
        };
      }
      return {
        title: "This browser can't check speech.",
        body: geminiOr('Use Gemini to check your speaking instead.', 'You can skip this one for now.'),
      };
    case 'language-not-supported':
      return {
        title: "This browser can't recognise Korean.",
        body: geminiOr('Use Gemini to check your speaking instead.', 'You can skip this one for now.'),
      };
    case 'timeout':
      return { title: 'That took too long.', body: 'Tap Try again and say it again.' };
    case 'gemini-key':
      return { title: "Gemini didn't accept your key.", body: 'Check it in Settings → Speech recognition (Test key).' };
    case 'gemini-model': {
      const model = ctx.model?.trim();
      return {
        title: model ? `Gemini model “${model}” wasn't found.` : "The Gemini model wasn't found.",
        body: 'Use the default in Settings.',
      };
    }
    case 'gemini-quota':
      return { title: 'The free Gemini limit is used up for now.', body: 'Try again later, or skip this one.' };
    case 'gemini-region':
      return { title: "Gemini's free tier isn't available here.", body: 'Skip this one.' };
    case 'gemini-blocked':
    case 'gemini-failed':
      return { title: "Gemini couldn't check that.", body: 'Try again.' };
    default: {
      const never: never = code;
      void never;
      return { title: "Speech checking didn't work.", body: 'Try again.' };
    }
  }
}
