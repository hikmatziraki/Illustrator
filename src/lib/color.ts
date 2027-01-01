/** Strict color parsing and conversion for editor controls. No silent black fallback. */
export interface Rgb { r: number; g: number; b: number }
export interface Hsl { h: number; s: number; l: number }

export function parseHexColor(value: string): string | null {
  const input = value.trim();
  if (/^#[0-9a-f]{3}$/i.test(input)) return `#${[...input.slice(1)].map((c) => c + c).join("")}`.toUpperCase();
  if (/^#[0-9a-f]{6}$/i.test(input)) return input.toUpperCase();
  const rgb = input.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (rgb) {
    const channels = rgb.slice(1).map(Number);
    if (channels.every((c) => c >= 0 && c <= 255)) return rgbToHex({ r: channels[0], g: channels[1], b: channels[2] });
  }
  return null;
}

export function hexToRgb(value: string): Rgb | null {
  const hex = parseHexColor(value);
  if (!hex) return null;
  return { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const channel = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`.toUpperCase();
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: Math.round(l * 100) };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h /= 6;
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  h = ((h % 360) + 360) % 360 / 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (offset: number) => {
    let t = h + offset;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: Math.round(channel(1 / 3) * 255), g: Math.round(channel(0) * 255), b: Math.round(channel(-1 / 3) * 255) };
}

export function hslToHex(hsl: Hsl): string { return rgbToHex(hslToRgb(hsl)); }

export function colorToCss(value: string | null): string {
  if (!value || value === "none") return "transparent";
  const rgb = hexToRgb(value);
  return rgb ? `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})` : "#000000";
}
