import type { ComponentEntity } from './types';

/**
 * Product-configurator data: material finishes (look + engineering rating)
 * and size variants (nominal diameter). Pure data + formulas, no Three.js.
 */

export interface MaterialPreset {
  name: string;
  /** PBR look used by the renderer (metal/rough workflow). */
  color: string;
  metalness: number;
  roughness: number;
  opacity: number;
  /** Rated pressure (PSI) for the reference size DN25. */
  basePressure: number;
}

export const MATERIALS: MaterialPreset[] = [
  { name: 'PVC', color: '#dfe6e3', metalness: 0, roughness: .55, opacity: 1, basePressure: 70 },
  { name: 'Copper', color: '#c27a4e', metalness: .95, roughness: .28, opacity: 1, basePressure: 200 },
  { name: 'Brass', color: '#d9b25a', metalness: .9, roughness: .3, opacity: 1, basePressure: 150 },
  { name: 'Steel', color: '#9aa7ab', metalness: .85, roughness: .38, opacity: 1, basePressure: 300 },
  { name: 'Chrome', color: '#e9f0f2', metalness: 1, roughness: .08, opacity: 1, basePressure: 120 },
  { name: 'Cast iron', color: '#4b4f52', metalness: .6, roughness: .75, opacity: 1, basePressure: 250 },
  { name: 'Glass', color: '#bfe8f2', metalness: 0, roughness: .05, opacity: .42, basePressure: 30 },
];

export const materialPreset = (name: string) =>
  MATERIALS.find(m => m.name.toLowerCase() === name.toLowerCase()) ?? MATERIALS[0];

export interface SizeVariant {
  key: string;
  label: string;
  /** Nominal bore in metres. */
  diameter: number;
  /** Visual cross-section scale relative to DN25 (sub-linear so small sizes stay visible). */
  scale: number;
}

export const VARIANTS: SizeVariant[] = [
  { key: 'DN15', label: 'DN15 · ½"', diameter: .015, scale: .72 },
  { key: 'DN20', label: 'DN20 · ¾"', diameter: .02, scale: .86 },
  { key: 'DN25', label: 'DN25 · 1"', diameter: .025, scale: 1 },
  { key: 'DN40', label: 'DN40 · 1½"', diameter: .04, scale: 1.24 },
  { key: 'DN50', label: 'DN50 · 2"', diameter: .05, scale: 1.4 },
];

/** Older projects stored 0.25 (a scene unit, not metres): treat as DN25. */
export const normalizedDiameter = (d: number) => (d > .1 || d <= 0 ? .025 : d);

export const variantFor = (diameter: number) => {
  const d = normalizedDiameter(diameter);
  return VARIANTS.reduce((best, v) =>
    Math.abs(v.diameter - d) < Math.abs(best.diameter - d) ? v : best);
};

/** Components whose size can be configured (the tank is a fixed vessel). */
export const hasVariants = (c: Pick<ComponentEntity, 'type'>) => c.type !== 'tank';

const REF = .025; // DN25 reference bore

/**
 * Barlow's formula: P = 2·S·t / D. With a fixed wall schedule (t constant)
 * and a given material strength S, the rating scales as 1/D.
 */
export const ratedPressure = (material: string, diameter: number) =>
  Math.round(materialPreset(material).basePressure * REF / normalizedDiameter(diameter));

/**
 * Hagen–Poiseuille: R = 8·μ·L / (π·r⁴). For the same length and fluid the
 * hydraulic resistance relative to DN25 is (D_ref / D)⁴.
 */
export const flowResistance = (diameter: number) =>
  Number(((REF / normalizedDiameter(diameter)) ** 4).toFixed(4));
