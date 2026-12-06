"""Per-person avatar URLs. Choreboard stores no images: an optional template,
CHOREBOARD_AVATAR_URL (e.g. `https://example.com/u/{email}/avatar`), points
each person at an image served elsewhere. `{email}` and `{name}` are filled in
URL-encoded. No template, or no email, means no avatar (None), and the UI
shows the colour dot as before."""
from __future__ import annotations

import os
from typing import Any, Mapping
from urllib.parse import quote

ENV = "CHOREBOARD_AVATAR_URL"


def avatar_url(person: Mapping[str, Any] | None) -> str | None:
    template = os.environ.get(ENV, "").strip()
    email = (person or {}).get("email")
    if not template or not email:
        return None
    return (template.replace("{email}", quote(str(email), safe=""))
            .replace("{name}", quote(str((person or {}).get("name") or ""), safe="")))


def with_avatar(person: dict[str, Any]) -> dict[str, Any]:
    person["avatar_url"] = avatar_url(person)
    return person
