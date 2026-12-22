"""EPANET-backed hydraulics for PipeLab (see model.py for the mapping)."""
from __future__ import annotations

import math

from .model import G, PSI_TO_M, build
from .solve import solve, to_psi, velocity

LPM = 60000  # m3/s -> L/min
# EPANET keeps a tiny conductance in shut links (check valves, closed pipes);
# flows below this are numerical, not water.
NOISE = 1e-7  # m3/s, about 0.006 L/min


def clean(q: float) -> float:
    return 0.0 if abs(q) < NOISE else q


def simulate_hydraulics(components: list[dict], connections: list[dict], source_pressure: float,
                        fluid: str | None = None) -> dict:
    """Solved pressure, flow, velocity and headloss for every part, plus the open ports that discharge.

    Returns {'parts': {id: {...}}, 'discharges': [...], 'summary': {...}}. Pressures are
    in psi at each part's upstream port, flows in L/min, velocities in m/s.
    """
    from ..simulation import port_world_position

    net = build(components, connections, source_pressure, fluid)
    sol = solve(net)

    def speed(link, q: float) -> float:
        """Mean velocity: from the mass flow for gas (it expands), from the volume flow for liquids."""
        if link.name in sol.link_velocity:
            return sol.link_velocity[link.name]
        return velocity(q, link.diameter)
    links: dict[str, list] = {}
    for l in net.links:
        if l.start not in net.reservoirs:
            links.setdefault(l.component_id, []).append(l)
    tank_links: dict[str, list] = {}
    for l in net.links:
        if l.start in net.reservoirs:
            tank_links.setdefault(l.component_id, []).append(l)

    def node_pressure(node: str) -> float:
        if node in net.reservoirs:
            return max(0.0, float(source_pressure))
        return max(0.0, to_psi(sol.pressure.get(node, 0.0), net))

    parts: dict[str, dict] = {}
    for c in components:
        cid = c['id']
        result = {'pressure': 0.0, 'flow': 0.0, 'velocity': 0.0, 'headloss': 0.0, 'direction': 0,
                  'connected': cid in net.reachable}
        if cid not in net.reachable:
            parts[cid] = result
            continue
        if c['type'] == 'tank':
            q = clean(sum(sol.flow.get(l.name, 0.0) for l in tank_links.get(cid, [])))
            bore = tank_links[cid][0].diameter if tank_links.get(cid) else .025
            result.update(pressure=max(0.0, float(source_pressure)), flow=abs(q) * LPM,
                          velocity=velocity(q, bore), direction=1 if q > 1e-9 else 0)
        elif cid in links and len(links[cid]) > 1:
            # A tee: report the largest stub flow and the pressure at its centre.
            stubs = links[cid]
            flows = [clean(sol.flow.get(l.name, 0.0)) for l in stubs]
            biggest = max(range(len(stubs)), key=lambda i: abs(flows[i]))
            heads = [sol.head.get(n, 0.0) for l in stubs for n in (l.start, l.end)]
            result.update(pressure=node_pressure(stubs[0].end), flow=abs(flows[biggest]) * LPM,
                          velocity=speed(stubs[biggest], flows[biggest]),
                          headloss=to_psi(max(heads) - min(heads), net) if heads else 0.0)
        elif cid in links and not links[cid][0].closed:
            link = links[cid][0]
            q = clean(sol.flow.get(link.name, 0.0))
            upstream = link.start if q >= 0 else link.end
            result.update(pressure=node_pressure(upstream), flow=abs(q) * LPM,
                          velocity=speed(link, q),
                          headloss=abs(to_psi(sol.head.get(link.start, 0) - sol.head.get(link.end, 0), net)),
                          direction=0 if abs(q) < 1e-9 else (1 if q > 0 else -1))
        else:
            nodes = [n for n in net.component_nodes.get(cid, []) if n in net.nodes or n in net.reservoirs]
            result['pressure'] = max((node_pressure(n) for n in nodes), default=0.0)
        if c['type'] == 'tap':
            outlet = net.port_node.get((cid, c['ports'][1].get('id'))) if len(c.get('ports', [])) > 1 else None
            if outlet in sol.emitter_flow:
                result['flow'] = max(0.0, clean(sol.emitter_flow[outlet])) * LPM
        parts[cid] = result

    by_id = {c['id']: c for c in components}
    discharges = []
    for cid, port_id, kind in net.open_ports:
        node = net.port_node[(cid, port_id)]
        q = sol.emitter_flow.get(node, 0.0)
        p_m = sol.pressure.get(node, 0.0)
        if q <= NOISE or p_m <= .01:
            continue
        port = next(p for p in by_id[cid]['ports'] if p.get('id') == port_id)
        discharges.append({
            'component_id': cid, 'port_id': port_id, 'kind': kind,
            'position': port_world_position(by_id[cid], port),
            'pressure': to_psi(p_m, net), 'flow': q * LPM,
            # Liquids: Torricelli, sqrt(2 g h). Gas: sonic when choked, else the jet's mean speed.
            'jet_speed': sol.emitter_velocity.get(node, math.sqrt(2 * G * p_m)),
            'mass_flow': (sol.emitter_mass[node] if node in sol.emitter_mass
                          else q * float(net.fluid.get('density', 1000))) * 3600,  # kg/h
        })
    summary = {
        'solver': 'gas' if net.is_gas else 'epanet',
        'fluid': net.fluid['name'], 'phase': net.fluid['phase'],
        'source_flow': sol.source_flow * LPM,
        'discharge_flow': sum(max(0.0, q) for q in sol.emitter_flow.values()) * LPM,
        'mass_balance_residual': sol.mass_balance_residual * LPM,
        'junctions': len(net.nodes), 'links': len(net.links),
    }
    return {'parts': parts, 'discharges': discharges, 'summary': summary}


def export_inp(components: list[dict], connections: list[dict], source_pressure: float, title: str) -> str:
    """The network that /simulate solves, as an EPANET input file anyone can open in EPANET itself."""
    from .solve import to_inp

    return to_inp(build(components, connections, source_pressure), title)


__all__ = ['simulate_hydraulics', 'export_inp', 'PSI_TO_M']
