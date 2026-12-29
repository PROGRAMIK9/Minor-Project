import * as THREE from './vectors';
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
  // The tank's nozzle opens upwards; vectors stored by older projects are unreliable.
  if (type === 'tank') return new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3(...port.vector);
  if (v.lengthSq() < 1e-6) v.set(...port.position);
  return v.lengthSq() < 1e-6 ? new THREE.Vector3(1, 0, 0) : v.normalize();
}

/** Unit vector pointing out of a port, in the world. */
export const portOutward = (c: ComponentEntity, port: PortDefinition) =>
  portDirection(c.type, port).applyEuler(componentEuler(c));

const portOf = (c: ComponentEntity | undefined, id: string) => c?.ports.find(port => port.id === id);

/** Water only passes where two ports touch and face each other. Keep in step with backend/app/simulation.py. */
export const portsSeal = (a: ComponentEntity, pa: PortDefinition, b: ComponentEntity, pb: PortDefinition) =>
  worldPort(a, pa).distanceTo(worldPort(b, pb)) <= .2 && portOutward(a, pa).dot(portOutward(b, pb)) <= -.9;

export function isSealed(edge: Connection, a?: ComponentEntity, b?: ComponentEntity) {
  const pa = portOf(a, edge.fromPort), pb = portOf(b, edge.toPort);
  return Boolean(a && b && pa && pb && portsSeal(a, pa, b, pb));
}

export function sealedConnections(components: ComponentEntity[], connections: Connection[]) {
  const byId = new Map(components.map(c => [c.id, c]));
  return connections.filter(edge => isSealed(edge, byId.get(edge.fromComponent), byId.get(edge.toComponent)));
}

/** `part` turned as little as possible, and moved, so its port meets `outward` at `world`. */
export function attachPort(part: ComponentEntity, port: PortDefinition, world: THREE.Vector3, outward: THREE.Vector3): ComponentEntity {
  const base = new THREE.Quaternion().setFromEuler(componentEuler(part));
  const facing = portDirection(part.type, port).applyQuaternion(base).dot(outward) <= -.999;
  const quat = facing ? base : orientTo(base, portDirection(part.type, port), outward.clone().negate());
  const rotation3 = facing ? part.rotation3 ?? [0, part.rotation, 0] as Vec3 : snapEuler(quat);
  const p = world.clone().sub(new THREE.Vector3(...port.position).applyQuaternion(quat));
  return { ...part, position: [p.x, p.y, p.z], rotation: rotation3[1], rotation3 };
}

/** Where an elbow has to sit so `near` meets an end pointing along `up` and `far` meets one pointing along `down`. */
export function cornerPose(near: PortDefinition, far: PortDefinition, world: THREE.Vector3, up: THREE.Vector3, down: THREE.Vector3) {
  const goal = up.clone().negate(), exit = down.clone().negate();
  const first = new THREE.Quaternion().setFromUnitVectors(portDirection('curved-pipe', near), goal);
  const turned = portDirection('curved-pipe', far).applyQuaternion(first);
  const angle = Math.atan2(goal.dot(turned.clone().cross(exit)), turned.dot(exit));
  const quat = new THREE.Quaternion().setFromAxisAngle(goal, angle).multiply(first);
  const p = world.clone().sub(new THREE.Vector3(...near.position).applyQuaternion(quat));
  return { position: [p.x, p.y, p.z] as Vec3, rotation3: snapEuler(quat) };
}

/** True where two ends meet at a corner, so an elbow is missing between them. */
export const isCorner = (a: THREE.Vector3, b: THREE.Vector3) => Math.abs(a.dot(b)) < .35;

/** How near two ends must be to snap: in the scene, or as seen from the camera (about 35 pixels). */
const REACH = 1, SIGHT = .048, SIGHT_DEPTH = 4;
/** Joints of a snapped part that are at most this far apart are kept: their parts follow. */
const FOLLOW = 1.3;

