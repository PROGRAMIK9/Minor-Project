"""Solve a PipeLab network with EPANET 2.2 through WNTR."""
from __future__ import annotations

import math
import tempfile
import warnings
from dataclasses import dataclass, field
from pathlib import Path

from .model import PSI_TO_M, Network, relative_viscosity


@dataclass
class Solution:
    pressure: dict[str, float] = field(default_factory=dict)   # node -> m of the network's fluid
    head: dict[str, float] = field(default_factory=dict)
    flow: dict[str, float] = field(default_factory=dict)       # link -> m3/s, + from start to end
    emitter_flow: dict[str, float] = field(default_factory=dict)  # node -> m3/s out of the network
    source_flow: float = 0.0
    mass_balance_residual: float = 0.0
    # Gas only: mass flows (kg/s) and real velocities (m/s); flows above are then standard m3/s.
    mass_flow: dict[str, float] = field(default_factory=dict)
    link_velocity: dict[str, float] = field(default_factory=dict)
    emitter_mass: dict[str, float] = field(default_factory=dict)
    emitter_velocity: dict[str, float] = field(default_factory=dict)


def short_names(net: Network) -> dict[str, str]:
    """EPANET ids are at most 31 characters without spaces, so give each element a short one."""
    names = {}
    for i, n in enumerate(net.reservoirs):
        names[n] = f'R{i}'
    for i, n in enumerate(net.nodes):
        names[n] = f'J{i}'
    for i, link in enumerate(net.links):
        names[link.name] = f'P{i}'
    return names


def to_wntr(net: Network, names: dict[str, str] | None = None):
    import wntr

    names = names or short_names(net)
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')
        wn = wntr.network.WaterNetworkModel()
        wn.options.hydraulic.headloss = 'D-W'
    wn.options.hydraulic.accuracy = 1e-6
    wn.options.hydraulic.trials = 200
    wn.options.hydraulic.viscosity = relative_viscosity(net.fluid)
    wn.options.time.duration = 0
    for name, head in net.reservoirs.items():
        wn.add_reservoir(names[name], base_head=head)
    for name, elevation in net.nodes.items():
        wn.add_junction(names[name], base_demand=0.0, elevation=elevation)
        if net.emitters.get(name):
            wn.get_node(names[name]).emitter_coefficient = net.emitters[name]
    for link in net.links:
        # WNTR stores Darcy-Weisbach roughness in metres (EPANET's mm in SI).
        wn.add_pipe(names[link.name], names[link.start], names[link.end], length=link.length,
                    diameter=link.diameter, roughness=link.roughness, minor_loss=link.minor_loss,
                    initial_status='CLOSED' if link.closed else 'OPEN', check_valve=link.check)
    return wn


def _run(net: Network) -> Solution:
    import wntr

    names = short_names(net)
    wn = to_wntr(net, names)
    with tempfile.TemporaryDirectory(prefix='pipelab-epanet-') as tmp:
        results = wntr.sim.EpanetSimulator(wn).run_sim(file_prefix=str(Path(tmp) / 'net'))
    pressure = results.node['pressure'].iloc[0].to_dict()
    head = results.node['head'].iloc[0].to_dict()
    demand = results.node['demand'].iloc[0].to_dict()
    flow = results.link['flowrate'].iloc[0].to_dict()
    sol = Solution(
        pressure={n: float(pressure[names[n]]) for n in net.nodes},
        head={n: float(head[names[n]]) for n in list(net.nodes) + list(net.reservoirs)},
        flow={l.name: float(flow[names[l.name]]) for l in net.links},
        emitter_flow={n: float(demand[names[n]]) for n in net.emitters},
        source_flow=-sum(float(demand[names[r]]) for r in net.reservoirs),
    )
    sol.mass_balance_residual = mass_balance(net, sol)
    return sol


def mass_balance(net: Network, sol: Solution) -> float:
    """Largest absolute imbalance (m3/s) between inflow, outflow and discharge at any junction."""
    balance = {n: -sol.emitter_flow.get(n, 0.0) for n in net.nodes}
    for link in net.links:
        q = 0.0 if link.closed else sol.flow.get(link.name, 0.0)
        if link.start in balance:
            balance[link.start] -= q
        if link.end in balance:
            balance[link.end] += q
    return max((abs(v) for v in balance.values()), default=0.0)


def solve(net: Network) -> Solution:
    """Solve, then drop emitters that would draw air in (negative pressure) and solve again.

    EPANET 2.2 lets an emitter run backwards when its node's pressure is
    negative; a real open port would just stop discharging.
    """
    if not net.links or not net.reservoirs:
        return Solution()
    if net.is_gas:
        from .gas import solve_gas

        return solve_gas(net)
    for _ in range(4):
        sol = _run(net)
        dry = [n for n in net.emitters if sol.pressure.get(n, 0) < 0]
        if not dry:
            return sol
        for n in dry:
            net.emitters.pop(n)
    return sol


def to_psi(metres: float, net: Network | None = None) -> float:
    """Metres of the network's fluid (fresh water if no network is given) to psi."""
    return metres / (net.head_per_psi if net else PSI_TO_M)


def velocity(flow: float, diameter: float) -> float:
    return abs(flow) / (math.pi * diameter ** 2 / 4)


def to_inp(net: Network, title: str = 'PipeLab network') -> str:
    """The network as an EPANET 2.2 input file, exactly as solved (dry emitters already dropped).

    Ids are the short EPANET names; each is mapped back to the part and port it
    stands for in the [TAGS] section, so the file can be read against the scene.
    """
    import wntr

    if net.links and net.reservoirs:
        solve(net)
    names = short_names(net)
    wn = to_wntr(net, names)
    wn.name = title
    for name, short in names.items():
        # Tags carry the original id (EPANET tags are one word, so no spaces).
        tag = name.replace(' ', '_')[:31]
        if short in wn.node_name_list:
            wn.get_node(short).tag = tag
        elif short in wn.link_name_list:
            wn.get_link(short).tag = tag
    with tempfile.TemporaryDirectory(prefix='pipelab-inp-') as tmp:
        path = Path(tmp) / 'network.inp'
        wntr.network.write_inpfile(wn, str(path), units='LPS', version=2.2)
        return path.read_text()
