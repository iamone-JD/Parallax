/**
 * Motor espectroscópico científicamente honesto (CODATA 2018 / NIST ASD).
 * - Para Hidrógeno (Z=1, e=1) e iones hidrogenoides (e=1, p. ej. He+, Li2+):
 *   aplica la fórmula analítica exacta E_n = -R_H * Z^2 / n^2, ΔE = hν, λ = hc / |ΔE|.
 * - Para átomos multielectrónicos (e > 1): utiliza líneas de emisión tabuladas NIST ASD
 *   claramente identificadas (NUNCA aplica indiscriminadamente la fórmula del hidrógeno).
 */

export const HC_EV_NM = 1239.841984;
export const RYDBERG_H_EV = 13.5984345;

/**
 * Clasifica una longitud de onda en nm entre UV, Visible e IR y asigna color físico aproximado.
 */
export function classifySpectrum(wavelengthNm) {
  const wl = Number(wavelengthNm);
  if (!Number.isFinite(wl) || wl <= 0) {
    return { region: 'none', regionLabel: 'Sin fotón', visible: false, colorHex: 0x00e5ff, cssColor: '#00E5FF' };
  }
  if (wl < 380) {
    return {
      region: 'UV',
      regionLabel: 'Ultravioleta (UV · no visible)',
      visible: false,
      colorHex: 0xa855f7,
      cssColor: '#a855f7',
    };
  }
  if (wl > 750) {
    return {
      region: 'IR',
      regionLabel: 'Infrarrojo (IR · no visible)',
      visible: false,
      colorHex: 0x991b1b,
      cssColor: '#dc2626',
    };
  }

  // Aproximación física estándar de longitud de onda visible (380-750 nm) a RGB
  let r = 0; let g = 0; let b = 0;
  if (wl < 440) { r = -(wl - 440) / (440 - 380); g = 0; b = 1; }
  else if (wl < 490) { r = 0; g = (wl - 440) / (490 - 440); b = 1; }
  else if (wl < 510) { r = 0; g = 1; b = -(wl - 510) / (510 - 490); }
  else if (wl < 580) { r = (wl - 510) / (580 - 510); g = 1; b = 0; }
  else if (wl < 645) { r = 1; g = -(wl - 645) / (645 - 580); b = 0; }
  else { r = 1; g = 0; b = 0; }

  const toByte = (v) => Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, v), 0.8) * 255)));
  const rb = toByte(r);
  const gb = toByte(g);
  const bb = toByte(b);
  const colorHex = (rb << 16) | (gb << 8) | bb;
  const cssColor = '#' + colorHex.toString(16).padStart(6, '0');
  return {
    region: 'Visible',
    regionLabel: 'Espectro Visible',
    visible: true,
    colorHex,
    cssColor,
  };
}

/**
 * Transición exacta para sistemas hidrogenoides de 1 electrón (H, He+, Li2+).
 * ΔE = |E_to - E_from|, λ = hc / |ΔE|.
 */
export function computeHydrogenicTransition(nFrom, nTo, z = 1) {
  if (!Number.isInteger(nFrom) || !Number.isInteger(nTo) || nFrom < 1 || nTo < 1 || nFrom === nTo) {
    return {
      valid: false,
      type: 'none',
      deltaEv: 0,
      wavelengthNm: null,
      series: null,
      modelLabel: 'Modelo analítico hidrogenoide',
      ...classifySpectrum(0),
    };
  }
  const zEff = Math.max(1, Number(z) || 1);
  const eFrom = -RYDBERG_H_EV * zEff * zEff / (nFrom * nFrom);
  const eTo = -RYDBERG_H_EV * zEff * zEff / (nTo * nTo);
  const deltaEv = Math.abs(eTo - eFrom);
  const wavelengthNm = Math.round((HC_EV_NM / deltaEv) * 10) / 10;
  const type = nTo < nFrom ? 'emission' : 'absorption';
  const lowN = Math.min(nFrom, nTo);
  const series = lowN === 1 ? 'Lyman' : (lowN === 2 ? 'Balmer' : (lowN === 3 ? 'Paschen' : `n=${lowN}`));
  const spec = classifySpectrum(wavelengthNm);

  return {
    valid: true,
    type,
    nFrom,
    nTo,
    z: zEff,
    deltaEv: Math.round(deltaEv * 1000) / 1000,
    wavelengthNm,
    series,
    label: `${series} (n=${nFrom}→${nTo})`,
    modelLabel: zEff === 1 ? 'Analítico exacto (Hidrógeno)' : `Analítico hidrogenoide (Z=${zEff}, 1 e⁻)`,
    ...spec,
  };
}

