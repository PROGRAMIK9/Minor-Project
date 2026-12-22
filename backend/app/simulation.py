import heapq
import os
from math import cos, sin

from .catalog import default_pressure_loss


def port_world_position(component: dict, port: dict) -> tuple[float, float, float]:
    position = component.get('position', [0, 0, 0]); local = port.get('position', [0, 0, 0])
    rotation = component.get('rotation3') or [0, component.get('rotation', 0), 0]
    x, y, z = local; rx, ry, rz = rotation
    # Three.js Euler order 'XYZ' (the renderer's default) applies Z, then Y, then X.
    x, y = x*cos(rz)-y*sin(rz), x*sin(rz)+y*cos(rz)
    x, z = x*cos(ry)+z*sin(ry), -x*sin(ry)+z*cos(ry)
    y, z = y*cos(rx)-z*sin(rx), y*sin(rx)+z*cos(rx)
    return (position[0]+x, position[1]+y, position[2]+z)

def connection_is_aligned(edge: dict, by_id: dict) -> bool:
    a, b = by_id.get(edge.get('from_component')), by_id.get(edge.get('to_component'))
    if not a or not b: return False
    ports_a = {p.get('id'):p for p in a.get('ports', [])}; ports_b = {p.get('id'):p for p in b.get('ports', [])}
    pa, pb = ports_a.get(edge.get('from_port')), ports_b.get(edge.get('to_port'))
    if not pa or not pb: return False
    wa, wb = port_world_position(a, pa), port_world_position(b, pb)
    return sum((x-y)**2 for x,y in zip(wa,wb))**.5 <= .2

def _heuristic_state(components: list[dict], connections: list[dict], source_pressure: float) -> dict:
    """The original least-loss propagation, kept as an ablation (solver='heuristic')."""
    by_id = {c['id']: c for c in components}
    adjacency: dict[str, list[str]] = {key: [] for key in by_id}
    valid_connections = []
    for edge in connections:
        # A joint only carries water while its two ports meet; a part dragged
        # out of line leaves an open, leaking port instead.
        if connection_is_aligned(edge, by_id):
            a, b = edge['from_component'], edge['to_component']
            adjacency[a].append(b); adjacency[b].append(a)
            valid_connections.append(edge)
    source = next((c['id'] for c in components if c['type'] == 'tank'), components[0]['id'] if components else None)
    # Pressure lost between the source and each component's inlet: the sum of
    # the pressure_loss of every upstream part, along the path that loses least.
    upstream_loss: dict[str, float] = {}
    if source:
        frontier = [(0.0, source)]
        while frontier:
            loss, current = heapq.heappop(frontier)
            if current in upstream_loss: continue
            upstream_loss[current] = loss
            component = by_id[current]
            # A closed valve or tap remains pressurized on its inlet side, but
            # it isolates every component beyond its outlet from the source.
            if component['type'] in ('valve', 'tap') and not component.get('open', True):
                continue
            own_loss = 0.0 if component['type'] == 'tank' else max(0.0, float(component.get('pressure_loss', default_pressure_loss(component['type']))))
            for neighbor in adjacency[current]:
                if neighbor not in upstream_loss:
                    heapq.heappush(frontier, (loss + own_loss, neighbor))
    parts = {}
    for c in components:
        connected = c['id'] in upstream_loss
        pressure = max(0.0, source_pressure - upstream_loss[c['id']]) if connected else 0
        flow = pressure / max(1, float(c.get('flow_resistance', 1))) * float(c.get('opening', 1)) if connected and c.get('open', True) and c['type'] != 'tank' else 0
        parts[c['id']] = {'pressure': pressure, 'flow': flow, 'connected': connected}
    leaks = []
    used_ports = {(e['from_component'], e['from_port']) for e in valid_connections} | {(e['to_component'], e['to_port']) for e in valid_connections}
    for component in components:
        if component['id'] not in upstream_loss or not component.get('open', True): continue
        # An exposed port is only a water leak while there is pressure to drive
        # water through it. At zero source pressure it remains a disconnected
        # port, but must not create a leak diagnosis or a water jet.
        component_pressure = parts[component['id']]['pressure']
        if component_pressure <= 0: continue
        if component['type'] == 'tap' and component.get('open', True):
            outlet = next((p for p in component.get('ports', []) if p.get('id') == 'outlet'), None)
            if outlet:
                leaks.append({'component_id': component['id'], 'port_id': outlet['id'], 'position': port_world_position(component, outlet), 'pressure': component_pressure, 'kind': 'outlet'})
        for port in component.get('ports', []):
            if (component['id'], port.get('id')) not in used_ports:
                if component['type'] == 'tap' and port.get('id') == 'outlet': continue
                if component['type'] in ('pressure-gauge', 'cap'): continue
                leaks.append({'component_id': component['id'], 'port_id': port.get('id'), 'position': port_world_position(component, port), 'pressure': component_pressure, 'kind': 'leak'})
    return {'parts': parts, 'discharges': leaks, 'summary': {'solver': 'heuristic'}}