type Pair = { mine: PortDefinition; other: ComponentEntity; port: PortDefinition; corner: boolean };

/**
 * The open end a dragged part should jump to. `eye` is the camera: an end that looks close counts,
 * even when it is a little nearer or farther away. Straight joints win over corners.
 */
function nearestEnd(part: ComponentEntity, components: ComponentEntity[], connections: Connection[], eye?: Vec3): Pair | null {
  const others = components.filter(c => c.id !== part.id);
  const used = new Set(sealedConnections(others, connections).flatMap(edgeEnds));
  let best: Pair | null = null, bestScore = Infinity;
  for (const mine of part.ports) {
    if (!isConnectablePort(part.type, mine.id)) continue;
    const from = worldPort(part, mine), out = portOutward(part, mine);
    for (const other of others) for (const port of other.ports) {
      if (!isConnectablePort(other.type, port.id) || used.has(`${other.id}:${port.id}`)) continue;
      const to = worldPort(other, port), distance = from.distanceTo(to);
      let score = distance <= REACH ? distance : Infinity;
      if (eye) {
        const origin = new THREE.Vector3(...eye), sight = from.clone().sub(origin);
        const away = sight.length();
        const ray = new THREE.Ray(origin, sight.normalize());
        const aside = ray.distanceToPoint(to), depth = Math.abs(to.distanceTo(origin) - away);
        if (aside <= SIGHT * away && depth <= SIGHT_DEPTH) score = Math.min(score, aside + depth * .15);
      }
      if (score === Infinity) continue;
      const outward = portOutward(other, port);
      // An elbow turns to fit; anything else keeps the way it lies and gets an elbow.
      const corner = part.type !== 'curved-pipe' && isCorner(out, outward);
      // A tank stays upright.
      if (part.type === 'tank' && !corner && out.dot(outward) > -.9) continue;
      if (corner) score += .15;
      if (score < bestScore) { best = { mine, other, port, corner }; bestScore = score; }
    }
  }
  return best;
}

const edgeEnds = (edge: Connection) => [`${edge.fromComponent}:${edge.fromPort}`, `${edge.toComponent}:${edge.toPort}`];
const samePose = (a: ComponentEntity, b: ComponentEntity) => {
  const turn = (c: ComponentEntity) => c.rotation3 ?? [0, c.rotation, 0];
  return a.position.every((v, i) => Math.abs(v - b.position[i]) < 1e-6) && turn(a).every((v, i) => Math.abs(v - turn(b)[i]) < 1e-6);
};

export type Rebuilt = {
  components: ComponentEntity[];
  connections: Connection[];
  /** What differs from the input, for saving. */
  elbows: ComponentEntity[];
  moved: ComponentEntity[];
  added: Connection[];
  removed: Connection[];
};

type Maker = {
  elbow: (pose: { position: Vec3; rotation3: Vec3 }, edge: Connection) => ComponentEntity;
  /** Id for half of a cornered joint, or for a new joint at the end named `half`. */
  id: (edge?: Connection, half?: string) => string;
};

function difference(before: { components: ComponentEntity[]; connections: Connection[] }, components: ComponentEntity[], connections: Connection[]): Rebuilt {
  const old = new Map(before.components.map(c => [c.id, c]));
  return {
    components, connections,
    elbows: components.filter(c => !old.has(c.id)),
    moved: components.filter(c => old.has(c.id) && !samePose(c, old.get(c.id)!)),
    added: connections.filter(edge => !before.connections.includes(edge)),
    removed: before.connections.filter(edge => !connections.includes(edge)),
  };
}

/** Joints whose ends touch at a right angle: water cannot pass until an elbow sits between them. */
export function corneredEdges(components: ComponentEntity[], connections: Connection[]) {
  const byId = new Map(components.map(c => [c.id, c]));
  return connections.filter(edge => {
    const a = byId.get(edge.fromComponent), b = byId.get(edge.toComponent);
    const pa = portOf(a, edge.fromPort), pb = portOf(b, edge.toPort);
    return Boolean(a && b && pa && pb && worldPort(a, pa).distanceTo(worldPort(b, pb)) <= .25 && isCorner(portOutward(a, pa), portOutward(b, pb)));
  });
}

