"""Steady, isothermal flow of a fuel gas through a PipeLab network.

EPANET assumes an incompressible liquid, so gas gets its own solver on the
same Network that model.build() produces. Along a pipe at constant
temperature, with Darcy friction and the kinetic-energy and elevation terms
neglected (both are tiny for fuel gas in building pipework):

    p1^2 - p2^2 = (f L / D + K) * 16 Z R T / (pi^2 M D^4) * m |m|

where m is the mass flow. This is the squared-pressure (Weymouth-type) form
used for gas networks, with a Darcy friction factor from the same laws EPANET
uses for liquids: 64/Re when laminar, Swamee-Jain when turbulent, and a
linear blend between Re 2000 and 4000. The unknowns are the absolute
pressures at the junctions; Newton's method drives the mass imbalance at
every junction to zero, with friction factors updated until they settle.

Open ports and taps discharge through an orifice of area Cd*A (recovered from
the emitter coefficient Cd*A*sqrt(2g) that model.build() stores). Gas leaving
an orifice chokes when the outside pressure falls below the critical ratio
(2/(k+1))^(k/(k-1)) of the inside pressure; then the flow no longer grows
with the downstream pressure drop, only with the upstream pressure.

Flows are reported as standard volumes (15 C, 1 atm), as gas meters read
them, alongside the mass flows.
"""
from __future__ import annotations

import math

import numpy as np

from .. import catalog
from .model import G, Network
from .solve import Solution

R = 8.314462618  # J/(mol K)
PSI = 6894.757   # Pa per psi
Z = 1.0          # ideal gas: within about 0.5% for natural gas below 100 psi


def friction_factor(reynolds: float, relative_roughness: float) -> float:
    """Darcy friction factor, laminar to fully turbulent, continuous in Re."""
    re = max(abs(reynolds), 1e-9)

    def turbulent(r: float) -> float:
        return .25 / math.log10(relative_roughness / 3.7 + 5.74 / r ** .9) ** 2

    if re <= 2000:
        return 64 / re
    if re >= 4000:
        return turbulent(re)
    t = (re - 2000) / 2000
    return (1 - t) * 64 / 2000 + t * turbulent(4000)


def orifice_mass_flow(p_up: float, p_down: float, area: float, fluid: dict, temperature: float) -> float:
    """Mass flow (kg/s) of an ideal gas through an orifice of effective area Cd*A, choked or not."""
    if area <= 0 or p_up <= p_down:
        return 0.0
    k = float(fluid['heatCapacityRatio'])
    gas = Z * R * temperature / float(fluid['molarMass'])  # p / rho
    ratio = p_down / p_up
    critical = (2 / (k + 1)) ** (k / (k - 1))
    if ratio <= critical:
        return area * p_up * math.sqrt(k / gas * (2 / (k + 1)) ** ((k + 1) / (k - 1)))
    return area * p_up * math.sqrt(2 / gas * k / (k - 1) * (ratio ** (2 / k) - ratio ** ((k + 1) / k)))


def choked(p_up: float, p_down: float, fluid: dict) -> bool:
    k = float(fluid['heatCapacityRatio'])
    return p_up > 0 and p_down / p_up <= (2 / (k + 1)) ** (k / (k - 1))


