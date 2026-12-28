"""The server's own address on the home network, told to the apps by GET /health so they can use it at home
(faster, and it still works when the internet tunnel is down)."""
from __future__ import annotations

import ipaddress
import socket


def own_ip() -> str:
    """The address this machine uses to reach the network. Connecting a UDP socket sends nothing."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return ""
    finally:
        s.close()


def lan_address(cfg) -> str:
    """"ip:port" on the home network, or "" when the server only listens to itself or has no private address."""
    if cfg.host.startswith("127.") or cfg.host == "localhost":
        return ""
    try:
        ip = ipaddress.ip_address(own_ip())
    except ValueError:
        return ""
    return f"{ip}:{cfg.port}" if ip.is_private and not ip.is_loopback else ""