/** Puts an elbow into every cornered joint. The side of `anchor` (or of the tank) stays; the other side moves along. */
export function insertElbows(components: ComponentEntity[], connections: Connection[], make: Maker, anchor?: string): Rebuilt {
  let parts = components.map(c => ({ ...c })), edges = connections;
  const [near, far] = catalog.find(item => item.type === 'curved-pipe')!.ports;
  for (const edge of corneredEdges(components, connections)) {
    const depth = depthFrom(anchor ? [anchor] : parts.filter(c => c.type === 'tank').map(c => c.id), edges);
    const forward = (depth.get(edge.fromComponent) ?? Infinity) <= (depth.get(edge.toComponent) ?? Infinity);
    const up = parts.find(c => c.id === (forward ? edge.fromComponent : edge.toComponent))!;
    const down = parts.find(c => c.id === (forward ? edge.toComponent : edge.fromComponent))!;
    const upPort = portOf(up, forward ? edge.fromPort : edge.toPort)!, downPort = portOf(down, forward ? edge.toPort : edge.fromPort)!;
    const elbow = make.elbow(cornerPose(near, far, worldPort(up, upPort), portOutward(up, upPort), portOutward(down, downPort)), edge);
    const halves: Connection[] = [
      { id: make.id(edge, 'a'), fromComponent: up.id, fromPort: upPort.id, toComponent: elbow.id, toPort: near.id },
      { id: make.id(edge, 'b'), fromComponent: elbow.id, fromPort: far.id, toComponent: down.id, toPort: downPort.id },
    ];
    // Only parts that are really joined move together.
    const holding = sealedConnections(parts, edges);
    parts = [...parts, elbow];
    realignFrom(elbow.id, parts, [...holding, ...halves], new Set([up.id]));
    edges = [...edges.filter(e => e !== edge), ...halves];
  }
  return difference({ components, connections }, parts, edges);
}

/**
 * What the network becomes when the dragged `part` is let go where it is now: it jumps to the end it
 * is near, gets an elbow at a corner, and joins every other end it then meets. Also used, unsaved, as
 * the preview during the drag. `target` is the end it jumped to.
 */
