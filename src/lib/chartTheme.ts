/**
 * Chart colours. SVG presentation attributes cannot reliably read CSS variables, so the
 * values from `src/styles/index.css` are mirrored here — keep the two in sync.
 *
 * The status trio was checked with the dataviz palette validator (lightness band, chroma,
 * contrast ≥ 3:1 on the surface). Its colour-blind separation is in the "needs a second
 * encoding" band, so every chart using it must also ship a legend, tooltips and a table view.
 */
export const chartTheme = {
  surface: '#ffffff',
  grid: '#e4e8f0',
  axis: '#667085',
  text: '#172033',
  primary: '#3554a5',
  status: {
    good: '#16845b',
    warning: '#b7791f',
    critical: '#c43d4b',
    neutral: '#8791a5',
  },
} as const;
