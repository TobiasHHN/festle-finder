import { Platform } from 'react-native';

import { focusRing } from '../features/map/theme';

// Web: show focus rings only for keyboard focus (like :focus-visible). Pointer input clears the flag.
let keyboardModality = true;
let installed = false;

function install() {
  if (installed || Platform.OS !== 'web' || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('keydown', () => (keyboardModality = true), true);
  document.addEventListener('pointerdown', () => (keyboardModality = false), true);
  document.addEventListener('mousedown', () => (keyboardModality = false), true);
}
install();

/** Focus ring style that only appears when the element was focused via keyboard. */
export function focusVisibleRing(focused: boolean) {
  install();
  return focusRing(focused && keyboardModality);
}
