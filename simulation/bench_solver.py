"""E8: validate the EPANET-backed solver and compare it with the original heuristic.

Usage: python bench_solver.py <backend-dir> <results-dir>

Writes:
  e8_analytic.csv  solver vs. Darcy-Weisbach/Swamee-Jain solved by hand, single pipes
  e8_balance.csv   largest mass-balance residual over every solved network
  e8_seed.csv      heuristic vs. solver, per part of the seed network at 40 psi
  e8_chains.csv    solve time and flow spread on the E2 chains, both solvers
  e8_fluids.csv    the seed network carrying each catalogue fluid: liquids through EPANET,
                   fuel gas through the compressible solver
  e8_gas_twin.csv  gas solver vs. EPANET solving the same network as an incompressible
                   liquid, 0.25 to 60 psi, with the orifice expansion-factor estimate
"""
import copy
import csv
import itertools
import math
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from app.hydraulics.model import G, Link, Network  # noqa: E402
from app.hydraulics.solve import solve  # noqa: E402
from app.simulation import run_simulation  # noqa: E402
from seed_network import chain, flatten, seed_components, seed_connections  # noqa: E402

out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
NU = 1.0e-6  # kinematic viscosity of water at 20 C, m2/s (EPANET's default)


def write(name, header, rows):
    with open(out / name, 'w', newline='') as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        writer.writerows(rows)


def swamee_jain(re, rel):
    return .25 / math.log10(rel / 3.7 + 5.74 / re ** .9) ** 2


def by_hand(head, length, d, eps, k, c):
    """Bisection on g(Q) = C sqrt(H - h_f(Q)) - Q, which falls monotonically with Q."""
    area = math.pi * d * d / 4

    def loss(q):
        v = q / area
        re = max(4000.0, v * d / NU)
        return (swamee_jain(re, eps / d) * length / d + k) * v * v / (2 * G)

    lo, hi = 0.0, c * math.sqrt(head)
    for _ in range(200):
        mid = (lo + hi) / 2
        if c * math.sqrt(max(0.0, head - loss(mid))) > mid:
            lo = mid
        else:
            hi = mid
    q = (lo + hi) / 2
    return q, q / area * d / NU


# E8a: single pipes against the hand solution over sizes, materials, lengths and heads.
rows = []
for d, eps, length, head in itertools.product((.0158, .0266, .0525), (1.5e-6, 4.5e-5, 2.6e-4),
                                              (2.0, 10.0, 50.0), (10.0, 40.0, 100.0)):
    c = .62 * math.pi * (d / 2) ** 2 * math.sqrt(2 * G) * .5  # a half-bore orifice
    net = Network(nodes={'J': 0.0}, reservoirs={'R': head},
                  links=[Link('P', 'pipe', 'R', 'J', length, d, eps, 1.5)], emitters={'J': c})
    q_solver = solve(net).flow['P']
    q_hand, re = by_hand(head, length, d, eps, 1.5, c)
    if re < 4000:
        continue  # EPANET interpolates the transitional range; the hand check is turbulent only
    rows.append([d, eps, length, head, round(re), q_hand * 60000, q_solver * 60000,
                 abs(q_solver - q_hand) / q_hand])
write('e8_analytic.csv', ['diameter_m', 'roughness_m', 'length_m', 'head_m', 'reynolds',
                          'hand_lpm', 'solver_lpm', 'rel_error'], rows)

# E8b: mass balance on the seed network over the source range, open and with the valve shut.
residuals = []
for pressure in range(0, 301, 5):
    for shut in (False, True):
        parts = [flatten(c) for c in seed_components()]
        if shut:
            next(c for c in parts if c['id'] == 'valve-main')['open'] = False
        summary = run_simulation(parts, seed_connections(), pressure, solver='epanet')['hydraulics']
        residuals.append(['seed', pressure, int(shut), summary['mass_balance_residual'],
                          summary['source_flow']])
