import * as THREE from 'three';
import type { ComponentType, ComponentEntity, Connection, PortDefinition, Vec3 } from './types';
import { catalog } from './catalog';

export type PlacementSnap = {
  position: Vec3;
  rotation3: Vec3;
  connection?: Omit<Connection, 'id'>;
  /** When snapping onto an occupied port, the new part is spliced into that edge. */
  splice?: { edgeId: string; newPortId: string; otherComponent: string; otherPort: string };
  /** World position of the port being snapped to (for preview highlighting). */
  target?: Vec3;
};

/** Where the user is pointing: a camera ray (3D scene) or a plain point (2D editor / align). */
export type PlacementProbe =
  | { kind: 'point'; point: Vec3 }
  | { kind: 'ray'; origin: Vec3; direction: Vec3; point: Vec3 };

/** A tap's outlet is a spout: water leaves there, nothing may connect to it. */
export const isConnectablePort = (type: ComponentType, portId: string) =>
  !(type === 'tap' && portId === 'outlet');

const toEuler = (rotation: number | Vec3) =>
  new THREE.Euler(...(Array.isArray(rotation) ? rotation : [0, rotation, 0]) as Vec3);

export const componentEuler = (c: ComponentEntity) => toEuler(c.rotation3 ?? [0, c.rotation, 0]);

export const worldPort = (c: ComponentEntity, port: PortDefinition) =>
  new THREE.Vector3(...c.position).add(new THREE.Vector3(...port.position).applyEuler(componentEuler(c)));

/** Outward direction of a port in the component's local frame. */
export function portDirection(type: ComponentType, port: PortDefinition) {
  // Tank ports sit on top of the cylinder and face upwards; stored vectors are unreliable.
  if (type === 'tank') return new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3(...port.vector);
  if (v.lengthSq() < 1e-6) v.set(...port.position);
  return v.lengthSq() < 1e-6 ? new THREE.Vector3(1, 0, 0) : v.normalize();
}

/** Rotation (applied after `base`) that turns local direction `from` to point along world `to`. */
function orientTo(base: THREE.Quaternion, from: THREE.Vector3, to: THREE.Vector3) {
  const current = from.clone().applyQuaternion(base).normalize();
  const goal = to.clone().normalize();
  let turn: THREE.Quaternion;
  if (Math.abs(current.y) < 1e-3 && Math.abs(goal.y) < 1e-3) {
    // Both horizontal: spin around the vertical axis so parts never end up upside down.
    const angle = Math.atan2(current.z, current.x) - Math.atan2(goal.z, goal.x);
    turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);
  } else {
    turn = new THREE.Quaternion().setFromUnitVectors(current, goal);
  }
  return turn.multiply(base);
}

const snapEuler = (q: THREE.Quaternion): Vec3 => {
  const e = new THREE.Euler().setFromQuaternion(q);
  const r = (n: number) => {
    const quarter = Math.round(n / (Math.PI / 2)) * (Math.PI / 2);
    return Math.abs(quarter - n) < 1e-4 ? quarter : n;
  };
  let [x, y, z] = [r(e.x), r(e.y), r(e.z)];
  // Rx(π)·Ry(y)·Rz(π) is just a yaw of π − y: prefer that cleaner form.
  const near = (a: number, b: number) => Math.abs(Math.abs(a) - b) < 1e-4;
  if (near(x, Math.PI) && near(z, Math.PI)) [x, y, z] = [0, Math.PI - y, 0];
  y = Math.atan2(Math.sin(y), Math.cos(y));
  return [r(x), r(y), r(z)];
};

/** Distance from the probe to a world point, measured the way the user perceives "closest". */
function probeDistance(probe: PlacementProbe, p: THREE.Vector3) {
  const point = new THREE.Vector3(...probe.point);
  if (probe.kind === 'point') return point.distanceTo(p);
  // Perpendicular distance to the mouse ray: what looks closest on screen wins,
  // with a small depth term so the front-most of two overlapping candidates wins.
  const ray = new THREE.Ray(new THREE.Vector3(...probe.origin), new THREE.Vector3(...probe.direction).normalize());
  const along = Math.max(0, p.clone().sub(ray.origin).dot(ray.direction));
  return ray.distanceToPoint(p) + Math.abs(along - point.distanceTo(ray.origin)) * .05;
}

