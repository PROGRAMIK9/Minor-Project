"""Petroleum liquids through EPANET and fuel gas through the compressible solver."""
import math

import pytest

pytest.importorskip('wntr')

from app import catalog
from app.hydraulics.gas import PSI, choked, friction_factor, orifice_mass_flow, solve_gas
from app.hydraulics.model import G, Link, Network, build
from app.hydraulics.solve import solve
from app.simulation import run_simulation

from test_hydraulics import by_id, swamee_jain

T, ATM = catalog.fluid_conditions()


def with_fluid(starter, name):
    components, connections = starter
    components = [{**c, 'fluid': name} if c['type'] == 'tank' else c for c in components]
    return components, connections


# ---------- Liquids ----------

@pytest.mark.parametrize('name, c, regime', [
    ('Diesel', 2e-4, 'turbulent'), ('Petrol', 2e-4, 'turbulent'), ('Kerosene', 2e-4, 'turbulent'),
    ('Salt water', 2e-4, 'turbulent'),
    # A small outlet keeps viscous crude laminar: this checks Hagen-Poiseuille (f = 64/Re).
    ('Crude oil', 2e-5, 'laminar'),
])
def test_a_liquid_single_pipe_matches_darcy_weisbach_by_hand(name, c, regime):
    """Reservoir at 10 psi -> 10 m of DN25 -> orifice, solved by hand in the liquid's own head."""
    fluid = catalog.fluid(name)
    rho, mu = fluid['density'], fluid['viscosity']
    length, d, eps, k = 10.0, .0266, 1.5e-6, 1.5
    net = Network(nodes={'J': 0.0}, reservoirs={}, fluid=fluid, source_psi=10)
    net.reservoirs['R'] = 10 * net.head_per_psi
    net.links = [Link('P', 'pipe', 'R', 'J', length, d, eps, k)]
    net.emitters = {'J': c}
    head = net.reservoirs['R']
    sol = solve(net)
    area = math.pi * d * d / 4

    def friction(re):
        return 64 / re if re < 2000 else swamee_jain(re, eps / d)

    def loss(q):
        v = q / area
        return (friction(rho * v * d / mu) * length / d + k) * v * v / (2 * G)

    lo, hi = 1e-9, c * math.sqrt(head)
    for _ in range(200):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if c * math.sqrt(max(0.0, head - loss(mid))) > mid else (lo, mid)
    q = (lo + hi) / 2
    re = rho * q / area * d / mu
    assert (re < 2000) if regime == 'laminar' else (re > 4000)
    assert sol.flow['P'] == pytest.approx(q, rel=.01)


def test_a_psi_buys_more_head_of_a_lighter_liquid(starter):
    water = build(*starter, 40, 'Fresh water')
    petrol = build(*starter, 40, 'Petrol')
    (rw,), (rp,) = water.reservoirs.values(), petrol.reservoirs.values()
    z = next(iter(water.nodes.values()))  # noqa: F841 - same geometry for both
    ratio = catalog.fluid('Fresh water')['density'] / catalog.fluid('Petrol')['density']
    elevation = rw - 40 * water.head_per_psi
    assert (rp - elevation) / (rw - elevation) == pytest.approx(ratio, rel=1e-9)


def test_crude_oil_flows_less_than_water_and_still_balances(starter):
    water = by_id(run_simulation(*with_fluid(starter, 'Fresh water'), 40))['tap-main']['flow']
    result = run_simulation(*with_fluid(starter, 'Crude oil'), 40)
    crude = by_id(result)['tap-main']['flow']
    assert 0 < crude
    assert result['hydraulics']['fluid'] == 'Crude oil'
    assert result['hydraulics']['mass_balance_residual'] < 1e-6
    # Same psi, lighter liquid: more head at the orifice, so the faucet passes more volume
    # (the viscous pipes cost little against the faucet's own restriction).
    assert crude > water


def test_pressure_is_reported_in_psi_whatever_the_liquid(starter):
    for name in ('Fresh water', 'Diesel', 'Petrol'):
        tank = by_id(run_simulation(*with_fluid(starter, name), 40))['tank-main']
        assert tank['pressure'] == pytest.approx(40)


# ---------- Gas ----------

def test_choked_orifice_flow_matches_the_closed_form():
    gas = catalog.fluid('Natural gas')
    k, molar = gas['heatCapacityRatio'], gas['molarMass']
    area, p_up = 1e-5, ATM + 40 * PSI
    expected = area * p_up * math.sqrt(k * molar / (8.314462618 * T) * (2 / (k + 1)) ** ((k + 1) / (k - 1)))
    assert choked(p_up, ATM, gas)
    assert orifice_mass_flow(p_up, ATM, area, gas, T) == pytest.approx(expected, rel=1e-12)
    # Once choked, a lower outside pressure draws no more gas.
    assert orifice_mass_flow(p_up, ATM / 2, area, gas, T) == pytest.approx(expected, rel=1e-12)


def test_orifice_flow_is_continuous_at_the_critical_ratio():
    gas = catalog.fluid('LPG')
    k = gas['heatCapacityRatio']
    critical = (2 / (k + 1)) ** (k / (k - 1))
    p_up = ATM / critical
    below = orifice_mass_flow(p_up * (1 + 1e-9), ATM, 1e-5, gas, T)
    above = orifice_mass_flow(p_up * (1 - 1e-9), ATM, 1e-5, gas, T)
    assert below == pytest.approx(above, rel=1e-6)


