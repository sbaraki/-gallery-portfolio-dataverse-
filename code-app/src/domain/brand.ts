/** The museum's brand palette (the org colour deck), in one place. Fluent stays the app's backbone: these colours
 *  carry identity, finished-and-neutral chart marks, site colours and the records that leave the app; never state.
 *  Contrast on white: red 5.2:1 and black ~14:1 (text-safe); warm grey 4.25:1 (graphics only); indigo 7.1:1;
 *  green 3.2:1 and gold 2.0:1 (fills only); lime 1.5:1 (fill under dark text only). */
export const BRAND = {
  red: "#D22630",       // Pantone 1795: the mammoth, the record's rule and labels. Identity only, never "risk".
  black: "#2C2A29",     // Pantone Process Black: body text on records.
  warmGrey: "#857874",  // Pantone 409: finished phases on the chart.
  gold: "#C5B783",      // Pantone 4525
  indigo: "#595478",    // Pantone 5275
  green: "#00A376",     // Pantone 2242
  lime: "#D2D755"       // Pantone 584
} as const;

/** One-click site colours. Red is left out (a red dot by a site reads as risk) and lime too (it vanishes on white). */
export const SITE_COLOURS: { name: string; hex: string }[] = [
  { name: "Indigo", hex: BRAND.indigo },
  { name: "Green", hex: BRAND.green },
  { name: "Gold", hex: BRAND.gold },
  { name: "Warm grey", hex: BRAND.warmGrey },
  { name: "Black", hex: BRAND.black }
];
export const DEFAULT_SITE_COLOUR = BRAND.indigo;