/** Graph distance of every component from the nearest tank (source). */
export function depthFromSource(components: ComponentEntity[], connections: Connection[]) {
  const depth = new Map<string, number>();
  const queue = components.filter(c => c.type === 'tank').map(c => c.id);
  queue.forEach(id => depth.set(id, 0));
  while (queue.length) {
    const id = queue.shift()!;
    for (const edge of connections) {
      const other = edge.fromComponent === id ? edge.toComponent : edge.toComponent === id ? edge.fromComponent : null;
      if (other && !depth.has(other)) { depth.set(other, depth.get(id)! + 1); queue.push(other); }
    }
  }
  return depth;
}

/**
 * Find where a new component should go: the existing open port nearest to where
 * the user is pointing. The new part is rotated so its port faces that port, and
 * the new part's port is chosen so the part ends up closest to the pointer.
 * A port that is already used can still be targeted: the new part is then
 * inserted (spliced) between the two components that shared it.
 */
export function snapPlacement(
  type: ComponentType,
  probe: PlacementProbe | Vec3,
  rotation: number | Vec3,
  components: ComponentEntity[],
  connections: Connection[],
  maxDistance = 1.4,
  { autoOrient = true }: { autoOrient?: boolean } = {},
): PlacementSnap {
  const p: PlacementProbe = Array.isArray(probe) ? { kind: 'point', point: probe } : probe;
  const baseEuler = toEuler(rotation);
  const fallback: PlacementSnap = { position: p.point, rotation3: [baseEuler.x, baseEuler.y, baseEuler.z] };
  const definition = catalog.find(item => item.type === type);
  const ownPorts = (definition?.ports ?? []).filter(port => isConnectablePort(type, port.id));
  if (!ownPorts.length) return fallback;

  const edgeAt = new Map<string, Connection>();
  for (const c of connections) {
    edgeAt.set(`${c.fromComponent}:${c.fromPort}`, c);
    edgeAt.set(`${c.toComponent}:${c.toPort}`, c);
  }
  const depth = depthFromSource(components, connections);
  const canSplice = ownPorts.length >= 2;

  type Target = { component: ComponentEntity; port: PortDefinition; world: THREE.Vector3; score: number; edge?: Connection };
  const targets: Target[] = [];
  for (const component of components) {
    for (const port of component.ports) {
      if (!isConnectablePort(component.type, port.id)) continue;
      const edge = edgeAt.get(`${component.id}:${port.id}`);
      if (edge) {
        if (!canSplice) continue;
        // Splice from the upstream side only, so the source never gets pushed away.
        const mateId = edge.fromComponent === component.id ? edge.toComponent : edge.fromComponent;
        const mine = depth.get(component.id) ?? Infinity, mate = depth.get(mateId) ?? Infinity;
        if (mine > mate || (mine === mate && component.id > mateId)) continue;
      }
      const world = worldPort(component, port);
      // Open ports are preferred over inserting into an existing joint.
      const score = probeDistance(p, world) + (edge ? .35 : 0);
      if (score <= maxDistance + (edge ? .35 : 0)) targets.push({ component, port, world, score, edge });
    }
  }
  if (!targets.length) return fallback;
  targets.sort((a, b) => a.score - b.score);
  const target = targets[0];

  const outward = portDirection(target.component.type, target.port).applyEuler(componentEuler(target.component));
  const baseQuat = new THREE.Quaternion().setFromEuler(baseEuler);
  let best: { score: number; position: THREE.Vector3; quat: THREE.Quaternion; port: PortDefinition } | undefined;
  for (const port of ownPorts) {
    const quat = autoOrient
      ? orientTo(baseQuat, portDirection(type, port), outward.clone().negate())
      : baseQuat.clone();
    const position = target.world.clone().sub(new THREE.Vector3(...port.position).applyQuaternion(quat));
    const score = probeDistance(p, position);
    if (!best || score < best.score - 1e-6) best = { score, position, quat, port };
  }
  if (!best) return fallback;

  const result: PlacementSnap = {
    position: [best.position.x, best.position.y, best.position.z],
    rotation3: snapEuler(best.quat),
    target: [target.world.x, target.world.y, target.world.z],
    connection: {
      fromComponent: target.component.id,
      fromPort: target.port.id,
      toComponent: '__new__',
      toPort: best.port.id,
    },
  };
  if (target.edge) {
    const otherPort = ownPorts.find(port => port.id !== best!.port.id);
    if (!otherPort) return fallback;
    const edge = target.edge;
    const mateIsFrom = edge.fromComponent !== target.component.id;
    result.splice = {
      edgeId: edge.id,
      newPortId: otherPort.id,
      otherComponent: mateIsFrom ? edge.fromComponent : edge.toComponent,
      otherPort: mateIsFrom ? edge.fromPort : edge.toPort,
    };
  }
  return result;
}

