from collections import deque
from math import cos, sin

def rotate_local(local, rotation) -> tuple[float, float, float]:
    """Rotate like three.js Euler order "XYZ": the matrix is Rx*Ry*Rz, so Z applies first."""
    x, y, z = local; rx, ry, rz = rotation
    x, y = x*cos(rz)-y*sin(rz), x*sin(rz)+y*cos(rz)
    x, z = x*cos(ry)+z*sin(ry), -x*sin(ry)+z*cos(ry)
    y, z = y*cos(rx)-z*sin(rx), y*sin(rx)+z*cos(rx)
    return x, y, z

def port_world_position(component: dict, port: dict) -> tuple[float, float, float]:
    position = component.get('position', [0, 0, 0]); local = port.get('position', [0, 0, 0])
    rotation = component.get('rotation3') or [0, component.get('rotation', 0), 0]
    x, y, z = rotate_local(local, rotation)
    return (position[0]+x, position[1]+y, position[2]+z)

MEET_DISTANCE = .2
FACING_LIMIT = -.9

def port_world_direction(component: dict, port: dict) -> tuple[float, float, float]:
    """Unit vector pointing out of a port. A tank's nozzle always opens upwards."""
    local = [0, 1, 0] if component.get('type') == 'tank' else port.get('vector') or [0, 0, 0]
    if sum(v*v for v in local) < 1e-6: local = port.get('position') or [0, 0, 0]
    size = sum(v*v for v in local)**.5
    local = [v/size for v in local] if size > 1e-3 else [1, 0, 0]
    return rotate_local(local, component.get('rotation3') or [0, component.get('rotation', 0), 0])

def connection_is_sealed(edge: dict, by_id: dict) -> bool:
    """Water only passes where two ports touch and face each other. Keep in step with src/domain/placement.ts."""
    a, b = by_id.get(edge.get('from_component')), by_id.get(edge.get('to_component'))
    if not a or not b: return False
    pa, pb = (next((p for p in c.get('ports', []) if p.get('id') == edge.get(key)), None) for c, key in ((a, 'from_port'), (b, 'to_port')))
    if not pa or not pb: return False
    wa, wb = port_world_position(a, pa), port_world_position(b, pb)
    if sum((x-y)**2 for x,y in zip(wa,wb))**.5 > MEET_DISTANCE: return False
    return sum(x*y for x,y in zip(port_world_direction(a, pa), port_world_direction(b, pb))) <= FACING_LIMIT

CAN_BURST = ('pipe', 'curved-pipe', 'valve')
# Middle of an elbow's bend; its own origin lies outside the pipe.
BODY_CENTER = {'curved-pipe': (-.151, 0, -.151)}

