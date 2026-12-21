"""The EPANET-backed solver: physics checks that do not depend on the editor."""
import math

import pytest

pytest.importorskip('wntr')

from app.hydraulics import simulate_hydraulics
from app.hydraulics.model import G, PSI_TO_M, Link, Network, ball_valve_k
from app.hydraulics.solve import solve
from app.simulation import run_simulation


def by_id(result):
    return {c['id']: c for c in result['components']}


def swamee_jain(re, rel_roughness):
    return .25 / math.log10(rel_roughness / 3.7 + 5.74 / re ** .9) ** 2


def test_single_pipe_matches_darcy_weisbach_by_hand():
    """Reservoir -> 10 m of DN25 PVC -> orifice. Solve the same balance by fixed point."""
    head, length, d, eps, k, c = 20.0, 10.0, .0266, 1.5e-6, 1.5, 2e-4
    net = Network(nodes={'J': 0.0}, reservoirs={'R': head},
                  links=[Link('P', 'pipe', 'R', 'J', length, d, eps, k)], emitters={'J': c})
    sol = solve(net)
    area = math.pi * d * d / 4

    def loss(q):
        v = q / area
        return (swamee_jain(v * d / 1.0e-6, eps / d) * length / d + k) * v * v / (2 * G)

    lo, hi = 1e-9, c * math.sqrt(head)
    for _ in range(200):  # bisection: C sqrt(H - h_f(Q)) - Q falls with Q
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if c * math.sqrt(max(0.0, head - loss(mid))) > mid else (lo, mid)
    q = (lo + hi) / 2
    assert sol.flow['P'] == pytest.approx(q, rel=.01)
    assert sol.pressure['J'] == pytest.approx((q / c) ** 2, rel=.02)


def test_flow_is_the_same_through_every_part_of_a_series_run(starter):
    result = by_id(run_simulation(*starter, 40))
    flows = [result[c]['flow'] for c in ('pipe-main', 'valve-main', 'pipe-upper', 'tap-main')]
    assert min(flows) > 0
    assert max(flows) - min(flows) < 1e-6 * max(flows)


def test_mass_balances_at_every_junction(starter):
    summary = run_simulation(*starter, 60)['hydraulics']
    assert summary['solver'] == 'epanet'
    assert summary['mass_balance_residual'] < 1e-6
    assert summary['source_flow'] == pytest.approx(summary['discharge_flow'], rel=1e-6)


def test_tap_discharge_grows_with_the_square_root_of_pressure(starter):
    low = by_id(run_simulation(*starter, 25))['tap-main']['flow']
    high = by_id(run_simulation(*starter, 100))['tap-main']['flow']
    # Losses are small here, so flow follows sqrt of the pressure at the tap.
    tap_low = by_id(run_simulation(*starter, 25))['tap-main']['pressure']
    tap_high = by_id(run_simulation(*starter, 100))['tap-main']['pressure']
    assert high / low == pytest.approx(math.sqrt(tap_high / tap_low), rel=.03)


def test_tap_gives_its_rated_flow_at_its_rated_pressure(starter):
    # 2.2 gpm (8.33 L/min) at 60 psi at the tap; the source sits 2.25 m lower.
    tap = by_id(run_simulation(*starter, 60 + 2.25 / PSI_TO_M))['tap-main']
    assert tap['flow'] == pytest.approx(8.33, rel=.02)


def test_throttling_the_valve_reduces_flow_monotonically(starter):
    """Installed characteristic: the tap's small outlet dominates the loss, so a 1-inch
    ball valve only bites near shut-off, and shut it stops the flow."""
    components, connections = starter
    valve = next(c for c in components if c['id'] == 'valve-main')
    flows = []
    for opening in (1, .75, .5, .25, .1, 0):
        valve['opening'] = opening
        flows.append(by_id(run_simulation(components, connections, 40))['tap-main']['flow'])
    assert flows == sorted(flows, reverse=True)
    assert flows[0] - flows[1] < .01 * flows[0]  # quick-opening: little change near fully open
    assert flows[-2] < flows[0] and flows[-1] == 0


def test_ball_valve_curve_matches_its_table():
    assert ball_valve_k(1) == pytest.approx(.05)
    assert ball_valve_k(.667) == pytest.approx(5.5)
    assert ball_valve_k(.333) == pytest.approx(210)
    assert ball_valve_k(0) is None


def test_open_port_leak_follows_the_orifice_law(starter):
    components, connections = starter
    next(c for c in components if c['id'] == 'pipe-upper')['position'][2] += 1
    leaks = [l for l in run_simulation(components, connections, 40)['leaks'] if l['kind'] == 'leak']
    assert [(l['component_id'], l['port_id']) for l in leaks] == [('valve-main', 'outlet')]
    leak = leaks[0]
    assert leak['flow'] > 50  # an open 1-inch port at ~35 psi spills far more than a tap
    assert leak['jet_speed'] == pytest.approx(math.sqrt(2 * G * leak['pressure'] * PSI_TO_M), rel=1e-6)


