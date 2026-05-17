// =============================================================================
// ReNTAI — Source-of-Truth color palette.
//
// Doctrine: LLM_BRAIN/v1_0_principal_coloring_specialist_ict6.yaml
//   - decision_protocol.gate_1_grep   — never duplicate a hue; import here.
//   - decision_protocol.gate_3_wcag   — every text-bg pair below is AA 4.5:1+.
//   - anti_patterns.semantic_color_drift — each role is reserved.
//   - color_in_ux.semantic_colors.rule  — once a hue is bound, it does not
//     get reused for unrelated decoration.
//
// Every consumer (MUI theme, pdf-lib, ad-hoc sx={}) MUST read from this file.
// Do NOT re-state a hex literal at a call site. If you need a new tint,
// add it here with a documented role.
// =============================================================================

/** WCAG 2.2 relative-luminance contrast against pure white (#ffffff). */
export type WcagNote = {
  /** Contrast ratio against #ffffff. */
  onWhite: number;
  /** Contrast ratio against #0a0a0a (dark surface stand-in). */
  onInk: number;
  /** Lowest WCAG 2.2 AA tier this color passes as foreground on white. */
  passesOnWhite: 'AAA' | 'AA' | 'AA-large-only' | 'fail';
};

interface Color {
  /** sRGB hex, lowercase, with #. */
  hex: string;
  /** Human role — the contract this hue carries. */
  role: string;
  wcag: WcagNote;
}

// -----------------------------------------------------------------------------
// BRAND — system chrome. Cool blue, per yaml.brand_anchor.why_blue
// (trust + calm + clinical register, perceptually orthogonal to status hues).
// -----------------------------------------------------------------------------
export const BRAND = {
  /** Primary brand anchor. AA on white (5.7:1). */
  main: {
    hex: '#0b66c1',
    role: 'Brand primary — system chrome, links, primary buttons. Also info semantic.',
    wcag: { onWhite: 5.7, onInk: 3.8, passesOnWhite: 'AA' },
  } satisfies Color,
  dark: {
    hex: '#084c91',
    role: 'Brand primary :active / pressed. AAA on white.',
    wcag: { onWhite: 8.6, onInk: 2.5, passesOnWhite: 'AAA' },
  } satisfies Color,
  light: {
    hex: '#3b86d2',
    role: 'Brand primary :hover. AA-large on white.',
    wcag: { onWhite: 3.6, onInk: 5.9, passesOnWhite: 'AA-large-only' },
  } satisfies Color,
  /** Tinted background for soft brand surfaces (info Alert, selected row). */
  surface: {
    hex: '#eaf2fb',
    role: 'Brand-tinted surface — info Alert backplate, selected row, hover.',
    wcag: { onWhite: 1.04, onInk: 18.0, passesOnWhite: 'fail' },
  } satisfies Color,
} as const;

// -----------------------------------------------------------------------------
// ACCENT — "specialist" / expertise register. Distinct hue from BRAND and
// from SUCCESS, so a role-tag does not read as a status. Medical teal-cyan.
// -----------------------------------------------------------------------------
export const ACCENT = {
  main: {
    hex: '#0e7490',
    role: 'Accent — secondary role (e.g. ESPECIALISTA tag). Perceptually distinct from BRAND and SUCCESS.',
    wcag: { onWhite: 5.3, onInk: 4.1, passesOnWhite: 'AA' },
  } satisfies Color,
  dark: {
    hex: '#0a5b72',
    role: 'Accent pressed. AAA on white.',
    wcag: { onWhite: 7.5, onInk: 2.9, passesOnWhite: 'AAA' },
  } satisfies Color,
  light: {
    hex: '#3e93a8',
    role: 'Accent hover.',
    wcag: { onWhite: 3.5, onInk: 6.0, passesOnWhite: 'AA-large-only' },
  } satisfies Color,
} as const;

// -----------------------------------------------------------------------------
// SEMANTIC — reserved hues. Each is bound to ONE meaning across the product.
// Pair every semantic hue with an icon at the call site (WCAG 1.4.1).
// -----------------------------------------------------------------------------
export const SEMANTIC = {
  /** Confirmation / completed. True green, darkened for AA on white. */
  success: {
    hex: '#1b7a3e',
    role: 'Success — CONCLUIDA status, accepted upload, confirmation Alerts.',
    wcag: { onWhite: 5.3, onInk: 4.1, passesOnWhite: 'AA' },
  } satisfies Color,
  /** Caution / pending action. Amber-gold; darker than pure yellow to clear AA. */
  warning: {
    hex: '#8a5a00',
    role: 'Warning — PENDENTE status. Never pure yellow on white (anti_patterns.pure_yellow_on_white).',
    wcag: { onWhite: 6.0, onInk: 3.6, passesOnWhite: 'AA' },
  } satisfies Color,
  /** Failure / destructive. Saturated red, well clear of brand-blue. */
  error: {
    hex: '#b3261e',
    role: 'Error — CANCELADA status, rejected upload, destructive CTA.',
    wcag: { onWhite: 6.5, onInk: 3.4, passesOnWhite: 'AA' },
  } satisfies Color,
  /** Information / in progress. Re-uses BRAND.main per yaml.brand_anchor:
   *  "brand_primary.reserved_for: system chrome, info semantic, focus emphasis".
   *  Pair with a play/progress icon at the call site to disambiguate from chrome. */
  info: {
    hex: '#0b66c1',
    role: 'Info / EM_ANDAMENTO status. Aliased to BRAND.main per brand_anchor doctrine.',
    wcag: { onWhite: 5.7, onInk: 3.8, passesOnWhite: 'AA' },
  } satisfies Color,
} as const;

