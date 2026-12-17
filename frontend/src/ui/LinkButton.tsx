import React from 'react';
import { Text, type ViewStyle } from 'react-native';

import { buttonContainerStyle, buttonFocusStyle, buttonLabelColor, buttonLabelStyles, type ButtonSize, type ButtonVariant, type PressState } from './Button';
import { LinkPressable } from './LinkPressable';
import type { LinkHref } from './TextLink';

export interface LinkButtonProps {
  href: LinkHref;
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
}

/** Navigation styled like a Button; renders a real link (<a href>) on web. */
export function LinkButton({ href, label, variant = 'primary', size = 'md', accessibilityLabel, testID, style }: LinkButtonProps) {
  return (
    <LinkPressable
      href={href}
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
      style={(s: PressState) => [...buttonContainerStyle(variant, size, s), style, buttonFocusStyle(s.focused)]}
    >
      <Text style={[size === 'sm' ? buttonLabelStyles.labelSm : buttonLabelStyles.label, { color: buttonLabelColor(variant) }]}>{label}</Text>
    </LinkPressable>
  );
}