SIZES = [5, 10, 25, 50, 100, 250, 500, 1000, 2000]
chain_rows = []
for n in SIZES:
    parts, edges = chain(n)
    parts = [flatten(p) for p in parts]
    results, times = {}, {}
    for solver in ('heuristic', 'epanet'):
        repeats = 5 if solver == 'epanet' else max(15, min(400, 4000 // n))
        samples = []
        for _ in range(repeats):
            fresh = copy.deepcopy(parts)
            start = time.perf_counter_ns()
            results[solver] = run_simulation(fresh, edges, 40, solver=solver)
            samples.append((time.perf_counter_ns() - start) / 1e6)
        times[solver] = statistics.median(samples)
    summary = results['epanet']['hydraulics']
    residuals.append([f'chain-{n}', 40, 0, summary['mass_balance_residual'], summary['source_flow']])
    spread = {}
    for solver, result in results.items():
        flows = [c['flow'] for c in result['components'] if c['type'] != 'tank']
        spread[solver] = (max(flows) - min(flows)) / max(flows) if max(flows) > 0 else 0
    tap = {s: next(c for c in r['components'] if c['type'] == 'tap') for s, r in results.items()}
    chain_rows.append([n, times['heuristic'], times['epanet'], spread['heuristic'], spread['epanet'],
                       tap['heuristic']['pressure'], tap['epanet']['pressure'], tap['epanet']['flow']])
write('e8_balance.csv', ['network', 'source_psi', 'valve_shut', 'max_residual_lpm', 'source_flow_lpm'], residuals)
write('e8_chains.csv', ['n', 'heuristic_ms', 'epanet_ms', 'heuristic_flow_spread', 'epanet_flow_spread',
                        'heuristic_tap_psi', 'epanet_tap_psi', 'epanet_tap_lpm'], chain_rows)

# E8c: the seed network at 40 psi, part by part.
parts = [flatten(c) for c in seed_components()]
h = {c['id']: c for c in run_simulation(copy.deepcopy(parts), seed_connections(), 40, solver='heuristic')['components']}
e = {c['id']: c for c in run_simulation(copy.deepcopy(parts), seed_connections(), 40, solver='epanet')['components']}
write('e8_seed.csv', ['order', 'id', 'heuristic_psi', 'epanet_psi', 'heuristic_flow', 'epanet_lpm',
                      'epanet_velocity', 'epanet_headloss_psi'],
      [[i, cid, h[cid]['pressure'], e[cid]['pressure'], h[cid]['flow'], e[cid]['flow'],
        e[cid]['velocity'], e[cid]['headloss']] for i, cid in enumerate(h)])

# E8d: every catalogue fluid on the seed network. Liquids at 40 psi; fuel gas at
# building service pressure (natural gas 7 in. w.c. = 0.25 psi, LPG 11 in. w.c. = 0.4 psi).
from app import catalog  # noqa: E402
from app.hydraulics.gas import PSI as PA_PER_PSI, solve_gas  # noqa: E402
from app.hydraulics.model import build  # noqa: E402

SERVICE = {'Natural gas': .25, 'LPG': .4}
fluid_rows = []
for fluid in catalog.load()['fluids']['list']:
    name = fluid['name']
    psi = SERVICE.get(name, 40)
    network = copy.deepcopy(parts)
    for c in network:
        c['material'] = 'Steel'  # rated for every fluid, so no rule fires
        if c['type'] == 'tank':
            c['fluid'] = name
    start = time.perf_counter()
    result = run_simulation(network, seed_connections(), psi)
    ms = (time.perf_counter() - start) * 1000
    tap = next(c for c in result['components'] if c['type'] == 'tap')
    outlet = next((l for l in result['leaks'] if l['kind'] == 'outlet'), {})
    summary = result['hydraulics']
    fluid_rows.append([name, fluid['phase'], psi, summary['solver'], tap['pressure'], tap['flow'],
                       outlet.get('mass_flow', 0), summary['mass_balance_residual'], ms])
write('e8_fluids.csv', ['fluid', 'phase', 'source_psi', 'solver', 'tap_psi', 'tap_lpm', 'outlet_kg_h',
                        'max_residual_lpm', 'solve_ms'], fluid_rows)

# E8e: the gas solver against EPANET solving the same network as an incompressible liquid
# (the gas's density at mean pressure, its viscosity, level ground). They must meet at low
# pressure and part as the gas expands and the outlet chokes.
temperature, atmosphere = catalog.fluid_conditions()
steel = [{**c, 'material': 'Steel'} for c in parts]
twin_rows = []
for name in SERVICE:
    gas = catalog.fluid(name)
    for psi in (.25, .5, 1, 2, 5, 10, 20, 40, 60):
        net = build(copy.deepcopy(steel), seed_connections(), psi, name)
        mass_gas = sum(solve_gas(net).emitter_mass.values())
        rho = (atmosphere + psi * PA_PER_PSI / 2) * gas['molarMass'] / (8.314462618 * temperature)
        twin = build(copy.deepcopy(steel), seed_connections(), psi,
                     {'name': 'twin', 'phase': 'liquid', 'density': rho, 'viscosity': gas['viscosity']})
        twin.nodes = {n: 0.0 for n in twin.nodes}
        twin.reservoirs = {r: psi * twin.head_per_psi for r in twin.reservoirs}
        mass_liquid = sum(solve(twin).emitter_flow.values()) * rho
        expansion = 1 - .41 * psi * PA_PER_PSI / (gas['heatCapacityRatio'] * atmosphere)
        twin_rows.append([name, psi, mass_gas * 3600, mass_liquid * 3600, mass_gas / mass_liquid - 1, expansion - 1])
write('e8_gas_twin.csv', ['fluid', 'source_psi', 'gas_kg_h', 'incompressible_kg_h', 'relative_gap',
                          'expansion_factor_gap'], twin_rows)

worst = max(r[-1] for r in rows)
print(f'E8a: {len(rows)} single pipes, worst relative error {worst:.2e}')
print(f"E8b: worst mass-balance residual {max(r[3] for r in residuals):.2e} L/min over {len(residuals)} solves")
print(f"E8c: chain-2000 solve {chain_rows[-1][2]:.0f} ms (heuristic {chain_rows[-1][1]:.0f} ms)")
low = [r for r in twin_rows if r[1] == .25]
print(f"E8d: {len(fluid_rows)} fluids solved; gas vs incompressible EPANET at 0.25 psi: "
      + ", ".join(f"{r[0]} {r[4]:+.2%}" for r in low)
      + f"; at 60 psi: {min(r[4] for r in twin_rows if r[1] == 60):+.0%}")
