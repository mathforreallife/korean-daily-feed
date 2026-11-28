// UI helpers shared by every screen (PLAN §17 "Snappier buttons").
// The CSS classes they pair with are documented at the top of src/player/motion.css.
export {
  installPressFeedback,
  replayClass,
  pressScale,
  rippleGeometry,
  findPressTarget,
  PRESS_SELECTOR,
  PRESSING_CLASS,
  RIPPLE_CLASS,
  RIPPLE_HOST_CLASS,
  type RippleGeometry,
} from './press.ts';
export {
  KEEP_MARGIN,
  MIN_KEYBOARD_HEIGHT,
  keepAboveKeyboard,
  keepInWindow,
  keyboardInset,
  readKeyboardBox,
  scrollDeltaToFit,
  setKeyboardInsetVar,
  useKeepAboveKeyboard,
  useKeyboardBox,
  type KeyboardBox,
  type ViewportLike,
} from './keyboardViewport.ts';
