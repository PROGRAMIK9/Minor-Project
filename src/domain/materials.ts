import shared from '../../shared/catalog.json';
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
  /** Hazen-Williams roughness coefficient (new pipe), for the hydraulic solver. */
  hazenWilliamsC: number;
}

export const MATERIALS: MaterialPreset[] = shared.materials;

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

export const VARIANTS: SizeVariant[] = shared.sizes;

/** Older projects stored 0.25 (a scene unit, not metres): treat as DN25. */
export const normalizedDiameter = (d: number) => (d > .1 || d <= 0 ? .025 : d);

export const variantFor = (diameter: number) => {
  const d = normalizedDiameter(diameter);
  return VARIANTS.reduce((best, v) =>
    Math.abs(v.diameter - d) < Math.abs(best.diameter - d) ? v : best);
};

/** Components whose size can be configured (the tank is a fixed vessel). */
export const hasVariants = (c: Pick<ComponentEntity, 'type'>) => c.type !== 'tank';

const REF = shared.referenceDiameter; // DN25 reference bore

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
