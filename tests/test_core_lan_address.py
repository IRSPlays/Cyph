"""GET /health tells the apps the server's home-network address, so they can use it when they are at home."""
from cyph import core
from cyph.core import lan


def test_a_server_open_to_the_home_network_reports_its_address(monkeypatch):
    monkeypatch.setattr(lan, "own_ip", lambda: "192.168.0.149")
    assert lan.lan_address(core.CoreConfig(True, "0.0.0.0", 8443)) == "192.168.0.149:8443"


def test_nothing_is_reported_when_the_home_network_cannot_reach_it(monkeypatch):
    monkeypatch.setattr(lan, "own_ip", lambda: "192.168.0.149")
    assert lan.lan_address(core.CoreConfig(True, "127.0.0.1", 8443)) == ""


def test_a_public_or_missing_ip_is_not_a_home_address(monkeypatch):
    for ip in ("103.11.48.85", "127.0.0.1", ""):
        monkeypatch.setattr(lan, "own_ip", lambda ip=ip: ip)
        assert lan.lan_address(core.CoreConfig(True, "0.0.0.0", 8443)) == ""