def test_fast_water_in_a_small_pipe_is_a_warning(starter):
    components, connections = starter
    for c in components:
        if c['type'] != 'tank':
            c['diameter'] = .015
    tap = next(c for c in components if c['id'] == 'tap-main')
    tap['ports'][1]['position'] = [.34, 0, .23]
    # Detach the tap so a full-bore DN15 port discharges at 100 psi.
    connections.pop()
    result = run_simulation(components, connections, 100)
    pipe = by_id(result)['pipe-upper']
    assert pipe['velocity'] > 2.4
    assert pipe['status'] in ('warning', 'failed')
    assert any(r['kind'] == 'velocity' for r in pipe['statusReasons'])


def test_long_and_colon_ids_are_safe_for_epanet(starter):
    components, connections = starter
    prefix = '3f8e2c1a-0000-4000-8000-1234567890ab:'
    for c in components:
        c['id'] = prefix + c['id']
    for e in connections:
        e['from_component'] = prefix + e['from_component']
        e['to_component'] = prefix + e['to_component']
    result = simulate_hydraulics(components, connections, 40)
    assert result['parts'][prefix + 'tap-main']['flow'] > 0


def test_heuristic_and_solver_disagree_on_series_flow(starter):
    """The heuristic's defect the solver fixes: flow should not change along a series run."""
    h = by_id(run_simulation(*starter, 40, solver='heuristic'))
    assert h['valve-main']['flow'] != h['pipe-upper']['flow']


def _tee_rig(branch='tap'):
    """Tank -> tee at the origin; a tap on the run outlet and a tap (or gauge) on the branch."""
    from math import pi

    from conftest import component, port
    parts = [
        component('tank', 'tank', (-1.04, -.25, 0), [port('inlet', .59, .25)], max_pressure=200),
        component('tee', 'tee', (0, 0, 0), [port('inlet', -.45), port('outlet', .45), port('branch', 0, 0, -.45)]),
        component('tap-a', 'tap', (.95, 0, 0), [port('inlet', -.5), port('outlet', .34, 0, .23)], max_pressure=120),
    ]
    edges = [
        {'from_component': 'tank', 'from_port': 'inlet', 'to_component': 'tee', 'to_port': 'inlet'},
        {'from_component': 'tee', 'from_port': 'outlet', 'to_component': 'tap-a', 'to_port': 'inlet'},
    ]
    if branch == 'tap':
        parts.append(component('tap-b', 'tap', (0, 0, -.95), [port('inlet', -.5), port('outlet', .34, 0, .23)],
                               rotation3=(0, pi / 2, 0), max_pressure=120))
        edges.append({'from_component': 'tee', 'from_port': 'branch', 'to_component': 'tap-b', 'to_port': 'inlet'})
    elif branch == 'gauge':
        parts.append(component('gauge', 'pressure-gauge', (0, 0, -.75), [port('inlet', -.3)],
                               rotation3=(0, pi / 2, 0), max_pressure=200))
        edges.append({'from_component': 'tee', 'from_port': 'branch', 'to_component': 'gauge', 'to_port': 'inlet'})
    return parts, edges


def test_a_tee_splits_flow_and_conserves_mass():
    result = run_simulation(*_tee_rig('tap'), 40)
    parts = by_id(result)
    a, b = parts['tap-a']['flow'], parts['tap-b']['flow']
    assert a > 0 and b > 0
    # The branch costs more (K 2.0 against 0.9), but a faucet's own restriction dominates.
    assert b < a and b == pytest.approx(a, rel=.02)
    assert parts['tank']['flow'] == pytest.approx(a + b, rel=1e-6)
    assert parts['tee']['flow'] == pytest.approx(a + b, rel=1e-6)
    assert result['hydraulics']['mass_balance_residual'] < 1e-6
    assert [l['kind'] for l in result['leaks']] == ['outlet', 'outlet']


def test_a_gauge_reads_pressure_and_never_leaks():
    result = run_simulation(*_tee_rig('gauge'), 40)
    parts = by_id(result)
    assert parts['gauge']['pressure'] == pytest.approx(parts['tee']['pressure'], abs=.05)
    assert parts['gauge']['pressure'] > 35
    assert [l['kind'] for l in result['leaks']] == ['outlet']


def test_a_check_valve_blocks_reverse_flow():
    from math import pi

    from conftest import component, port

    def rig(rotation):
        parts = [
            component('tank', 'tank', (-.99, -.25, 0), [port('inlet', .59, .25)], max_pressure=200),
            component('cv', 'check-valve', (0, 0, 0), [port('inlet', -.4), port('outlet', .4)], rotation3=(0, rotation, 0)),
            component('tap', 'tap', (.9, 0, 0), [port('inlet', -.5), port('outlet', .34, 0, .23)], max_pressure=120),
        ]
        near, far = ('inlet', 'outlet') if rotation == 0 else ('outlet', 'inlet')
        edges = [
            {'from_component': 'tank', 'from_port': 'inlet', 'to_component': 'cv', 'to_port': near},
            {'from_component': 'cv', 'from_port': far, 'to_component': 'tap', 'to_port': 'inlet'},
        ]
        return by_id(run_simulation(parts, edges, 40))['tap']['flow']

    assert rig(0) > 0
    assert rig(pi) == pytest.approx(0, abs=1e-6)
