"""Turn PipeLab's component-and-port graph into an EPANET network.

Every group of joined ports becomes one junction. Every part becomes one link
between its port junctions, with the part's real inside diameter, length,
Darcy-Weisbach roughness and minor-loss coefficient. Tanks become reservoirs.
Open taps and open, unjoined ports become emitters, so their discharge follows
the square root of the pressure that drives them. One scene unit is one metre.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from .. import catalog

G = 9.81
SEALED = {'pressure-gauge', 'cap'}
PSI_TO_M = 0.70307  # metres of water per psi
REFERENCE_DIAMETER = .025


def normalized_diameter(d: float | None) -> float:
    """Older projects stored 0.25 (a scene unit); treat anything implausible as DN25."""
    d = float(d or 0)
    return REFERENCE_DIAMETER if d > .1 or d <= 0 else d


def size_for(diameter: float | None) -> dict:
    d = normalized_diameter(diameter)
    return min(catalog.load()['sizes'], key=lambda s: abs(s['diameter'] - d))


def inner_diameter(material: str, diameter: float | None) -> float:
    family = catalog.material(material).get('family', 'plastic')
    return float(size_for(diameter)['innerDiameter'][family])


def wall_thickness(material: str, diameter: float | None) -> float:
    family = catalog.material(material).get('family', 'plastic')
    return float(size_for(diameter)['wall'][family])


def relative_density(fluid: dict) -> float:
    """Fresh water over this liquid's density: how many more metres of head a psi buys. 1 for gas (unused)."""
    if fluid.get('phase') == 'gas':
        return 1.0
    water = catalog.fluid('Fresh water')['density']
    return float(water) / float(fluid['density'])


def relative_viscosity(fluid: dict) -> float:
    """Kinematic viscosity over fresh water's, as EPANET's VISCOSITY option takes it."""
    water = catalog.fluid('Fresh water')
    nu = float(fluid['viscosity']) / float(fluid['density'])
    return nu / (float(water['viscosity']) / float(water['density']))


def constants() -> dict:
    return catalog.load()['hydraulics']


def ball_valve_k(opening: float) -> float | None:
    """K for a ball valve at a fractional opening; None when it is shut.

    Interpolates log(K) between the tabulated openings (fully open 0.05,
    1/3 closed 5.5, 2/3 closed 210) and extrapolates the last segment below.
    """
    opening = max(0.0, min(1.0, float(opening)))
    if opening <= 1e-3:
        return None
    table = sorted(constants()['ballValveK'])  # ascending opening
    for (x0, k0), (x1, k1) in zip(table, table[1:]):
        if x0 <= opening <= x1:
            t = (opening - x0) / (x1 - x0)
            return math.exp(math.log(k0) + t * (math.log(k1) - math.log(k0)))
    (x0, k0), (x1, k1) = table[0], table[1]
    slope = (math.log(k1) - math.log(k0)) / (x1 - x0)
    return min(1e5 - 1, math.exp(math.log(k0) + slope * (opening - x0)))


def tap_emitter_coefficient(opening: float) -> float:
    """Emitter coefficient (m3/s per m^0.5) that gives the rated faucet flow at its rated pressure."""
    c = constants()
    q = c['tapFlowLpm'] / 60000
    return q / math.sqrt(c['tapRatedPsi'] * PSI_TO_M) * max(0.0, min(1.0, float(opening)))


def orifice_emitter_coefficient(bore: float) -> float:
    """Q = Cd A sqrt(2 g h) for water escaping through an open port of this bore."""
    area = math.pi * bore ** 2 / 4
    return constants()['leakDischargeCoefficient'] * area * math.sqrt(2 * G)


@dataclass
class Link:
    name: str
    component_id: str
    start: str  # node at the component's first (inlet) port
    end: str
    length: float
    diameter: float
    roughness: float
    minor_loss: float
    closed: bool = False
    check: bool = False  # a check valve: flow only from start to end