/**
 * Translate every component reachable from `startId` (without passing through
 * `blocked`) so each connected port pair meets exactly.
 */
export function realignFrom(
  startId: string,
  components: ComponentEntity[],
  connections: Connection[],
  blocked: Set<string> = new Set(),
) {
  const byId = new Map(components.map(c => [c.id, c]));
  const visited = new Set([startId, ...blocked]);
  const queue = [startId];
  const moved = new Set<string>();
  while (queue.length) {
    const current = byId.get(queue.shift()!)!;
    for (const edge of connections) {
      const isFrom = edge.fromComponent === current.id;
      if (!isFrom && edge.toComponent !== current.id) continue;
      const neighborId = isFrom ? edge.toComponent : edge.fromComponent;
      if (visited.has(neighborId)) continue;
      const neighbor = byId.get(neighborId);
      const currentPort = current.ports.find(port => port.id === (isFrom ? edge.fromPort : edge.toPort));
      const neighborPort = neighbor?.ports.find(port => port.id === (isFrom ? edge.toPort : edge.fromPort));
      if (!neighbor || !currentPort || !neighborPort) continue;
      const position = worldPort(current, currentPort).sub(
        new THREE.Vector3(...neighborPort.position).applyEuler(componentEuler(neighbor)),
      );
      neighbor.position = [position.x, position.y, position.z];
      moved.add(neighbor.id);
      visited.add(neighborId);
      queue.push(neighborId);
    }
  }
  return moved;
}

/**
 * Fix connections that use a tap's spout. A part hooked onto the spout really
 * belongs between the tap and whatever fed it: rewire upstream → part → tap.
 * Returns the cleaned connection list plus what was removed/added.
 */
export function repairTapOutlets(
  components: ComponentEntity[],
  connections: Connection[],
  newId: () => string,
) {
  const byId = new Map(components.map(c => [c.id, c]));
  let next = [...connections];
  const removed: Connection[] = [];
  const added: Connection[] = [];
  const bad = next.filter(edge =>
    !isConnectablePort(byId.get(edge.fromComponent)?.type ?? 'pipe', edge.fromPort) ||
    !isConnectablePort(byId.get(edge.toComponent)?.type ?? 'pipe', edge.toPort));
  for (const edge of bad) {
    if (!next.includes(edge)) continue;
    next = next.filter(e => e !== edge);
    removed.push(edge);
    const tapIsFrom = !isConnectablePort(byId.get(edge.fromComponent)?.type ?? 'pipe', edge.fromPort);
    const tap = byId.get(tapIsFrom ? edge.fromComponent : edge.toComponent);
    const part = byId.get(tapIsFrom ? edge.toComponent : edge.fromComponent);
    if (!tap || !part || part.type === 'tap') continue;
    const used = (c: ComponentEntity, portId: string) =>
      next.some(e => (e.fromComponent === c.id && e.fromPort === portId) || (e.toComponent === c.id && e.toPort === portId));
    const partFree = part.ports.filter(port => isConnectablePort(part.type, port.id) && !used(part, port.id));
    const tapInlet = tap.ports.find(port => port.id === 'inlet');
    if (!tapInlet || !partFree.length) continue;
    const feed = next.find(e => (e.fromComponent === tap.id && e.fromPort === 'inlet') || (e.toComponent === tap.id && e.toPort === 'inlet'));
    if (feed && partFree.length >= 2) {
      // upstream → part → tap
      const upIsFrom = feed.fromComponent !== tap.id;
      const up = byId.get(upIsFrom ? feed.fromComponent : feed.toComponent)!;
      const upPortId = upIsFrom ? feed.fromPort : feed.toPort;
      const upWorld = worldPort(up, up.ports.find(port => port.id === upPortId)!);
      const [near, far] = [...partFree].sort((a, b) => worldPort(part, a).distanceTo(upWorld) - worldPort(part, b).distanceTo(upWorld));
      next = next.filter(e => e !== feed);
      removed.push(feed);
      const a = { id: newId(), fromComponent: up.id, fromPort: upPortId, toComponent: part.id, toPort: near.id };
      const b = { id: newId(), fromComponent: part.id, fromPort: far.id, toComponent: tap.id, toPort: 'inlet' };
      next.push(a, b);
      added.push(a, b);
    } else if (!feed) {
      const a = { id: newId(), fromComponent: part.id, fromPort: partFree[0].id, toComponent: tap.id, toPort: 'inlet' };
      next.push(a);
      added.push(a);
    }
  }
  return { connections: next, removed, added };
}