/**
 * Líneas de emisión experimentales prominentes tabuladas del NIST Atomic Spectra Database (ASD)
 * para átomos multielectrónicos neutros (evita usar la fórmula de Bohr del hidrógeno).
 */
export const NIST_MULTIELECTRON_LINES = {
  He: [
    { label: 'He I · D3 (3d→2p)', wavelengthNm: 587.6 },
    { label: 'He I · Azul (4d→2p)', wavelengthNm: 447.1 },
    { label: 'He I · Rojo (3s→2p)', wavelengthNm: 667.8 },
    { label: 'He I · UV resonancia', wavelengthNm: 58.4 },
  ],
  Li: [
    { label: 'Li I · Resonancia (2p→2s)', wavelengthNm: 670.8 },
    { label: 'Li I · Naranja (3d→2p)', wavelengthNm: 610.4 },
    { label: 'Li I · Azul (4d→2p)', wavelengthNm: 460.3 },
  ],
  C: [
    { label: 'C I · UV intenso (3s→2p)', wavelengthNm: 247.9 },
    { label: 'C I · IR cercano', wavelengthNm: 909.5 },
    { label: 'C II · Rojo (visible)', wavelengthNm: 657.8 },
  ],
  N: [
    { label: 'N I · IR cercano (3p→3s)', wavelengthNm: 746.8 },
    { label: 'N I · IR intenso', wavelengthNm: 868.0 },
    { label: 'N II · Cian-verde', wavelengthNm: 500.5 },
  ],
  O: [
    { label: 'O I · Triplete IR (3p→3s)', wavelengthNm: 777.4 },
    { label: 'O I · Naranja (4d→3p)', wavelengthNm: 615.8 },
    { label: 'O I · Verde auroral', wavelengthNm: 557.7 },
  ],
  Ne: [
    { label: 'Ne I · Rojo-naranja', wavelengthNm: 640.2 },
    { label: 'Ne I · Amarillo (3p→3s)', wavelengthNm: 585.2 },
    { label: 'Ne I · Rojo brillante', wavelengthNm: 614.3 },
  ],
  Na: [
    { label: 'Na I · Doblete D2 (3p→3s)', wavelengthNm: 589.0 },
    { label: 'Na I · Doblete D1 (3p→3s)', wavelengthNm: 589.6 },
    { label: 'Na I · IR (3d→3p)', wavelengthNm: 819.5 },
  ],
  Sc: [
    { label: 'Sc I · Violeta', wavelengthNm: 391.2 },
    { label: 'Sc I · Verde', wavelengthNm: 508.2 },
    { label: 'Sc I · Naranja', wavelengthNm: 630.6 },
  ],
};

/**
 * Devuelve las transiciones/líneas espectrales científicamente válidas para el estado atómico actual.
 */
export function getAvailableSpectralLines(atomicSummary) {
  if (!atomicSummary || atomicSummary.electrons === 0) {
    return {
      modelLabel: 'Sin electrones ligados (sin espectro electrónico)',
      lines: [],
    };
  }
  if (atomicSummary.electrons === 1) {
    const z = atomicSummary.z;
    const pairs = [
      [2, 1], // Lyman-alfa (UV)
      [3, 2], // Balmer H-alfa (656.3 nm en H)
      [4, 2], // Balmer H-beta (486.1 nm en H)
      [5, 2], // Balmer H-gamma (434.0 nm en H)
      [4, 3], // Paschen-alfa (IR 1875 nm en H)
    ];
    return {
      modelLabel: z === 1 ? 'Modelo analítico exacto (Hidrógeno · ΔE = hν)' : `Modelo analítico hidrogenoide (${atomicSummary.ionSymbol}, 1 e⁻)`,
      lines: pairs.map(([nFrom, nTo]) => computeHydrogenicTransition(nFrom, nTo, z)),
    };
  }

  const tab = NIST_MULTIELECTRON_LINES[atomicSummary.symbol] || NIST_MULTIELECTRON_LINES.He;
  const noteCharge = atomicSummary.charge === 0
    ? 'Líneas tabuladas NIST ASD (átomo multielectrónico neutro)'
    : `Referencia NIST ASD de ${atomicSummary.symbol} (aprox. didáctica para ${atomicSummary.ionSymbol})`;

  return {
    modelLabel: noteCharge,
    lines: tab.map((entry) => {
      const deltaEv = Math.round((HC_EV_NM / entry.wavelengthNm) * 1000) / 1000;
      const spec = classifySpectrum(entry.wavelengthNm);
      return {
        valid: true,
        type: 'emission',
        label: entry.label,
        wavelengthNm: entry.wavelengthNm,
        deltaEv,
        modelLabel: noteCharge,
        ...spec,
      };
    }),
  };
}
