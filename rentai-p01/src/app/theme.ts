'use client';
import { createTheme } from '@mui/material/styles';
import { BRAND, ACCENT, SEMANTIC, NEUTRAL, FOCUS } from '@/lib/theme/colors';

// Theme is a CONSUMER of the SOT palette in lib/theme/colors.
// No hex literal lives here. New tints belong in colors.ts, not in this file.
// Doctrine: LLM_BRAIN/v1_0_principal_coloring_specialist_ict6.yaml
//   - decision_protocol.gate_1_grep
//   - color_in_ux.semantic_colors.rule (semantic stability)

const ON_COLOR = NEUTRAL.surface.hex; // text on saturated chips / buttons

export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: {
      main: BRAND.main.hex,
      dark: BRAND.dark.hex,
      light: BRAND.light.hex,
      contrastText: ON_COLOR,
    },
    // ACCENT is the "specialist" register — perceptually distinct from
    // SUCCESS so role-tags and status-chips never share a hue (resolves the
    // pre-SOT `secondary == success == #1f8a70` collision).
    secondary: {
      main: ACCENT.main.hex,
      dark: ACCENT.dark.hex,
      light: ACCENT.light.hex,
      contrastText: ON_COLOR,
    },
    success: { main: SEMANTIC.success.hex, contrastText: ON_COLOR },
    warning: { main: SEMANTIC.warning.hex, contrastText: ON_COLOR },
    error:   { main: SEMANTIC.error.hex,   contrastText: ON_COLOR },
    info:    { main: SEMANTIC.info.hex,    contrastText: ON_COLOR },
    background: {
      default: NEUTRAL.background.hex,
      paper: NEUTRAL.surface.hex,
    },
    divider: NEUTRAL.divider.hex,
    text: {
      primary: NEUTRAL.text.hex,
      secondary: NEUTRAL.textSecondary.hex,
      disabled: NEUTRAL.textDisabled.hex,
    },
    action: {
      hover: NEUTRAL.hover.hex,
    },
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily:
      '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    h5: { fontWeight: 600 },
    h6: { fontWeight: 600 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: { root: { border: `1px solid ${NEUTRAL.divider.hex}` } },
    },
    MuiCard: {
      defaultProps: { elevation: 0 },
      styleOverrides: { root: { border: `1px solid ${NEUTRAL.divider.hex}` } },
    },
    // WCAG 2.4.7 — visible keyboard focus indicator on every interactive
    // element. Replaces the browser default with a higher-contrast,
    // brand-anchored ring (yaml.cookbook.choose_focus_ring_color).
    MuiButtonBase: {
      styleOverrides: {
        root: {
          '&.Mui-focusVisible': {
            outline: `2px solid ${FOCUS.ring.hex}`,
            outlineOffset: 2,
          },
        },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
            borderColor: FOCUS.ring.hex,
            borderWidth: 2,
          },
        },
      },
    },
  },
});
