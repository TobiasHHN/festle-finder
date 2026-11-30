import { colors, contrastRatio, eventTypeColors, interactiveStyle } from '../theme';
import { EVENT_TYPES } from '../eventTypes';

describe('theme', () => {
  it.each(EVENT_TYPES)('type color %s has >= 4.5:1 contrast with white', (t) => {
    expect(contrastRatio(eventTypeColors[t], '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });
  it('type colors are distinct', () => {
    expect(new Set(Object.values(eventTypeColors)).size).toBe(6);
  });
  it('accent and text colors meet AA', () => {
    expect(contrastRatio(colors.accent, colors.accentText)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.muted, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.text, colors.surface)).toBeGreaterThanOrEqual(4.5);
  });
  it('ui tokens meet AA', () => {
    expect(contrastRatio(colors.accentText, colors.danger)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.accentText, colors.dangerHover)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.danger, colors.dangerSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.success, colors.successSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.text, colors.infoSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.disabledText, colors.disabledBg)).toBeGreaterThanOrEqual(4.5);
  });
  it('interactiveStyle shows focus ring and hover/pressed backgrounds', () => {
    expect(interactiveStyle({ focused: true })).toMatchObject({ outlineWidth: 2 });
    expect(interactiveStyle({ hovered: true }).backgroundColor).toBe(colors.hover);
    expect(interactiveStyle({ pressed: true, hovered: true }).backgroundColor).toBe(colors.pressed);
    expect(interactiveStyle({})).toEqual({});
  });
});