def _epanet_state(components: list[dict], connections: list[dict], source_pressure: float, fluid: str) -> dict:
    from .hydraulics import simulate_hydraulics
    return simulate_hydraulics(components, connections, source_pressure, fluid)


def network_fluid(components: list[dict], fluid: str | None = None) -> dict:
    """What the network carries: the explicit choice, else what its source tank holds, else fresh water."""
    from .catalog import fluid as lookup
    if fluid:
        return lookup(fluid)
    tank = next((c for c in components if c['type'] == 'tank'), None)
    return lookup((tank or {}).get('fluid') or (tank or {}).get('properties', {}).get('fluid'))


def _fluid_word(fluid: dict) -> str:
    return 'water' if fluid.get('group') == 'Water' else fluid['name'].lower() if fluid['name'] != 'LPG' else 'LPG'


def _limit_phrase(fluid: dict) -> str:
    return 'cold water' if fluid.get('group') == 'Water' else ('fuel gas' if fluid.get('phase') == 'gas' else 'oil lines')


def default_solver() -> str:
    return os.getenv('PIPELAB_SOLVER', 'epanet')


def run_simulation(components: list[dict], connections: list[dict], source_pressure: float,
                   solver: str | None = None, fluid: str | None = None) -> dict:
    """Solve the network, then rate every part against its limits and diagnose the root cause.

    solver='epanet' (default) solves mass and energy balance with EPANET 2.2;
    solver='heuristic' is the original least-loss propagation, kept for comparison.
    Neither depends on any rendering engine.
    """
    solver = solver or default_solver()
    carried = network_fluid(components, fluid)
    word = _fluid_word(carried)
    state = None
    if solver == 'epanet':
        try:
            state = _epanet_state(components, connections, source_pressure, carried['name'])
        except ImportError:
            state = None  # WNTR not installed: fall back so the editor keeps working
    if state is None:
        state = _heuristic_state(components, connections, source_pressure)
    limit = velocity_limit(carried)
    output = []
    for c in components:
        part = state['parts'][c['id']]
        connected, pressure = part['connected'], part['pressure']
        fluid_factor = float(carried.get('wearFactor', 1.0))
        age_days = max(0, float(c.get('ageDays', 0)))
        rating = float(c.get('max_pressure', 70))
        pressure_ratio = pressure / max(1, rating)
        health = max(0, min(100, 100 - age_days / 36.5 / fluid_factor - max(0, pressure_ratio - .55) * 38 / fluid_factor))
        life_days = max(0, round((health / 100) * 3650 * fluid_factor / max(1, pressure_ratio * 1.25)))
        speed = float(part.get('velocity', 0))
        reasons = []
        from .catalog import part as catalog_part
        material = str(c.get('material') or (catalog_part(c['type']) or {}).get('properties', {}).get('material', ''))
        unsuitable = carried.get('unsuitable', {}).get(material)
        if unsuitable:
            # Unsuitable as soon as it carries the fluid; a warning while it is still dry.
            reasons.append({'kind': 'material', 'level': 'failed' if connected else 'warning', 'text': unsuitable})
        if connected:
            if pressure > rating:
                reasons.append({'kind': 'pressure', 'level': 'failed', 'text': f'{pressure:.0f} psi exceeds its {rating:.0f} psi rating'})
            elif pressure > rating * .82:
                reasons.append({'kind': 'pressure', 'level': 'warning', 'text': f'{pressure:.0f} psi is within 18% of its {rating:.0f} psi rating'})
            if health < 12:
                reasons.append({'kind': 'health', 'level': 'failed', 'text': f'{health:.0f}% health left'})
            elif health < 35:
                reasons.append({'kind': 'health', 'level': 'warning', 'text': f'{health:.0f}% health left'})
            if c['type'] != 'tank' and speed > limit:
                reasons.append({'kind': 'velocity', 'level': 'warning', 'text': f'{word} moves at {speed:.1f} m/s, above the {limit:.1f} m/s limit for {_limit_phrase(carried)}'})
        status = 'failed' if any(r['level'] == 'failed' for r in reasons) else 'warning' if reasons else 'normal'
        output.append({**c, 'pressure': pressure, 'flow': part['flow'], 'velocity': speed,
                       'headloss': float(part.get('headloss', 0)), 'flowDirection': int(part.get('direction', 0)),
                       'status': status, 'statusReasons': reasons, 'health': round(health, 1), 'lifeDays': life_days})
    pressure_by_id = {c['id']: c['pressure'] for c in output}
    connected_ids = {cid for cid, part in state['parts'].items() if part['connected']}
    leaks = list(state['discharges'])
    for component in components:
        if component['id'] not in connected_ids or component['type'] not in ('pipe', 'curved-pipe', 'valve'):
            continue
        pressure = pressure_by_id[component['id']]
        if pressure > 0 and pressure >= float(component.get('max_pressure', 70)):
            center = component.get('position', [0, 0, 0])
            leaks.append({'component_id': component['id'], 'port_id': 'body', 'position': (center[0], center[1], center[2]), 'pressure': pressure, 'kind': 'break', 'severity': pressure / max(1,float(component.get('max_pressure',70)))})
    # An open tap discharging is normal operation, not a leak.
    escaping = [leak for leak in leaks if leak['kind'] != 'outlet']
    failed = next((c for c in output if c['status'] == 'failed'), None)
    weak = next((c for c in output if c.get('health', 100) < 35), None)
    fast = next((c for c in output if any(r['kind'] == 'velocity' for r in c['statusReasons'])), None)
    unsuited = next((c for c in output if c['id'] in connected_ids
                     and any(r['kind'] == 'material' for r in c['statusReasons'])), None)
    if escaping and carried.get('flammable'):
        # Safety first: an escaping flammable fluid outranks every other finding.
        rate = sum(float(l.get('mass_flow', 0)) for l in escaping)
        state_word = 'escaping' if carried.get('phase') == 'gas' else 'spilling'
        message = (f"{carried['name']} {state_word} at {rate:.1f} kg/h from {len(escaping)} open port(s). "
                   'It is flammable.')
        recommendation = 'Shut the supply, keep ignition sources away and ventilate, then cap or connect each open port.'
    elif unsuited:
        reason = next(r for r in unsuited['statusReasons'] if r['kind'] == 'material')
        message = f"{unsuited['name']}: {reason['text']}"
        recommendation = f"Replace it with a material rated for {carried['name'].lower() if carried['name'] != 'LPG' else 'LPG'}, such as steel or brass."
    elif failed:
        message, recommendation = f"{failed['name']} exceeds its safe operating limit.", 'Replace with a higher-rated component and reduce source pressure.'
    elif weak:
        message, recommendation = f"{weak['name']} has only {weak['health']}% health remaining.", f"Schedule replacement within {weak['lifeDays']} days; {carried['name'].lower()} is accelerating wear."
    elif escaping:
        message, recommendation = f'{len(escaping)} open pressurized port(s) are leaking.', 'Connect or cap each open port.'
    elif fast:
        message, recommendation = f"{word.capitalize() if word != 'LPG' else word} in {fast['name']} moves at {fast['velocity']:.1f} m/s, above the {limit:.1f} m/s limit for {_limit_phrase(carried)}.", 'Use a larger size or reduce source pressure to limit noise and erosion.'
    else:
        message, recommendation = 'All connected components are within their pressure ratings.', 'System operating within rated limits.'
    diagnosis = {'root_cause': unsuited or failed or weak, 'secondary_effects': [c for c in output if c['type'] == 'tap' and c['id'] in connected_ids] if (failed or weak) else [], 'message': message, 'recommendation': recommendation}
    return {'components': output, 'diagnostic': diagnosis, 'leaks': leaks, 'hydraulics': state['summary']}


def velocity_limit(fluid: dict | None = None) -> float:
    from .catalog import load
    if fluid and 'velocityLimit' in fluid:
        return float(fluid['velocityLimit'])
    return float(load().get('hydraulics', {}).get('velocityLimit', 2.4))
