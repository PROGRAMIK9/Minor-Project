import shared from '../../shared/catalog.json';
import type { ComponentDefinition, ComponentType, PortDefinition, Vec3 } from './types';

/** Parts come from shared/catalog.json, the one definition every client reads. */
const toPort = (port: { id: string; position: number[] }): PortDefinition => {
  const position = port.position as Vec3;
  return {
    id: port.id,
    direction: 'bidirectional',
    position,
    vector: [Math.sign(position[0]), 0, Math.sign(position[2])],
    diameter: shared.portDiameter,
  };
};

export const catalog: ComponentDefinition[] = shared.parts.map(part => ({
  type: part.type as ComponentType,
  name: part.name,
  category: part.category,
  model: part.model,
  ports: part.ports.map(toPort),
  properties: part.properties,
}));

/** Default per-part pressure loss (psi) used by the simulator's least-loss path. */
export const defaultPressureLoss = (type: ComponentType) =>
  Number(catalog.find(c => c.type === type)?.properties.pressureLoss ?? 0);
