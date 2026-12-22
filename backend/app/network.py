"""How devices on the Wi-Fi reach this service.

A browser on the same computer talks to localhost, which a phone or headset
cannot use. The service knows its own network addresses, so it reports them,
and checks each one by connecting to itself: if that fails, uvicorn was
started without --host 0.0.0.0 and only this computer can reach it.
"""
from __future__ import annotations

import ipaddress
import os
import socket

PUBLIC_URL = os.getenv('PIPELAB_PUBLIC_URL', '').strip().rstrip('/') or None


def _usable(ip: str) -> bool:
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return a.version == 4 and not (a.is_loopback or a.is_link_local or a.is_unspecified or a.is_multicast)


# Container and VM bridges: never how a phone reaches this machine.
VIRTUAL = ('docker', 'br-', 'veth', 'virbr', 'vmnet', 'vboxnet', 'cni', 'flannel', 'lxc', 'lxd', 'podman', 'kube')


def _default_route_ip() -> str | None:
    """The address of the interface that carries the default route (the Wi-Fi, usually). Sends no packets."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(('8.8.8.8', 1))  # UDP connect only picks a route
            ip = s.getsockname()[0]
            return ip if _usable(ip) else None
    except OSError:
        return None


def _linux_interfaces() -> list[tuple[str, str]] | None:
    """(name, IPv4) per interface, Linux only; None elsewhere."""
    try:
        import fcntl
        import struct
    except ImportError:
        return None
    result = []
    try:
        names = [name for _, name in socket.if_nameindex()]
    except OSError:
        return None
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        for name in names:
            try:
                packed = fcntl.ioctl(s.fileno(), 0x8915, struct.pack('256s', name[:15].encode()))  # SIOCGIFADDR
                result.append((name, socket.inet_ntoa(packed[20:24])))
            except OSError:
                continue  # no IPv4 address
    return result


def lan_addresses() -> list[str]:
    """This machine's IPv4 addresses that another device could use, the default route's first."""
    found: list[str] = []
    default = _default_route_ip()
    if default:
        found.append(default)
    interfaces = _linux_interfaces()
    if interfaces is not None:
        found += [ip for name, ip in interfaces if not name.startswith(VIRTUAL)]
    else:
        try:
            found += [info[4][0] for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
        except OSError:
            pass
    seen: list[str] = []
    for ip in found:
        if _usable(ip) and ip not in seen:
            seen.append(ip)
    return seen


def reachable(ip: str, port: int, timeout: float = 0.4) -> bool:
    try:
        with socket.create_connection((ip, port), timeout=timeout):
            return True
    except OSError:
        return False


def describe(port: int) -> dict:
    addresses = [{'url': f'http://{ip}:{port}', 'reachable': reachable(ip, port)} for ip in lan_addresses()]
    suggested = PUBLIC_URL or next((a['url'] for a in addresses if a['reachable']), None)
    return {'public_url': PUBLIC_URL, 'addresses': addresses, 'suggested': suggested}