def run_simulation(components: list[dict], connections: list[dict], source_pressure: float, may_burst: bool = True) -> dict:
    """
    Deterministic graph propagation; deliberately independent of any rendering engine.
    An overloaded part bursts: the water leaves there and nothing beyond it gets any.
    A part that arrives with burst=True stays burst at any pressure.
    """
    by_id = {c['id']: c for c in components}
    adjacency: dict[str, list[str]] = {key: [] for key in by_id}
    valid_connections = []; broken_joints = 0
    for edge in connections:
        a, b = edge['from_component'], edge['to_component']
        if connection_is_sealed(edge, by_id):
            adjacency[a].append(b); adjacency[b].append(a)
            valid_connections.append(edge)
        elif a in by_id and b in by_id: broken_joints += 1
    source = next((c['id'] for c in components if c['type'] == 'tank'), components[0]['id'] if components else None)
    def pressure_at(c: dict, level: int) -> float:
        drop_per_hop = 2.0 if c['type'] in ('pipe', 'curved-pipe') else 1.0 if c['type'] == 'valve' else 0.5
        return max(0.0, source_pressure - (0 if c['type'] == 'tank' else level * drop_per_hop))
    burst = {c['id'] for c in components if c.get('burst') and c['type'] in CAN_BURST}
    levels: dict[str, int] = {}
    if source:
        queue = deque([source]); levels[source] = 0
        while queue:
            current = queue.popleft()
            component = by_id[current]
            if may_burst and component['type'] in CAN_BURST and pressure_at(component, levels[current]) > component.get('max_pressure', 70):
                burst.add(current)
            if current in burst: continue
            # A closed valve or tap remains pressurized on its inlet side, but
            # it isolates every component beyond its outlet from the source.
            if component['type'] in ('valve', 'tap') and not component.get('open', True):
                continue
            for neighbor in adjacency[current]:
                if neighbor not in levels:
                    levels[neighbor] = levels[current] + 1; queue.append(neighbor)
    output = []
    for c in components:
        connected = c['id'] in levels
        pressure = pressure_at(c, levels[c['id']]) if connected else 0
        fluid_factor = {'Fresh water': 1.0, 'Hard water': .72, 'Salt water': .42, 'Waste water': .55}.get(c.get('fluid', 'Fresh water'), .8)
        age_days = max(0, float(c.get('ageDays', 0)))
        pressure_ratio = pressure / max(1, float(c.get('max_pressure', 70)))
        health = max(0, min(100, 100 - age_days / 36.5 / fluid_factor - max(0, pressure_ratio - .55) * 38 / fluid_factor))
        life_days = max(0, round((health / 100) * 3650 * fluid_factor / max(1, pressure_ratio * 1.25)))
        status = 'failed' if c['id'] in burst or connected and (pressure > c.get('max_pressure', 70) or health < 12) else 'warning' if connected and (pressure > c.get('max_pressure', 70) * .82 or health < 35) else 'normal'
        flow = pressure / max(1, float(c.get('flow_resistance', 1))) * float(c.get('opening', 1)) if connected and c.get('open', True) and c['type'] != 'tank' else 0
        output.append({**c, 'pressure': pressure, 'flow': flow, 'status': status, 'burst': c['id'] in burst, 'health': round(health, 1), 'lifeDays': life_days})
    leaks = []
    used_ports = {(e['from_component'], e['from_port']) for e in valid_connections} | {(e['to_component'], e['to_port']) for e in valid_connections}
    for component in components:
        if component['id'] in burst or component['id'] not in levels or component['type'] not in ('pipe', 'curved-pipe', 'valve', 'tap') or not component.get('open', True): continue
        # An exposed port is only a water leak while there is pressure to drive
        # water through it. At zero source pressure it remains a disconnected
        # port, but must not create a leak diagnosis or a water jet.
        component_pressure = next((c['pressure'] for c in output if c['id'] == component['id']), 0)
        if component_pressure <= 0: continue
        if component['type'] == 'tap' and component.get('open', True):
            outlet = next((p for p in component.get('ports', []) if p.get('id') == 'outlet'), None)
            if outlet:
                leaks.append({'component_id': component['id'], 'port_id': outlet['id'], 'position': port_world_position(component, outlet), 'pressure': component_pressure, 'kind': 'outlet'})
        for port in component.get('ports', []):
            if (component['id'], port.get('id')) not in used_ports:
                if component['type'] == 'tap' and port.get('id') == 'outlet': continue
                leaks.append({'component_id': component['id'], 'port_id': port.get('id'), 'position': port_world_position(component, port), 'pressure': component_pressure, 'kind': 'leak'})
    for component in components:
        if component['id'] not in levels or component['id'] not in burst: continue
        pressure = next((c['pressure'] for c in output if c['id'] == component['id']), 0)
        if pressure > 0:
            center = port_world_position(component, {'position': BODY_CENTER.get(component['type'], (0, 0, 0))})
            leaks.append({'component_id': component['id'], 'port_id': 'body', 'position': center, 'pressure': pressure, 'kind': 'break', 'severity': pressure / max(1,float(component.get('max_pressure',70)))})
    broken = next((c for c in output if c['burst'] and c['id'] in levels), None) or next((c for c in output if c['burst']), None)
    failed = broken or next((c for c in output if c['status'] == 'failed'), None)
    weak = next((c for c in output if c.get('health', 100) < 35), None)
    # A tap's outlet releasing water is intended flow, not a leak.
    real_leaks = [leak for leak in leaks if leak.get('kind') != 'outlet']
    diagnosis = {'root_cause': failed or weak, 'secondary_effects': [c for c in output if c['type'] == 'tap' and c['id'] in levels] if (failed or weak) else [], 'message': f"{failed['name']} exceeds its safe operating limit." if failed else f"{weak['name']} has only {weak['health']}% health remaining." if weak else f'{broken_joints} joint(s) do not meet end to end.' if broken_joints else f'{len(real_leaks)} open pressurized port(s) are leaking.' if real_leaks else 'All connected components are within their pressure ratings.', 'recommendation': 'Replace with a higher-rated component and reduce source pressure.' if failed else f"Schedule replacement within {weak['lifeDays']} days; {weak.get('fluid','water')} is accelerating wear." if weak else 'Use Line up to join the parts; corners get an elbow.' if broken_joints else 'Connect or cap each open port.' if real_leaks else 'System operating within rated limits.'}
    if broken:
        overloaded = broken['pressure'] > broken.get('max_pressure', 70)
        # Joined to the network, but no longer reached by water.
        cut_off, seen = [broken['id']], {*levels, broken['id']}
        for current in cut_off:
            for neighbor in adjacency[current]:
                if neighbor not in seen: seen.add(neighbor); cut_off.append(neighbor)
        diagnosis['secondary_effects'] = [c for c in output if c['id'] in cut_off[1:]]
        diagnosis['message'] = f"{broken['name']} burst at {broken['pressure']:.0f} PSI. It holds {broken.get('max_pressure', 70):.0f} PSI." if overloaded else f"{broken['name']} stays burst at any pressure."
        diagnosis['recommendation'] = 'Lower the source pressure or choose a stronger material, then replace it.' if overloaded else 'Replace it to get the water flowing again.'
    return {'components': output, 'diagnostic': diagnosis, 'leaks': leaks}