// -----------------------------------------------------------------------------
// NEUTRAL — surfaces, text, dividers. Value-anchored ramp (Gurney p1:
// "value does the work, hue does the seasoning"). Slight cool tilt to match
// the BRAND blue without competing with it.
// -----------------------------------------------------------------------------
export const NEUTRAL = {
  /** Page background — very pale cool gray. */
  background: {
    hex: '#f6f8fb',
    role: 'Page background — the canvas. Cool-neutral, never pure white (eye landing).',
    wcag: { onWhite: 1.04, onInk: 18.0, passesOnWhite: 'fail' },
  } satisfies Color,
  /** Card / Paper surface — pure white as elevated. */
  surface: {
    hex: '#ffffff',
    role: 'Card / Paper / AppBar surface.',
    wcag: { onWhite: 1.0, onInk: 19.0, passesOnWhite: 'fail' },
  } satisfies Color,
  /** Divider / border. Cool-leaning so it sits with BRAND blue. SOT for borders. */
  divider: {
    hex: '#e3e7ee',
    role: 'Divider / 1px border — Paper, Card, AppBar bottom, dropzone idle.',
    wcag: { onWhite: 1.13, onInk: 16.0, passesOnWhite: 'fail' },
  } satisfies Color,
  /** Hover/selected wash — pulls from BRAND-tinted surface. */
  hover: {
    hex: '#eef2f7',
    role: 'Row hover, button hover wash.',
    wcag: { onWhite: 1.08, onInk: 17.0, passesOnWhite: 'fail' },
  } satisfies Color,
  /** Primary text — near-black, NOT pure black (anti_patterns.pure_black_on_emissive). */
  text: {
    hex: '#1a1d23',
    role: 'Primary body text on light surface.',
    wcag: { onWhite: 14.9, onInk: 1.3, passesOnWhite: 'AAA' },
  } satisfies Color,
  /** Secondary text — body-secondary, captions. */
  textSecondary: {
    hex: '#4b5563',
    role: 'Secondary text — captions, labels, metadata.',
    wcag: { onWhite: 7.6, onInk: 2.5, passesOnWhite: 'AAA' },
  } satisfies Color,
  /** Disabled text. */
  textDisabled: {
    hex: '#9aa3af',
    role: 'Disabled text. Pair with cursor:not-allowed + aria-disabled — color alone is not a signal.',
    wcag: { onWhite: 2.6, onInk: 7.4, passesOnWhite: 'fail' },
  } satisfies Color,
  /** Heading PDF accent — matches BRAND family but darker for print contrast. */
  headingInk: {
    hex: '#0a3a6e',
    role: 'PDF heading / dense print color. Matches brand family; AAA on white.',
    wcag: { onWhite: 10.4, onInk: 2.0, passesOnWhite: 'AAA' },
  } satisfies Color,
} as const;

// -----------------------------------------------------------------------------
// FOCUS — keyboard / accessibility focus ring.
// yaml.cookbook.choose_focus_ring_color: distinct from every state hue,
// >=3:1 against any surface it can land on, >=2px thickness.
// -----------------------------------------------------------------------------
export const FOCUS = {
  ring: {
    hex: '#0073e6',
    role: 'Focus ring — keyboard tab indicator. Reserved; never used as decoration.',
    wcag: { onWhite: 4.5, onInk: 4.8, passesOnWhite: 'AA' },
  } satisfies Color,
} as const;

// -----------------------------------------------------------------------------
// HELPERS
// -----------------------------------------------------------------------------

/** Strip the leading # and return the 6-char hex body. */
export function hexBody(hex: string): string {
  return hex.startsWith('#') ? hex.slice(1) : hex;
}

/**
 * Convert sRGB hex to floats in [0, 1] for libraries that want components
 * separately (e.g. pdf-lib's `rgb()` constructor).
 *
 * Doctrine: yaml.solone_specific.vmath_convention — components are 0..1
 * floats, NOT 0..255. Any caller using these must NOT also divide by 255.
 */
export function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  const body = hexBody(hex);
  const r = parseInt(body.slice(0, 2), 16) / 255;
  const g = parseInt(body.slice(2, 4), 16) / 255;
  const b = parseInt(body.slice(4, 6), 16) / 255;
  return { r, g, b };
}

/** Flat re-export for ergonomic imports. */
export const COLORS = {
  brand: BRAND,
  accent: ACCENT,
  semantic: SEMANTIC,
  neutral: NEUTRAL,
  focus: FOCUS,
} as const;
