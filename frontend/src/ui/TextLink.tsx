import { Link } from 'expo-router';
import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { MIN_TOUCH_TARGET, colors, typography } from '../features/map/theme';
import { focusVisibleRing } from './focusVisible';
import { LinkPressable } from './LinkPressable';

export type LinkHref = React.ComponentProps<typeof Link>['href'];

export interface TextLinkProps {
  href: LinkHref;
  children: string;
  accessibilityLabel?: string;
  testID?: string;
}

/** Accent, underlined navigation link (real <a href> on web). */
export function TextLink({ href, children, accessibilityLabel, testID }: TextLinkProps) {
  return (
    <LinkPressable
      href={href}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      style={(s: { pressed: boolean; hovered?: boolean; focused?: boolean }) => [styles.box, focusVisibleRing(!!s.focused)]}
    >
      {(s: { pressed: boolean; hovered?: boolean }) => <Text style={[styles.text, s.hovered && styles.hover]}>{children}</Text>}
    </LinkPressable>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: 'flex-start', minHeight: MIN_TOUCH_TARGET, justifyContent: 'center' },
  text: { ...typography.body, color: colors.accent, textDecorationLine: 'underline' },
  hover: { color: colors.accentHover },
});
