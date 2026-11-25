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