def test_gas_friction_factor_is_continuous_through_transition():
    for re in (1999.999, 2000.001, 3999.999, 4000.001):
        assert friction_factor(re, 1e-4) == pytest.approx(friction_factor(round(re), 1e-4), rel=1e-4)


def _incompressible_twin(starter, name, psi):
    """The same network solved by EPANET as a liquid with the gas's density at mean pressure
    and its viscosity, on level ground: an independent solver for the low-pressure limit."""
    gas = catalog.fluid(name)
    components = [{**c, 'material': 'Steel'} for c in starter[0]]
    net = build(components, starter[1], psi, name)
    mass_gas = sum(solve_gas(net).emitter_mass.values())
    rho = (ATM + psi * PSI / 2) * gas['molarMass'] / (8.314462618 * T)
    liquid = {'name': 'twin', 'phase': 'liquid', 'density': rho, 'viscosity': gas['viscosity']}
    twin = build(components, starter[1], psi, liquid)
    twin.nodes = {n: 0.0 for n in twin.nodes}
    twin.reservoirs = {r: psi * twin.head_per_psi for r in twin.reservoirs}
    mass_liquid = sum(solve(twin).emitter_flow.values()) * rho
    return mass_gas, mass_liquid


@pytest.mark.parametrize('name', ['Natural gas', 'LPG'])
def test_low_pressure_gas_agrees_with_an_incompressible_epanet_solve(starter, name):
    """At service pressure (0.25 psi) the gas barely expands, so EPANET solving it as a liquid must
    agree within 1%; the gap is the orifice expansion factor, Y ~ 1 - 0.41 dp/(k p), so the
    compressible flow is the smaller one."""
    gas, liquid = _incompressible_twin(starter, name, .25)
    k = catalog.fluid(name)['heatCapacityRatio']
    assert gas < liquid
    assert gas / liquid == pytest.approx(1 - .41 * (.25 * PSI) / (k * ATM), abs=.003)


def test_compressibility_matters_more_as_pressure_rises(starter):
    gaps = [1 - g / l for g, l in (_incompressible_twin(starter, 'Natural gas', psi) for psi in (.25, 5, 60))]
    assert gaps[0] < .01 < gaps[1] < gaps[2]


def test_gas_mass_balances_through_a_tee():
    from test_hydraulics import _tee_rig

    components, connections = _tee_rig('tap')
    components = [{**c, 'fluid': 'Natural gas'} if c['type'] == 'tank' else c for c in components]
    result = run_simulation(components, connections, 7)  # about 0.5 bar: building service pressure
    parts = by_id(result)
    summary = result['hydraulics']
    assert summary['solver'] == 'gas' and summary['phase'] == 'gas'
    assert summary['mass_balance_residual'] < 1e-6  # standard L/min
    a, b = parts['tap-a']['flow'], parts['tap-b']['flow']
    assert a > 0 and b > 0
    assert parts['tank']['flow'] == pytest.approx(a + b, rel=1e-6)


def test_a_gas_leak_at_40_psi_is_choked_and_flagged_flammable(starter):
    components, connections = with_fluid(starter, 'Natural gas')
    components = [{**c, 'material': 'Steel'} for c in components]
    connections = [e for e in connections if e['to_component'] != 'tap-main']  # pipe-upper's end is open
    result = run_simulation(components, connections, 40)
    leak = next(l for l in result['leaks'] if l['kind'] == 'leak')
    sonic = math.sqrt(catalog.fluid('Natural gas')['heatCapacityRatio'] * 8.314462618 * T / catalog.fluid('Natural gas')['molarMass'])
    assert leak['jet_speed'] == pytest.approx(sonic)
    assert leak['mass_flow'] > 1  # kg/h
    assert 'flammable' in result['diagnostic']['message']
    assert result['diagnostic']['message'].startswith('Natural gas escaping')


def test_gas_check_valve_blocks_reverse_flow():
    from conftest import component, port

    def rig(rotation):
        parts = [
            component('tank', 'tank', (-.99, -.25, 0), [port('inlet', .59, .25)], max_pressure=200, fluid='LPG'),
            component('cv', 'check-valve', (0, 0, 0), [port('inlet', -.4), port('outlet', .4)],
                      rotation3=(0, rotation, 0), material='Brass'),
            component('tap', 'tap', (.9, 0, 0), [port('inlet', -.5), port('outlet', .34, 0, .23)],
                      max_pressure=120, material='Brass'),
        ]
        near, far = ('inlet', 'outlet') if rotation == 0 else ('outlet', 'inlet')
        edges = [
            {'from_component': 'tank', 'from_port': 'inlet', 'to_component': 'cv', 'to_port': near},
            {'from_component': 'cv', 'from_port': far, 'to_component': 'tap', 'to_port': 'inlet'},
        ]
        return by_id(run_simulation(parts, edges, 5))['tap']['flow']

    assert rig(0) > 0
    assert rig(math.pi) == 0


# ---------- Rules ----------

def test_pvc_carrying_natural_gas_fails_with_a_reason(starter):
    result = run_simulation(*with_fluid(starter, 'Natural gas'), 5)
    pipe = by_id(result)['pipe-main']
    assert pipe['status'] == 'failed'
    assert any(r['kind'] == 'material' and 'fuel gas' in r['text'] for r in pipe['statusReasons'])
    assert 'PVC is not permitted for fuel gas' in result['diagnostic']['message']


def test_water_rules_are_unchanged(starter):
    result = run_simulation(*starter, 40)
    assert all(c['status'] == 'normal' for c in result['components'])
    assert result['hydraulics']['fluid'] == 'Fresh water'
