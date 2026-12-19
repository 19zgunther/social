/** Shared radix-2 FFT + Hann window helpers (no libraries). */

export const SHEET_FFT_SIZE = 4096;

/** Hann window: write windowed `input[0..n)` into `out`. */
export function applyHannWindow(input: Float32Array, out: Float32Array): void {
  const n = out.length;
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    out[i] = (input[i] ?? 0) * w;
  }
}

/**
 * In-place radix-2 Cooley–Tukey FFT.
 * `re` / `im` length must be a power of two.
 */
export function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

/** Window + FFT → one-sided magnitude spectrum (length fftSize/2). */
export function computeMagnitudeSpectrum(
  time: Float32Array,
  windowed: Float32Array,
  re: Float32Array,
  im: Float32Array,
  mag: Float32Array,
): void {
  const n = re.length;
  applyHannWindow(time, windowed);
  re.set(windowed);
  im.fill(0);
  fftRadix2(re, im);
  const half = n / 2;
  for (let k = 0; k < half; k++) {
    mag[k] = Math.hypot(re[k], im[k]) / n;
  }
}