@dataclass
class Network:
    """The solver's view of a project, before it is handed to EPANET."""
    nodes: dict[str, float] = field(default_factory=dict)          # node -> elevation (m)
    reservoirs: dict[str, float] = field(default_factory=dict)     # node -> head (m)
    links: list[Link] = field(default_factory=list)
    emitters: dict[str, float] = field(default_factory=dict)       # node -> coefficient
    port_node: dict[tuple[str, str], str] = field(default_factory=dict)
    open_ports: list[tuple[str, str, str]] = field(default_factory=list)  # (component, port, kind)
    reachable: set[str] = field(default_factory=set)               # components connected to a source
    component_nodes: dict[str, list[str]] = field(default_factory=dict)
    fluid: dict = field(default_factory=lambda: catalog.fluid(None))
    source_psi: float = 0.0

    @property
    def head_per_psi(self) -> float:
        """Metres of this fluid per psi. Heads are in metres of the fluid that fills the network."""
        return PSI_TO_M * relative_density(self.fluid)

    @property
    def is_gas(self) -> bool:
        return self.fluid.get('phase') == 'gas'


class _UnionFind:
    def __init__(self):
        self.parent: dict = {}

    def find(self, x):
        self.parent.setdefault(x, x)
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a, b):
        self.parent[self.find(a)] = self.find(b)


def _port_distance(component: dict, a: dict, b: dict) -> float:
    from ..simulation import port_world_position
    pa, pb = port_world_position(component, a), port_world_position(component, b)
    return math.dist(pa, pb)


def _length(component: dict, ports: list[dict]) -> float:
    unit = constants()['unitLength']
    if component['type'] == 'curved-pipe' and len(ports) >= 2:
        # A quarter bend: the arc through the two ports, not the chord.
        chord = _port_distance(component, ports[0], ports[1])
        return max(.05, unit * chord * math.pi / (2 * math.sqrt(2)))
    if len(ports) >= 2:
        return max(.05, unit * _port_distance(component, ports[0], ports[1]))
    return .1


