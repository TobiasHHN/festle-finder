import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { colors } from '../../features/map/theme';
import { LinkButton } from '../LinkButton';
import { LinkPressable } from '../LinkPressable';
import { TextLink } from '../TextLink';

// Real expo-router Slot semantics: the Slot flattens its own style and merges props over the child
// like Radix does (child style is spread as an object, so a style function is lost).
jest.mock('expo-router', () => {
  const React = require('react');
  const { StyleSheet } = require('react-native');
  return {
    Link: ({ href, children, style }: { href: string; children: React.ReactElement<{ style?: object }>; style?: unknown }) => {
      const child = children;
      const childStyle = child.props.style;
      return React.cloneElement(child, {
        href,
        role: 'link',
        style: { ...StyleSheet.flatten(style), ...childStyle },
      });
    },
  };
});

function flat(el: { props: { style?: unknown } }) {
  return StyleSheet.flatten(el.props.style as never) as Record<string, unknown>;
}

describe('LinkPressable (T-23)', () => {
  it('LinkButton keeps background and min touch height when the Slot merges style', async () => {
    await render(<LinkButton href="/x" label="Neue Veranstaltung" />);
    const link = screen.getByRole('link', { name: 'Neue Veranstaltung' });
    const style = flat(link);
    expect(style.backgroundColor).toBe(colors.accent);
    expect(Number(style.minHeight)).toBeGreaterThanOrEqual(44);
    expect(link.props.href).toBe('/x');
  });

  it('secondary LinkButton keeps its border', async () => {
    await render(<LinkButton href="/x" label="Ansehen" variant="secondary" size="sm" />);
    expect(flat(screen.getByRole('link', { name: 'Ansehen' })).borderWidth).toBeGreaterThan(0);
  });

  it('TextLink keeps min touch height and a function child', async () => {
    await render(<TextLink href="/y">Weiter</TextLink>);
    const link = screen.getByRole('link');
    expect(Number(flat(link).minHeight)).toBeGreaterThanOrEqual(44);
    expect(screen.getByText('Weiter')).toBeTruthy();
  });

  it('applies slot style and function style together, passes function children press state', async () => {
    await render(
      <LinkPressable href="/z" accessibilityLabel="z" style={(s) => ({ padding: s.pressed ? 1 : 7 })}>
        {(s) => <Text>{s.pressed ? 'p' : 'n'}</Text>}
      </LinkPressable>,
    );
    expect(flat(screen.getByRole('link')).padding).toBe(7);
    expect(screen.getByText('n')).toBeTruthy();
  });
});
