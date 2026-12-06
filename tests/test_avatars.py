"""CHOREBOARD_AVATAR_URL: a template per person, or None."""
from choreboard.avatars import ENV, avatar_url


def test_no_template_no_avatar(monkeypatch):
    monkeypatch.delenv(ENV, raising=False)
    assert avatar_url({"name": "Eric", "email": "eric@example.com"}) is None
    monkeypatch.setenv(ENV, "   ")
    assert avatar_url({"name": "Eric", "email": "eric@example.com"}) is None


def test_no_email_no_avatar(monkeypatch):
    monkeypatch.setenv(ENV, "https://pics.example/u/{email}/avatar")
    assert avatar_url({"name": "Dog", "email": None}) is None
    assert avatar_url({"name": "Dog"}) is None
    assert avatar_url(None) is None


def test_renders_and_encodes(monkeypatch):
    monkeypatch.setenv(ENV, "https://pics.example/u/{email}/avatar?n={name}")
    got = avatar_url({"name": "Anne Marie/Ö", "email": "a+b@example.com"})
    assert got == "https://pics.example/u/a%2Bb%40example.com/avatar?n=Anne%20Marie%2F%C3%96"


def test_other_braces_are_left_alone(monkeypatch):
    monkeypatch.setenv(ENV, "https://pics.example/{size}/{email}")
    assert avatar_url({"name": "E", "email": "e@x.org"}) == "https://pics.example/{size}/e%40x.org"