export function dropPart(part: ComponentEntity, components: ComponentEntity[], connections: Connection[], make: Maker, eye?: Vec3): Rebuilt & { target: Vec3 | null } {
  const pair = nearestEnd(part, components, connections, eye);
  const touches = (edge: Connection) => edge.fromComponent === part.id || edge.toComponent === part.id;
  let held = part, edges = connections;
  let parts = components.map(c => c.id === part.id ? held : { ...c });
  let target: Vec3 | null = null;
  if (pair) {
    const world = worldPort(pair.other, pair.port), outward = portOutward(pair.other, pair.port);
    target = [world.x, world.y, world.z];
    if (pair.corner) {
      const shift = world.clone().sub(worldPort(part, pair.mine));
      held = { ...part, position: [part.position[0] + shift.x, part.position[1] + shift.y, part.position[2] + shift.z] };
    } else held = attachPort(part, pair.mine, world, outward);
    const taken = new Set([`${pair.other.id}:${pair.port.id}`, `${part.id}:${pair.mine.id}`]);
    const same = edges.find(edge => edgeEnds(edge).every(end => taken.has(end)));
    if (!same) {
      edges = [
        ...edges.filter(edge => !edgeEnds(edge).some(end => taken.has(end))),
        { id: make.id(undefined, `${part.id}:${pair.mine.id}`), fromComponent: pair.other.id, fromPort: pair.port.id, toComponent: part.id, toPort: pair.mine.id },
      ];
    }
    parts = parts.map(c => c.id === part.id ? held : c);
    // Parts that were joined to this one and are still near come along.
    const byId = new Map(parts.map(c => [c.id, c]));
    const gap = (edge: Connection) => {
      const a = byId.get(edge.fromComponent), b = byId.get(edge.toComponent);
      const pa = portOf(a, edge.fromPort), pb = portOf(b, edge.toPort);
      return a && b && pa && pb ? worldPort(a, pa).distanceTo(worldPort(b, pb)) : Infinity;
    };
    const holding = sealedConnections(parts, edges.filter(edge => !touches(edge)));
    const facing = (edge: Connection) => {
      const a = byId.get(edge.fromComponent)!, b = byId.get(edge.toComponent)!;
      return !isCorner(portOutward(a, portOf(a, edge.fromPort)!), portOutward(b, portOf(b, edge.toPort)!));
    };
    const follow = edges.filter(edge => touches(edge) && gap(edge) <= FOLLOW && facing(edge) && !edgeEnds(edge).includes(`${part.id}:${pair.mine.id}`));
    realignFrom(part.id, parts, [...holding, ...follow], new Set([pair.other.id]));
  }
  // Join every free end that now meets another, straight or at a corner.
  const used = new Set(sealedConnections(parts, edges).flatMap(edgeEnds));
  const current = parts.find(c => c.id === part.id)!;
  for (const port of current.ports) {
    const mine = `${part.id}:${port.id}`;
    if (!isConnectablePort(current.type, port.id) || used.has(mine)) continue;
    for (const other of parts) {
      if (other.id === part.id) continue;
      const match = other.ports.find(p => isConnectablePort(other.type, p.id) && !used.has(`${other.id}:${p.id}`) &&
        (portsSeal(other, p, current, port) ||
          (worldPort(other, p).distanceTo(worldPort(current, port)) <= .25 && isCorner(portOutward(other, p), portOutward(current, port)))));
      if (!match) continue;
      const theirs = `${other.id}:${match.id}`;
      const known = edges.some(edge => edgeEnds(edge).includes(mine) && edgeEnds(edge).includes(theirs));
      if (!known) {
        edges = [
          ...edges.filter(edge => !edgeEnds(edge).some(end => end === mine || end === theirs)),
          { id: make.id(undefined, mine), fromComponent: other.id, fromPort: match.id, toComponent: part.id, toPort: port.id },
        ];
      }
      used.add(mine).add(theirs);
      break;
    }
  }
  const bent = corneredEdges(parts, edges).filter(touches);
  const rest = edges.filter(edge => !bent.includes(edge));
  const elbowed = insertElbows(parts, [...sealedConnections(parts, rest), ...bent], make, pair?.other.id);
  // Joints of this part that were pulled apart are gone; other people's open joints stay as they were.
  const kept = new Set(sealedConnections(elbowed.components, elbowed.connections));
  const next = [
    ...rest.filter(edge => kept.has(edge) || !touches(edge)),
    ...elbowed.added,
  ];
  return { ...difference({ components, connections }, elbowed.components, next), target };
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
export const depthFromSource = (components: ComponentEntity[], connections: Connection[]) =>
  depthFrom(components.filter(c => c.type === 'tank').map(c => c.id), connections);

function depthFrom(start: string[], connections: Connection[]) {
  const depth = new Map<string, number>();
  const queue = [...start];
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
    const mate = components.find(c => c.id === (mateIsFrom ? edge.fromComponent : edge.toComponent));
    const matePort = portOf(mate, mateIsFrom ? edge.fromPort : edge.toPort);
    if (type === 'curved-pipe' && mate && matePort && isCorner(outward, portOutward(mate, matePort))) {
      Object.assign(result, cornerPose(best.port, otherPort, target.world, outward, portOutward(mate, matePort)));
    }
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
 * Move, and turn where needed, every component reachable from `startId` (without passing through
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
      Object.assign(neighbor, attachPort(neighbor, neighborPort, worldPort(current, currentPort), portOutward(current, currentPort)));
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
