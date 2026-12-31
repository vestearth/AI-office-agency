// The scene's colours and fonts, read from the frame's variables. The only place the scene turns a variable into a colour.
import * as THREE from 'three';
import { HOME_GROUPS, type HomeGroup } from '../../../../../shared/home';
import { USAGE_TOOLS, type UsageTool } from '../../../../../shared/usage';
import { parseColor, type Rgba } from '../../../home/tokens';

export interface OfficeColors {
  bg: Rgba; solid: Rgba; raised: Rgba; glass: Rgba; rim: Rgba; rimStrong: Rgba; text1: Rgba; text2: Rgba; text3: Rgba; pick: Rgba;
  group: Record<HomeGroup, Rgba>; tool: Record<UsageTool, Rgba>; fontSans: string; fontMono: string;
}

/** Throws with the variable's name when its value is empty or not a colour. */
export function colorsFrom(read: (name: string) => string): OfficeColors {
  const text = (name: string): string => {
    const value = read(name).trim();
    if (value === '') throw new Error(`${name} has no value`);
    return value;
  };
  const color = (name: string): Rgba => {
    const value = text(name);
    try {
      return parseColor(value);
    } catch {
      throw new Error(`${name} is not a colour the scene can read: ${value}`);
    }
  };
  return {
    bg: color('--bg'), solid: color('--surface-solid'), raised: color('--surface-raised'), glass: color('--surface-glass'),
    rim: color('--rim'), rimStrong: color('--rim-strong'), text1: color('--text-1'), text2: color('--text-2'), text3: color('--text-3'), pick: color('--tone-pick'),
    group: Object.fromEntries(HOME_GROUPS.map((g) => [g, color(`--g-${g}`)])) as Record<HomeGroup, Rgba>,
    tool: Object.fromEntries(USAGE_TOOLS.map((t) => [t, color(`--tool-${t}`)])) as Record<UsageTool, Rgba>,
    fontSans: text('--font-sans'), fontMono: text('--font-mono'),
  };
}

/** A colour string for a 2D canvas, with the colour's own opacity unless one is given. */
export function cssColor(c: Rgba, alpha: number = c.a): string {
  const hex = (n: number): string => Math.round(n).toString(16).padStart(2, '0');
  return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}${hex(alpha * 255)}`;
}

/** The same colour for a material or a light; opacity is the material's own business. */
export function threeColor(c: Rgba): THREE.Color {
  return new THREE.Color().setRGB(c.r / 255, c.g / 255, c.b / 255, THREE.SRGBColorSpace);
}
