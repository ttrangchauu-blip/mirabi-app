type Length = number | `${number}%`;

/**
 * A `transformOrigin` that holds on a phone. Never build the string form from numbers that may have decimals:
 * React Native reads a string origin with a pattern that knows no decimal point, so '90.95% 93.5%' becomes
 * '95238095238095% 5%', and turning a view by one degree around a point that far away throws it off the screen.
 * The web reads the string as CSS and gets it right, so this shows only on a device (2026-11-06: the curtains and the
 * flowers of Nhà của Pet were missing in the APK). The array form is passed through as it is, on the phone and the web.
 * A number is points; a string ending in % is a share of the view.
 */
export const origin = (x: Length, y: Length): [Length, Length, number] => [x, y, 0];

/** The same, from shares of the view in percent: `pctOrigin(40.47, 84)` for '40.47% 84%'. */
export const pctOrigin = (x: number, y: number) => origin(`${x}%`, `${y}%`);
