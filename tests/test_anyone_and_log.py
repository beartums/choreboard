"""Anyone's chores (a rule with no person) and logging a chore on a day."""
import datetime as dt
import sqlite3

import pytest

from choreboard import schema
from choreboard.calendar import Pattern
from choreboard.service import Forbidden, Invalid, Service

D = dt.date
MON, TUE = D(2026, 10, 19), D(2026, 10, 20)


@pytest.fixture
def h():
    svc = Service(schema.connect(":memory:"), clock=lambda: dt.datetime(2026, 10, 19, 12))
    eric = svc.bootstrap("Eric", "eric@example.com")
    tucker = svc.create_person(eric, "Tucker", email="t@example.com")
    mom = svc.create_person(eric, "Mom", email="m@example.com")
    trash = svc.create_chore(eric, "Take out the trash", points=2)
    dishes = svc.create_chore(eric, "Unload the dishwasher", points=1)   # never scheduled
    svc.create_rule(eric, trash["id"], None, Pattern(weekdays=frozenset({1, 2})))
    svc.db.execute("UPDATE rules SET created_at = '2026-01-01T12:00:00Z'")

    class H:
        pass
    x = H()
    x.svc, x.eric, x.tucker, x.mom, x.trash, x.dishes = svc, eric, tucker, mom, trash, dishes
    return x


def open_on(h, d):
    [e] = h.svc.calendar(d, d)
    assert e.occurrence.person_id is None
    return e.occurrence.key


def test_anyones_chore_is_on_everyones_calendar(h):
    assert [e.occurrence.date for e in h.svc.calendar(MON, TUE, person_id=h.tucker["id"])] == [MON, TUE]


def test_first_to_do_it_gets_the_points_and_can_undo(h):
    k = open_on(h, MON)
    out = h.svc.record(h.tucker, k, "done")
    assert (out["assignee_id"], out["done_by_id"]) == (h.tucker["id"], h.tucker["id"])
    assert h.svc.balance(h.tucker["id"]) == 2
    h.svc.undo(h.tucker, out["id"], "oops")
    assert h.svc.balance(h.tucker["id"]) == 0


def test_members_cant_say_someone_else_did_it_admins_can(h):
    k = open_on(h, MON)
    with pytest.raises(Forbidden):
        h.svc.record(h.tucker, k, "done", done_by=h.mom["id"])
    out = h.svc.record(h.eric, k, "done", done_by=h.mom["id"])
    assert out["done_by_id"] == h.mom["id"] and h.svc.balance(h.mom["id"]) == 2


def test_nothing_to_miss_or_cover(h):
    k = open_on(h, MON)
    with pytest.raises(Invalid):
        h.svc.record(h.eric, k, "failed", note="x", deduct=0)
    with pytest.raises(Invalid):
        h.svc.record(h.eric, k, "covered", note="x", done_by=h.mom["id"])
    with pytest.raises(Forbidden):
        h.svc.record(h.tucker, k, "skipped")
    assert h.svc.record(h.eric, k, "skipped")["status"] == "skipped"


def test_capabilities_offer_done_and_no_swaps(h):
    e = h.svc.calendar_json(h.tucker, MON, MON)[0]
    assert e["person_id"] is None and e["can"] == ["done"]
    admin = h.svc.calendar_json(h.eric, MON, MON)[0]["can"]
    assert {"done", "done_by", "skipped", "give", "skip"} <= set(admin) and "swap" not in admin


def test_log_an_unscheduled_chore_today_and_undo_removes_it(h):
    out = h.svc.log(h.tucker, h.dishes["id"], MON)
    assert (out["status"], out["done_by_id"]) == ("done", h.tucker["id"]) and h.svc.balance(h.tucker["id"]) == 1
    [e] = [e for e in h.svc.calendar(MON, MON) if e.occurrence.chore_id == h.dishes["id"]]
    assert e.outcome["id"] == out["id"] and e.occurrence.person_id == h.tucker["id"]
    h.svc.undo(h.tucker, out["id"], "wrong day")
    assert not [e for e in h.svc.calendar(MON, MON) if e.occurrence.chore_id == h.dishes["id"]]
    assert h.svc.balance(h.tucker["id"]) == 0


def test_members_log_only_themselves_today(h):
    with pytest.raises(Forbidden, match="someone else"):
        h.svc.log(h.tucker, h.dishes["id"], MON, person_id=h.mom["id"])
    with pytest.raises(Forbidden, match="only today"):
        h.svc.log(h.tucker, h.dishes["id"], MON - dt.timedelta(days=1))
    with pytest.raises(Invalid, match="hasn't happened"):
        h.svc.log(h.eric, h.dishes["id"], TUE)
    out = h.svc.log(h.eric, h.dishes["id"], MON - dt.timedelta(days=3), person_id=h.mom["id"], note="Friday")
    assert out["done_by_id"] == h.mom["id"] and h.svc.balance(h.mom["id"]) == 1


def test_migration_10_keeps_rules_and_their_overrides(tmp_path):
    path = str(tmp_path / "v9.db")
    conn = sqlite3.connect(path, isolation_level=None)
    conn.execute("PRAGMA foreign_keys = ON")
    for n, sql in enumerate(schema.MIGRATIONS[:9], start=1):
        for stmt in schema._statements(sql):
            conn.execute(stmt)
        conn.execute(f"PRAGMA user_version = {n}")
    conn.execute("INSERT INTO people (name, email, role) VALUES ('E', 'e@x', 'admin')")
    conn.execute("INSERT INTO chores (title) VALUES ('Dog')")
    conn.execute("INSERT INTO rules (chore_id, person_id, weekdays, available) VALUES (1, 1, '1', '16:00')")
    conn.execute("INSERT INTO overrides (chore_id, date, kind, rule_id) VALUES (1, '2026-10-19', 'skip', 1)")
    conn.close()
    svc = Service(schema.connect(path))
    assert svc.rules()[0].available == dt.time(16)
    assert svc.db.execute("SELECT COUNT(*) FROM overrides").fetchone()[0] == 1, "rebuild didn't cascade"
    assert svc.db.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    svc.db.execute("DELETE FROM rules WHERE id = 1")
    assert svc.db.execute("SELECT COUNT(*) FROM overrides").fetchone()[0] == 0, "cascade still works"