def solve_gas(net: Network) -> Solution:
    fluid = net.fluid
    temperature, atmosphere = catalog.fluid_conditions()
    gas = Z * R * temperature / float(fluid['molarMass'])  # p / rho, m^2/s^2
    mu = float(fluid['viscosity'])
    rho_std = atmosphere / gas
    source = atmosphere + net.source_psi * PSI

    junctions = list(net.nodes)
    index = {n: i for i, n in enumerate(junctions)}
    areas = {n: c / math.sqrt(2 * G) for n, c in net.emitters.items()}  # Cd*A, m^2
    blocked: set[str] = set()  # check valves found to be pushed backwards

    def fixed(node: str) -> float | None:
        return source if node in net.reservoirs else None

    for _ in range(4):
        links = [l for l in net.links if not l.closed and l.name not in blocked]
        friction = {l.name: .02 for l in links}
        p = np.full(len(junctions), source)

        def pressure(node: str, state: np.ndarray) -> float:
            value = fixed(node)
            return value if value is not None else float(state[index[node]])

        def coefficient(link) -> float:
            area_term = 16 * gas / (math.pi ** 2 * link.diameter ** 4)
            return (friction[link.name] * link.length / link.diameter + link.minor_loss) * area_term

        def link_flow(link, state: np.ndarray) -> float:
            a, b = pressure(link.start, state), pressure(link.end, state)
            delta = a * a - b * b
            return math.copysign(math.sqrt(abs(delta) / coefficient(link)), delta)

        def residual(state: np.ndarray) -> np.ndarray:
            f = np.zeros(len(junctions))
            for link in links:
                m = link_flow(link, state)
                if link.start in index:
                    f[index[link.start]] -= m
                if link.end in index:
                    f[index[link.end]] += m
            for node, area in areas.items():
                if node in index:
                    f[index[node]] -= orifice_mass_flow(state[index[node]], atmosphere, area, fluid, temperature)
            return f

        def jacobian(state: np.ndarray) -> np.ndarray:
            jac = np.zeros((len(junctions), len(junctions)))
            floor = (2 * source * 1e-3) ** 1  # regularises dm/dp at zero flow (about 1 mPa of drop)
            for link in links:
                a, b = pressure(link.start, state), pressure(link.end, state)
                scale = 1 / math.sqrt(coefficient(link) * max(abs(a * a - b * b), floor))
                for node, sign_in, p_node in ((link.start, -1, a), (link.end, 1, b)):
                    if node not in index:
                        continue
                    i = index[node]
                    # m = sign * sqrt(|a^2 - b^2| / C): dm/da = a*scale, dm/db = -b*scale
                    if link.start in index:
                        jac[i, index[link.start]] += sign_in * a * scale
                    if link.end in index:
                        jac[i, index[link.end]] -= sign_in * b * scale
            for node, area in areas.items():
                if node in index:
                    i = index[node]
                    h = max(1.0, state[i] * 1e-7)
                    dm = (orifice_mass_flow(state[i] + h, atmosphere, area, fluid, temperature)
                          - orifice_mass_flow(state[i] - h, atmosphere, area, fluid, temperature)) / (2 * h)
                    jac[i, i] -= dm
            return jac

        tolerance = 1e-12  # kg/s
        for _outer in range(40):
            for _newton in range(100):
                f = residual(p)
                norm = float(np.max(np.abs(f))) if len(f) else 0.0
                if norm < tolerance:
                    break
                step = np.linalg.lstsq(jacobian(p), -f, rcond=None)[0]
                scale = 1.0
                while scale > 1e-6:
                    trial = np.maximum(p + scale * step, atmosphere * .05)
                    if float(np.max(np.abs(residual(trial)))) < norm:
                        break
                    scale /= 2
                p = trial
            changed = 0.0
            for link in links:
                m = link_flow(link, p)
                re = 4 * abs(m) / (math.pi * link.diameter * mu)
                new = friction_factor(re, link.roughness / link.diameter)
                changed = max(changed, abs(new - friction[link.name]) / friction[link.name])
                friction[link.name] = new
            if changed < 1e-10:
                break

        backwards = [l.name for l in links if l.check and link_flow(l, p) < -1e-12]
        if not backwards:
            break
        blocked.update(backwards)

    sol = Solution()
    gauge = lambda absolute: (absolute - atmosphere) / PSI * net.head_per_psi
    for node in junctions:
        sol.pressure[node] = gauge(float(p[index[node]]))
        sol.head[node] = sol.pressure[node]
    for node in net.reservoirs:
        sol.head[node] = gauge(source)
    for link in net.links:
        if link.closed or link.name in blocked:
            sol.flow[link.name] = sol.mass_flow[link.name] = sol.link_velocity[link.name] = 0.0
            continue
        m = link_flow(link, p)
        a, b = pressure(link.start, p), pressure(link.end, p)
        density = (a + b) / 2 / gas
        sol.mass_flow[link.name] = m
        sol.flow[link.name] = m / rho_std
        sol.link_velocity[link.name] = abs(m) / (density * math.pi * link.diameter ** 2 / 4)
    sonic = math.sqrt(float(fluid['heatCapacityRatio']) * gas)
    for node, area in areas.items():
        if node not in index:
            continue
        p_node = float(p[index[node]])
        m = orifice_mass_flow(p_node, atmosphere, area, fluid, temperature)
        sol.emitter_mass[node] = m
        sol.emitter_flow[node] = m / rho_std
        # Exit speed: sonic when choked, else the expanded jet's mean speed.
        sol.emitter_velocity[node] = sonic if choked(p_node, atmosphere, fluid) else min(sonic, m / (rho_std * area) if area else 0)
    sol.source_flow = sum(sol.mass_flow.get(l.name, 0.0) for l in net.links if l.start in net.reservoirs) / rho_std
    imbalance = residual(p) if junctions else np.zeros(0)
    sol.mass_balance_residual = float(np.max(np.abs(imbalance))) / rho_std if len(imbalance) else 0.0
    return sol
