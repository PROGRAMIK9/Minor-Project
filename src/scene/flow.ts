import { sealedConnections } from "../domain/placement";
import type { ComponentEntity, Connection } from "../domain/types";

/**
 * The port where water enters each part. Walks outward from the source like the
 * simulation does: a closed valve or tap gets pressure but passes nothing on,
 * and a burst part loses all its water.
 */
export function waterEntries(components: ComponentEntity[], connections: Connection[]) {
  const sealed = sealedConnections(components, connections);
  const byId = new Map(components.map((c) => [c.id, c]));
  const source = components.find((c) => c.type === "tank") ?? components[0];
  const entries = new Map<string, string | null>();
  if (!source) return entries;
  entries.set(source.id, null);
  const queue = [source.id];
  for (let id = queue.shift(); id; id = queue.shift()) {
    const part = byId.get(id)!;
    if (part.burst || ((part.type === "valve" || part.type === "tap") && !part.open)) continue;
    for (const edge of sealed) {
      const next = edge.fromComponent === id
        ? { id: edge.toComponent, port: edge.toPort }
        : edge.toComponent === id
        ? { id: edge.fromComponent, port: edge.fromPort }
        : null;
      if (!next || entries.has(next.id) || !byId.has(next.id)) continue;
      entries.set(next.id, next.port);
      queue.push(next.id);
    }
  }
  return entries;
}