def build(components: list[dict], connections: list[dict], source_pressure: float,
          fluid: str | dict | None = None) -> Network:
    from ..simulation import connection_is_aligned, port_world_position

    by_id = {c['id']: c for c in components}
    uf = _UnionFind()
    joined: set[tuple[str, str]] = set()
    adjacency: dict[str, set[str]] = {c['id']: set() for c in components}
    for edge in connections:
        if not connection_is_aligned(edge, by_id):
            continue
        a = (edge['from_component'], edge['from_port'])
        b = (edge['to_component'], edge['to_port'])
        uf.union(a, b)
        joined |= {a, b}

    net = Network(fluid=fluid if isinstance(fluid, dict) else catalog.fluid(fluid),
                  source_psi=max(0.0, float(source_pressure)))
    # One junction per group of joined ports, at the group's mean elevation.
    elevations: dict[str, list[float]] = {}
    for c in components:
        for port in c.get('ports', []):
            key = (c['id'], port.get('id'))
            root = uf.find(key)
            node = f"n:{root[0]}:{root[1]}"
            net.port_node[key] = node
            elevations.setdefault(node, []).append(port_world_position(c, port)[1])
            net.component_nodes.setdefault(c['id'], []).append(node)
    net.nodes = {n: sum(v) / len(v) for n, v in elevations.items()}

    # Which parts are hydraulically connected to a source, walking through open parts only.
    node_parts: dict[str, set[str]] = {}
    for (cid, _), node in net.port_node.items():
        node_parts.setdefault(node, set()).add(cid)
    passes = lambda c: not (c['type'] in ('valve', 'tap') and (not c.get('open', True) or float(c.get('opening', 1)) <= 1e-3))
    tanks = [c for c in components if c['type'] == 'tank']
    seen_nodes: set[str] = set()
    frontier = [net.port_node[(t['id'], p.get('id'))] for t in tanks for p in t.get('ports', [])]
    net.reachable = {t['id'] for t in tanks}
    while frontier:
        node = frontier.pop()
        if node in seen_nodes:
            continue
        seen_nodes.add(node)
        for cid in node_parts.get(node, ()):
            net.reachable.add(cid)
            c = by_id[cid]
            if c['type'] == 'tank' or not passes(c):
                continue
            frontier.extend(net.component_nodes[cid])
    live = seen_nodes

    for c in components:
        material = c.get('material') or (catalog.part(c['type']) or {}).get('properties', {}).get('material', 'PVC')
        props = (catalog.part(c['type']) or {}).get('properties', {})
        ports = c.get('ports', [])
        bore = inner_diameter(material, c.get('diameter'))
        roughness = float(catalog.material(material).get('absoluteRoughness', 1.5e-6))
        if c['type'] == 'tank':
            if c['id'] not in net.reachable:
                continue
            for port in ports:
                node = net.port_node[(c['id'], port.get('id'))]
                reservoir = f"r:{c['id']}:{port.get('id')}"
                net.reservoirs[reservoir] = net.nodes[node] + net.source_psi * net.head_per_psi
                net.links.append(Link(f"l:{c['id']}:{port.get('id')}", c['id'], reservoir, node, .1, bore,
                                      roughness, float(props.get('minorLoss', .5))))
            continue
        if c['type'] == 'tee' and len(ports) == 3:
            # A centre junction and three stubs: line flow crosses two run stubs
            # (K = 0.9 in all), branch flow a run stub and the branch stub (K = 2.0).
            line_k = float(props.get('minorLoss', .9))
            branch_k = float(props.get('branchLoss', 2.0))
            centre = f"t:{c['id']}"
            nodes = [net.port_node[(c['id'], port.get('id'))] for port in ports]
            if not any(n in live for n in nodes):
                continue
            net.nodes[centre] = float(c.get('position', [0, 0, 0])[1])
            for port, node in zip(ports, nodes):
                if node not in live:
                    continue
                k = branch_k - line_k / 2 if port.get('id') == 'branch' else line_k / 2
                net.links.append(Link(f"l:{c['id']}:{port.get('id')}", c['id'], node, centre,
                                      max(.05, _port_distance(c, port, {'position': [0, 0, 0]})),
                                      bore, roughness, k))
            continue
        if len(ports) < 2:
            continue
        start = net.port_node[(c['id'], ports[0].get('id'))]
        end = net.port_node[(c['id'], ports[1].get('id'))]
        if start not in live and end not in live:
            continue
        k = float(props.get('minorLoss', 0))
        closed = False
        if c['type'] == 'valve':
            vk = ball_valve_k(c.get('opening', 1)) if c.get('open', True) else None
            closed, k = vk is None, (vk or 0)
        tap_discharges = c['type'] == 'tap' and (c['id'], ports[1].get('id')) not in joined
        if c['type'] == 'tap' and not tap_discharges:
            # A tap feeding further pipework acts as an inline valve.
            closed = not c.get('open', True) or float(c.get('opening', 1)) <= 1e-3
        if start in live and end in live:
            net.links.append(Link(f"l:{c['id']}", c['id'], start, end, _length(c, ports), bore, roughness, k, closed,
                                  check=c['type'] == 'check-valve'))
        if tap_discharges and c.get('open', True) and end in live:
            net.emitters[end] = net.emitters.get(end, 0) + tap_emitter_coefficient(c.get('opening', 1))
            net.open_ports.append((c['id'], ports[1].get('id'), 'outlet'))

    # Open, unjoined ports on live nodes leak through an orifice the size of the bore.
    for c in components:
        material = c.get('material') or 'PVC'
        for i, port in enumerate(c.get('ports', [])):
            key = (c['id'], port.get('id'))
            node = net.port_node[key]
            if key in joined or node not in live:
                continue
            if c['type'] == 'tap' and i == 1:
                continue  # the tap's own outlet, handled above
            if c['type'] in SEALED:
                continue  # a gauge or cap closes its own port
            if c['type'] in ('valve', 'tap') and not passes(c) and i > 0:
                continue  # the dry side of a shut valve
            net.emitters[node] = net.emitters.get(node, 0) + orifice_emitter_coefficient(inner_diameter(material, c.get('diameter')))
            net.open_ports.append((c['id'], port.get('id'), 'leak'))
    # Keep only nodes a live link touches; EPANET rejects isolated junctions.
    used = {l.start for l in net.links} | {l.end for l in net.links}
    net.nodes = {n: z for n, z in net.nodes.items() if n in used and n not in net.reservoirs}
    net.emitters = {n: c for n, c in net.emitters.items() if n in net.nodes}
    return net
