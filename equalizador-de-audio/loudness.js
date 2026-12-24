// Medição de sonoridade no padrão ITU-R BS.1770 (a base do LUFS usado por
// streaming, rádio e TV). Implementação própria e enxuta:
//  - filtro K-weighting (shelf de altas + passa-alta de 38 Hz)
//  - blocos de 400 ms com 75% de sobreposição (passo de 100 ms)
//  - gate absoluto em -70 LUFS e gate relativo em -10 LU
// Serve para igualar faixas entre si. Não é um medidor certificado.

const ABS_GATE_LUFS = -70;
const REL_GATE_LU = -10;

function kShelfCoeffs(fs) {
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  return {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
}

function kHighpassCoeffs(fs) {
  const f0 = 38.13547087602444;
  const Q = 0.5003270373238773;
  const K = Math.tan((Math.PI * f0) / fs);
  const a0 = 1 + K / Q + K * K;
  return {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
}

// Filtro biquad (Direct Form I), aplicado no próprio vetor.
function biquadInPlace(x, c) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const y = c.b0 * xi + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = xi;
    y2 = y1; y1 = y;
    x[i] = y;
  }
}

const toLufs = (meanSquare) => -0.691 + 10 * Math.log10(meanSquare);

/**
 * Mede a sonoridade de um AudioBuffer.
 * @returns {{ integrated: number, peakDb: number }}
 *   integrated: LUFS integrado (-Infinity se o trecho for silêncio)
 *   peakDb: pico de amostra em dBFS
 */
export function measureLoudness(audioBuffer) {
  const fs = audioBuffer.sampleRate;
  const nCh = audioBuffer.numberOfChannels;
  const segLen = Math.round(fs * 0.1); // 100 ms
  const segCount = Math.floor(audioBuffer.length / segLen);
  const segEnergy = new Float64Array(segCount); // soma dos canais, por segmento de 100 ms
  let peak = 0;

  for (let ch = 0; ch < nCh; ch++) {
    const src = audioBuffer.getChannelData(ch);
    const x = new Float64Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      x[i] = v;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
    biquadInPlace(x, kShelfCoeffs(fs));
    biquadInPlace(x, kHighpassCoeffs(fs));

    for (let s = 0; s < segCount; s++) {
      const start = s * segLen;
      let acc = 0;
      for (let i = start; i < start + segLen; i++) acc += x[i] * x[i];
      segEnergy[s] += acc / segLen;
    }
  }

  // Blocos de 400 ms = 4 segmentos, avançando 1 segmento (100 ms).
  const blocks = [];
  for (let s = 0; s + 4 <= segCount; s++) {
    blocks.push((segEnergy[s] + segEnergy[s + 1] + segEnergy[s + 2] + segEnergy[s + 3]) / 4);
  }

  const peakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;

  const absThreshold = Math.pow(10, (ABS_GATE_LUFS + 0.691) / 10);
  const aboveAbs = blocks.filter((ms) => ms > absThreshold);
  if (aboveAbs.length === 0) return { integrated: -Infinity, peakDb };

  const meanAbs = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length;
  const relThreshold = meanAbs * Math.pow(10, REL_GATE_LU / 10);
  const gated = aboveAbs.filter((ms) => ms > relThreshold);
  const meanGated = gated.reduce((a, b) => a + b, 0) / gated.length;

  return { integrated: toLufs(meanGated), peakDb };
}
