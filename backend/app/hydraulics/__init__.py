"""EPANET-backed hydraulics for PipeLab (see model.py for the mapping)."""
from __future__ import annotations

import math

from .model import G, PSI_TO_M, build
from .solve import solve, to_psi, velocity

LPM = 60000  # m3/s -> L/min


def simulate_hydraulics(components: list[dict], connections: list[dict], source_pressure: float) -> dict:
    """Solved pressure, flow, velocity and headloss for every part, plus the open ports that discharge.

    Returns {'parts': {id: {...}}, 'discharges': [...], 'summary': {...}}. Pressures are
    in psi at each part's upstream port, flows in L/min, velocities in m/s.
    """
    from ..simulation import port_world_position

    net = build(components, connections, source_pressure)
    sol = solve(net)
    links = {l.component_id: l for l in net.links if l.start not in net.reservoirs}
    tank_links: dict[str, list] = {}
    for l in net.links:
        if l.start in net.reservoirs:
            tank_links.setdefault(l.component_id, []).append(l)

    def node_pressure(node: str) -> float:
        if node in net.reservoirs:
            return max(0.0, float(source_pressure))
        return max(0.0, to_psi(sol.pressure.get(node, 0.0)))

    parts: dict[str, dict] = {}
    for c in components:
        cid = c['id']
        result = {'pressure': 0.0, 'flow': 0.0, 'velocity': 0.0, 'headloss': 0.0, 'direction': 0,
                  'connected': cid in net.reachable}
        if cid not in net.reachable:
            parts[cid] = result
            continue
        if c['type'] == 'tank':
            q = sum(sol.flow.get(l.name, 0.0) for l in tank_links.get(cid, []))
            bore = tank_links[cid][0].diameter if tank_links.get(cid) else .025
            result.update(pressure=max(0.0, float(source_pressure)), flow=abs(q) * LPM,
                          velocity=velocity(q, bore), direction=1 if q > 1e-9 else 0)
        elif cid in links and not links[cid].closed:
            link = links[cid]
            q = sol.flow.get(link.name, 0.0)
            upstream = link.start if q >= 0 else link.end
            result.update(pressure=node_pressure(upstream), flow=abs(q) * LPM,
                          velocity=velocity(q, link.diameter),
                          headloss=abs(to_psi(sol.head.get(link.start, 0) - sol.head.get(link.end, 0))),
                          direction=0 if abs(q) < 1e-9 else (1 if q > 0 else -1))
        else:
            nodes = [n for n in net.component_nodes.get(cid, []) if n in net.nodes or n in net.reservoirs]
            result['pressure'] = max((node_pressure(n) for n in nodes), default=0.0)
        if c['type'] == 'tap':
            outlet = net.port_node.get((cid, c['ports'][1].get('id'))) if len(c.get('ports', [])) > 1 else None
            if outlet in sol.emitter_flow:
                result['flow'] = max(0.0, sol.emitter_flow[outlet]) * LPM
        parts[cid] = result

    by_id = {c['id']: c for c in components}
    discharges = []
    for cid, port_id, kind in net.open_ports:
        node = net.port_node[(cid, port_id)]
        q = sol.emitter_flow.get(node, 0.0)
        p_m = sol.pressure.get(node, 0.0)
        if q <= 1e-7 or p_m <= .01:
            continue
        port = next(p for p in by_id[cid]['ports'] if p.get('id') == port_id)
        discharges.append({
            'component_id': cid, 'port_id': port_id, 'kind': kind,
            'position': port_world_position(by_id[cid], port),
            'pressure': to_psi(p_m), 'flow': q * LPM,
            # Torricelli: the jet leaves at sqrt(2 g h).
            'jet_speed': math.sqrt(2 * G * p_m),
        })
    summary = {
        'solver': 'epanet',
        'source_flow': sol.source_flow * LPM,
        'discharge_flow': sum(max(0.0, q) for q in sol.emitter_flow.values()) * LPM,
        'mass_balance_residual': sol.mass_balance_residual * LPM,
        'junctions': len(net.nodes), 'links': len(net.links),
    }
    return {'parts': parts, 'discharges': discharges, 'summary': summary}


__all__ = ['simulate_hydraulics', 'PSI_TO_M']
