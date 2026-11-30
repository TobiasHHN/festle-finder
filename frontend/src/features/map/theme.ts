import type { ViewStyle } from 'react-native';
import type { EventType } from './eventTypes';

export const colors = {
  background: '#F7F7F8',
  surface: '#FFFFFF',
  border: '#E2E2E6',
  text: '#1A1A1F',
  muted: '#5C5C66',
  accent: '#5B3DF5',
  accentText: '#FFFFFF',
  accentHover: '#4527D6',
  accentSoft: '#ECE8FF',
  danger: '#B00020',
  dangerHover: '#8A0019',
  dangerSoft: '#FDECEF',
  success: '#0F6B3F',
  successSoft: '#E6F4EC',
  infoSoft: '#ECE8FF',
  disabledBg: '#EDEDF0',
  disabledText: '#6B6B75',
  focusRing: '#5B3DF5',
  hover: '#EFEFF2',
  pressed: '#E2E2E6',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radii = { md: 8, lg: 12, pill: 999 } as const;
export const MIN_TOUCH_TARGET = 44;

export const typography = {
  h1: { fontSize: 22, lineHeight: 28, fontWeight: '600' as const },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 14, lineHeight: 20, fontWeight: '400' as const },
  meta: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
  h2: { fontSize: 18, lineHeight: 24, fontWeight: '600' as const },
  /** Form input text; 16px avoids iOS zoom-on-focus. */
  input: { fontSize: 16, lineHeight: 22, fontWeight: '400' as const },
};

/** Marker/chip fill per event type; each has >= 4.5:1 contrast with white text. */
export const eventTypeColors: Record<EventType, string> = {
  party: '#B3126B',
  festival: '#B34700',
  concert: '#1D5FD1',
  street_fest: '#0F7B4B',
  club: '#6A1B9A',
  other: '#4A5560',
};

export function eventTypeColor(type: string): string {
  return (eventTypeColors as Record<string, string>)[type] ?? eventTypeColors.other;
}

interface InteractiveState {
  pressed?: boolean;
  hovered?: boolean;
  focused?: boolean;
}

/** Visible 2px accent outline when focused (react-native-web supports outline props). */
export function focusRing(focused: boolean): ViewStyle {
  return focused
    ? ({
        outlineColor: colors.focusRing,
        outlineWidth: 2,
        outlineStyle: 'solid',
        outlineOffset: 2,
      } as ViewStyle)
    : {};
}

/** Use inside a Pressable style callback: `style={(s) => [base, interactiveStyle(s)]}`. */
export function interactiveStyle({ pressed, hovered, focused }: InteractiveState): ViewStyle {
  const bg = pressed ? colors.pressed : hovered ? colors.hover : undefined;
  return { ...(bg ? { backgroundColor: bg } : {}), ...focusRing(!!focused) };
}

/** WCAG 2.x contrast ratio of two #RRGGBB colors. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
