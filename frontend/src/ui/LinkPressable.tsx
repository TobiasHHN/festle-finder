import { Link } from 'expo-router';
import React, { forwardRef } from 'react';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

export type LinkHref = React.ComponentProps<typeof Link>['href'];

export interface LinkPressState {
  pressed: boolean;
  hovered?: boolean;
  focused?: boolean;
}

type PressableStyleFn = (state: LinkPressState) => StyleProp<ViewStyle>;

export interface LinkPressableProps extends Omit<PressableProps, 'style' | 'children'> {
  href: LinkHref;
  /** Style as a function of the press state (hover, pressed, focus). */
  style?: PressableStyleFn | StyleProp<ViewStyle>;
  children?: React.ReactNode | ((state: LinkPressState) => React.ReactNode);
}

type InnerProps = Omit<PressableProps, 'style'> & {
  // Radix-style Slot merges a child `style` as an object and would drop a function, so ours has another name.
  pressableStyle?: LinkPressableProps['style'];
  // The style the Slot passes in (already flattened by expo-router).
  style?: StyleProp<ViewStyle>;
};

const Inner = forwardRef<React.ComponentRef<typeof Pressable>, InnerProps>(function LinkPressableInner(
  { pressableStyle, style: slotStyle, ...rest },
  ref,
) {
  return (
    <Pressable
      ref={ref}
      {...rest}
      style={(s: LinkPressState) => {
        const own = typeof pressableStyle === 'function' ? pressableStyle(s) : pressableStyle;
        return StyleSheet.flatten([slotStyle, own]);
      }}
    />
  );
});

/**
 * Navigation link rendered as a Pressable with a state-dependent style function.
 * Real <a href> on web (Slot forwards href/onClick/role), client-side navigation on click.
 * Needed because `<Link asChild>` drops a style function on its child.
 */
export function LinkPressable({ href, style, children, role = 'link', ...rest }: LinkPressableProps) {
  return (
    <Link href={href} asChild>
      <Inner role={role} {...rest} pressableStyle={style}>
        {children}
      </Inner>
    </Link>
  );
}
