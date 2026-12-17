import type { CSSProperties } from 'react';
import type { ThemeColors } from './theme/ThemeContext';

export function buttonStyle(colors: ThemeColors, primary = false): CSSProperties {
  return {
    padding: '6px 14px',
    borderRadius: '4px',
    border: `1px solid ${colors.tabBorder}`,
    backgroundColor: primary ? colors.tabBorder : colors.tabBackground,
    color: primary ? '#fff' : colors.foreground,
    cursor: 'pointer',
    fontSize: '13px',
    flexShrink: 0,
    whiteSpace: 'nowrap',
  };
}
