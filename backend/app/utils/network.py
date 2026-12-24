"""Academix AI — The caller's IP address, and matching it to campus networks."""

from __future__ import annotations

import ipaddress
from typing import Iterable, Optional

from fastapi import Request


def client_ip(request: Request) -> Optional[str]:
    """
    The browser's public IP.

    Behind Railway the socket peer is the edge proxy. The edge sets X-Real-IP
    itself (a value sent by the browser is overwritten), so it is trusted
    first; X-Forwarded-For's first entry can be forged and is only a fallback.
    """
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0]
    for raw in (request.headers.get("x-real-ip"), forwarded, request.client.host if request.client else None):
        ip = _parse(raw)
        if ip is not None:
            return str(ip)
    return None


def _parse(raw: Optional[str]):
    try:
        ip = ipaddress.ip_address((raw or "").strip())
    except ValueError:
        return None
    mapped = getattr(ip, "ipv4_mapped", None)
    return mapped or ip


def normalise_ranges(ranges: Iterable[str]) -> list[str]:
    """Validate IPs / CIDR blocks. Raises ValueError naming the bad entry."""
    out: list[str] = []
    for raw in ranges:
        text = str(raw).strip()
        if not text:
            continue
        try:
            net = ipaddress.ip_network(text, strict=False)
        except ValueError:
            raise ValueError(f"'{text}' is not a valid IP address or range (example: 103.21.5.0/24)") from None
        if net.prefixlen < (8 if net.version == 4 else 32):
            raise ValueError(f"'{text}' covers too much of the internet to identify a campus")
        out.append(str(net))
    return list(dict.fromkeys(out))


def ip_in_ranges(ip: Optional[str], ranges: Iterable[str]) -> bool:
    addr = _parse(ip)
    if addr is None:
        return False
    for raw in ranges or []:
        try:
            if addr in ipaddress.ip_network(raw, strict=False):
                return True
        except (ValueError, TypeError):
            continue
    return False
