import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import type { Entry, Person } from "../api";
import { addDays, today, weekStart } from "../dates";
import { fakeApi, type FakeState } from "../test/fakeApi";
import { CalendarPage } from "./CalendarPage";

const P = (id: number, name: string): Person => ({ id, name, color: "", email: `${name.toLowerCase()}@x`, role: "member", active: 1 });
const ERIC = { ...P(1, "Eric"), role: "admin" as const };
const PEOPLE = [ERIC, P(2, "Tucker"), P(3, "Cass"), P(4, "Mom")];
const MON = weekStart(today());

function entry(dayOffset: number, person: number, extra: Partial<Entry> = {}): Entry {
  const date = addDays(MON, dayOffset);
  return { id: `7:${date}:rule:${person}`, chore_id: 7, date, person_id: person, available: null, due: "18:00", source: "rule",
           rule_id: person, scheduled_person_id: null, override_id: null, skipped: false, reason: "", group_id: null,
           outcome: null, ...extra };
}

let s: FakeState;
beforeEach(() => {
  localStorage.clear();
  s = fakeApi({
    people: PEOPLE,
    chores: [{ id: 7, title: "Walk the dog", description: "", icon: "🐕", points: 3, active: 1 }],
    // Tucker Mon/Wed, Cass Tue/Sat, Mom Thu/Fri, Eric Sun -- and next week's Sunday too.
    entries: [entry(0, 2), entry(1, 3), entry(2, 2), entry(3, 4), entry(4, 4), entry(5, 3), entry(6, 1), entry(9, 2), entry(13, 1)],
    balances: { 2: 9 },
  });
});

const show = () => render(<MemoryRouter><CalendarPage me={ERIC} /></MemoryRouter>);
const open = async (dayOffset: number) => {
  const e = s.entries.find((x) => x.date === addDays(MON, dayOffset))!;
  const who = PEOPLE.find((p) => p.id === e.person_id)!.name;
  const buttons = await screen.findAllByRole("button", { name: new RegExp(`Walk the dog.*${who}`) });
  await userEvent.click(buttons[0]);
  return screen.findByRole("dialog");
};

describe("calendar", () => {
  it("shows the week's rotation and everyone's points", async () => {
    show();
    expect(await screen.findAllByRole("button", { name: /Walk the dog/ })).toHaveLength(7);
    expect(within(screen.getByRole("list", { name: "Points" })).getByText("9")).toBeInTheDocument();
  });

  it("shows avatars on chips and in the points list when people have one, the dots when not", async () => {
    s.people = PEOPLE.map((p) => (p.id === 2 ? { ...p, color: "mint", avatar_url: "https://pics.example/u/tucker/avatar" } : p));
    localStorage.setItem("choreboard.view", "week");
    show();
    await screen.findAllByRole("button", { name: /Walk the dog/ });
    const pics = screen.getAllByRole("img", { name: "Tucker" });
    expect(pics.length).toBe(3);                      // Monday, Wednesday, the points list
    expect(pics[0].parentElement).toHaveClass("avatar", "c-mint");
    expect(screen.queryAllByRole("img", { name: "Cass" })).toHaveLength(0);
    expect(document.querySelectorAll(".occ.chip .swatch").length).toBe(5);
  });

  it("records 'I did it'", async () => {
    show();
    const panel = await open(6);                      // Eric's Sunday
    await userEvent.click(within(panel).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(s.calls).toContainEqual(expect.objectContaining(
      { method: "POST", path: `/api/occurrences/7:${addDays(MON, 6)}:rule:1/outcome`, body: { status: "done" } })));
  });

  it("'missed' asks for a reason and defaults the deduction to the chore's points", async () => {
    show();
    const panel = await open(0);                      // Tucker's Monday
    await userEvent.click(within(panel).getByRole("button", { name: "Missed" }));
    const record = within(panel).getByRole("button", { name: "Record" });
    expect(record).toBeDisabled();
    expect(within(panel).getByLabelText(/Points to take from Tucker/)).toHaveValue(3);
    await userEvent.clear(within(panel).getByLabelText(/Points to take/));
    await userEvent.type(within(panel).getByLabelText(/Points to take/), "1");
    await userEvent.type(within(panel).getByLabelText("Why"), "forgot");
    await userEvent.click(record);
    await waitFor(() => expect(s.calls.find((c) => c.path.endsWith("/outcome"))?.body)
      .toEqual({ status: "failed", note: "forgot", deduct: 1 }));
  });

  it("'someone else did it' credits the person who covered", async () => {
    show();
    const panel = await open(3);                      // Mom's Thursday
    await userEvent.click(within(panel).getByRole("button", { name: "Someone else did it" }));
    await userEvent.selectOptions(within(panel).getByLabelText("Who did it"), "Cass");
    await userEvent.type(within(panel).getByLabelText("Why"), "Mom at work");
    await userEvent.click(within(panel).getByRole("button", { name: "Record" }));
    await waitFor(() => expect(s.calls.find((c) => c.path.endsWith("/outcome"))!.body)
      .toEqual({ status: "covered", note: "Mom at work", done_by: 3 }));
  });

  it("swaps by person, then chore, then day, and asks why", async () => {
    show();
    const panel = await open(6);                      // Eric's Sunday
    await userEvent.click(within(panel).getByRole("button", { name: "Swap" }));
    const whose = await within(panel).findByRole("group", { name: "Whose" });
    // Only other people's days are offered (not Eric's own next Sunday).
    const names = within(whose).getAllByRole("button").map((b) => b.textContent);
    expect(names).not.toContain("Eric");
    const from = today() < addDays(MON, 6) ? today() : addDays(MON, 6);
    const target = s.entries.filter((e) => e.person_id !== 1 && e.date >= from && e.date >= today())[0];
    const who = PEOPLE.find((p) => p.id === target.person_id)!.name;
    await userEvent.click(within(whose).getByRole("button", { name: who }));
    await userEvent.click(within(within(panel).getByRole("group", { name: "Which chore" })).getByRole("button", { name: "🐕 Walk the dog" }));
    const days = within(panel).getByRole("radiogroup", { name: "Which day" });
    await userEvent.click(within(days).getAllByRole("radio")[0]);
    await userEvent.type(within(panel).getByLabelText("Why"), "Eric away Sunday");
    await userEvent.click(within(panel).getByRole("button", { name: "Swap" }));
    await waitFor(() => expect(s.calls.find((c) => c.path === "/api/swaps")!.body).toEqual(
      { a: `7:${addDays(MON, 6)}:rule:1`, b: target.id, reason: "Eric away Sunday" }));
    // Reloaded: a "Swapped" badge on each swapped day that's in this week. The
    // partner can be next week's (late in the week it's the only choice ahead).
    const onScreen = [addDays(MON, 6), target.date].filter((d) => d <= addDays(MON, 6)).length;
    expect(await screen.findAllByText("Swapped")).toHaveLength(onScreen);
  });

  it("the last step is a small calendar: only swappable days can be picked; week, month or agenda", async () => {
    localStorage.clear();
    show();
    const panel = await open(6);                      // Eric's Sunday
    await userEvent.click(within(panel).getByRole("button", { name: "Swap" }));
    await userEvent.click(within(await within(panel).findByRole("group", { name: "Whose" })).getByRole("button", { name: "Tucker" }));
    await userEvent.click(within(within(panel).getByRole("group", { name: "Which chore" })).getByRole("button", { name: "🐕 Walk the dog" }));
    const cal = within(panel).getByRole("radiogroup", { name: "Which day" });
    const tuckers = s.entries.filter((e) => e.person_id === 2 && e.date >= today());
    // Month view by default; Tucker's days in this month are the only buttons.
    expect(within(cal).getAllByRole("radio").length).toBeGreaterThan(0);
    expect(within(cal).getAllByRole("radio").length).toBeLessThanOrEqual(tuckers.length);
    await userEvent.click(within(panel).getByRole("button", { name: "Agenda" }));
    expect(within(within(panel).getByRole("radiogroup", { name: "Which day" })).getAllByRole("radio")).toHaveLength(tuckers.length);
    await userEvent.click(within(panel).getByRole("button", { name: "Week" }));
    expect(within(panel).getByRole("button", { name: "Next week" })).toBeInTheDocument();
  });

  it("can find a swap by chore first", async () => {
    show();
    const panel = await open(6);
    await userEvent.click(within(panel).getByRole("button", { name: "Swap" }));
    await userEvent.click(await within(panel).findByRole("button", { name: "Chore" }));
    await userEvent.click(within(within(panel).getByRole("group", { name: "Which chore" })).getByRole("button", { name: "🐕 Walk the dog" }));
    expect(within(within(panel).getByRole("group", { name: "Whose" })).getAllByRole("button").length).toBeGreaterThan(0);
  });

  it("a recorded day offers undo, with a reason", async () => {
    s.entries[0].outcome = { id: 55, status: "done", assignee_id: 2, done_by_id: 2, note: "", recorded_by: 2, recorded_at: "" };
    show();
    const panel = await open(0);
    expect(within(panel).getByText("Done by Tucker")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Missed" })).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: "Undo" }));
    expect(within(panel).getByRole("button", { name: "Undo" })).toBeDisabled();       // the form's, until a reason
  });

  it("navigates weeks and filters to mine", async () => {
    show();
    await screen.findAllByRole("button", { name: /Walk the dog/ });
    await userEvent.click(screen.getByRole("checkbox", { name: /Only mine/ }));
    await waitFor(() => expect(s.calls.some((c) => c.path.includes("person_id=1"))).toBe(true));
    await userEvent.click(screen.getByRole("button", { name: "Next week" }));
    await waitFor(() => expect(s.calls.some((c) => c.path.includes(`from=${addDays(MON, 7)}`))).toBe(true));
  });

  it("closes on Escape", async () => {
    show();
    await open(0);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});


describe("calendar views", () => {
  it("week view: seven columns, a chip per chore, the same panel on click", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Week" }));
    const grid = await screen.findByRole("grid", { name: "Week" });
    expect(within(grid).getAllByRole("columnheader")).toHaveLength(7);
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(7);
    const chip = within(grid).getAllByRole("button", { name: /Walk the dog, Eric/ })[0];
    await userEvent.click(chip);
    expect(await screen.findByRole("dialog", { name: /Walk the dog/ })).toBeInTheDocument();
  });

  it("month view: whole weeks covering the month, remembered next time", async () => {
    const { unmount } = show();
    await userEvent.click(await screen.findByRole("button", { name: "Month" }));
    const grid = await screen.findByRole("grid", { name: "Month" });
    const cells = within(grid).getAllByRole("gridcell");
    expect(cells.length % 7).toBe(0);
    expect(cells.length).toBeGreaterThanOrEqual(28);
    await waitFor(() => expect(s.calls.some((c) => c.path.startsWith("/api/calendar") && c.path.includes("from=")
      && !c.path.includes(`from=${MON}&to=${addDays(MON, 6)}`))).toBe(true));
    unmount();
    show();
    expect(await screen.findByRole("grid", { name: "Month" })).toBeInTheDocument();
  });

  it("month view steps a month at a time", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Month" }));
    await userEvent.click(screen.getByRole("button", { name: "Next month" }));
    const next = new Date(); next.setDate(1); next.setMonth(next.getMonth() + 1);
    const label = next.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    expect(await screen.findByRole("heading", { name: new RegExp(label) })).toBeInTheDocument();
  });
});


describe("recorded but unscheduled", () => {
  it("still shows, flagged, and can be undone", async () => {
    s.entries.push({ ...entry(0, 3), id: "7:" + addDays(MON, 0) + ":rule:99", unscheduled: true,
      outcome: { id: 77, status: "done", assignee_id: 3, done_by_id: 3, note: "", recorded_by: 3, recorded_at: "" } });
    show();
    expect(await screen.findByText(/no longer scheduled/)).toBeInTheDocument();
    const btn = screen.getByText(/no longer scheduled/).closest("button")!;
    await userEvent.click(btn);
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByText(/no longer on the schedule/)).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });
});

describe("calendar ?date=", () => {
  it("opens on the week of the given date", async () => {
    render(<MemoryRouter initialEntries={["/calendar?date=2027-01-20"]}><CalendarPage me={ERIC} /></MemoryRouter>);
    await waitFor(() => expect(s.calls.some((c) => c.path.startsWith("/api/calendar?from=2027-01-18&to=2027-01-24"))).toBe(true));
  });
});


describe("what the server says I can do", () => {
  it("offers only the allowed actions, with the reason for done", async () => {
    s.entries[0].can = ["propose_swap"];
    s.entries[0].cannot = { done: "opens at 4 PM" };
    show();
    const panel = await open(0);
    expect(within(panel).queryByRole("button", { name: "Mark done" })).toBeNull();
    expect(within(panel).getByText("Done: opens at 4 PM.")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Missed" })).toBeNull();
    expect(within(panel).getByRole("button", { name: "Ask to swap" })).toBeInTheDocument();
  });

  it("a pending swap shows as tentative with approve/decline for the person asked", async () => {
    s.entries[6].pending_swap = { id: 9, from_person: 2, to_person: 1, with: s.entries[0].id, reason: "practice", side: "to" };
    s.entries[6].can = ["approve_swap", "decline_swap"];
    show();
    expect(await screen.findAllByText("Swap pending")).not.toHaveLength(0);
    const panel = await open(6);
    expect(within(panel).getByText(/Nothing changes until Eric approves/)).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Approve swap" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Decline" })).toBeInTheDocument();
  });

  it("a member asks someone to take their chore; it shows as a pending hand-off", async () => {
    const TUCKER = PEOPLE[1];
    s.me = { ...s.me, person: TUCKER };
    s.entries[0].can = ["propose_swap", "propose_give"];
    render(<MemoryRouter><CalendarPage me={TUCKER} /></MemoryRouter>);
    const panel = await open(0);
    await userEvent.click(within(panel).getByRole("button", { name: "Ask someone to take it" }));
    await userEvent.selectOptions(within(panel).getByLabelText("Ask"), "Mom");
    await userEvent.type(within(panel).getByLabelText("Why"), "practice");
    await userEvent.click(within(panel).getByRole("button", { name: "Ask them" }));
    await waitFor(() => expect(s.calls.find((c) => c.path === "/api/swap-requests/give")?.body)
      .toEqual({ key: s.entries[0].id, person_id: 4, reason: "practice" }));
  });

  it("an admin's change to a pending day asks whether to approve or decline it first", async () => {
    s.entries[6].pending_swap = { id: 9, from_person: 2, to_person: 1, with: s.entries[0].id, reason: "practice", side: "to" };
    s.entries[6].can = ["approve_swap", "decline_swap", "skip", "give", "swap", "failed"];
    show();
    const panel = await open(6);
    await userEvent.click(within(panel).getByRole("button", { name: "Skip this day" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Skip this date" }));
    expect(await within(panel).findByText(/Doing this settles it first/)).toBeInTheDocument();
    expect(within(panel).getByText(/Tucker asked Eric — practice/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Decline it, then do this" }));
    await waitFor(() => expect(s.calls.filter((c) => c.path.endsWith("/skip")).map((c) => (c.body as any).pending))
      .toEqual([undefined, "decline"]));
  });
});


describe("covered chores", () => {
  it("show the person who did it, and whose it was", async () => {
    s.entries[0].outcome = { id: 5, status: "covered", assignee_id: 2, done_by_id: 3, note: "practice", recorded_by: 1, recorded_at: "" };
    show();
    const btn = (await screen.findAllByRole("button", { name: /Walk the dog/ }))[0];
    expect(btn).toHaveTextContent("Cass");
    expect(btn).toHaveTextContent("covering for Tucker");
  });
});


describe("undoing a swap", () => {
  it("a member asks; the panel says why when they can't", async () => {
    s.entries[6] = { ...s.entries[6], group_id: "sw_1", source: "override", override_id: 3, scheduled_person_id: 2,
                     can: ["request_undo"], cannot: {} };
    show();
    const panel = await open(6);
    await userEvent.click(within(panel).getByRole("button", { name: "Ask to undo the swap" }));
    expect(within(panel).getByLabelText("Why undo the swap?")).toBeInTheDocument();
  });

  it("an older swap under a newer one says to undo that first", async () => {
    s.entries[6] = { ...s.entries[6], group_id: "sw_1", can: [], cannot: { undo_swap: "a later swap on Sun Oct 25 has to be undone first" } };
    show();
    const panel = await open(6);
    expect(within(panel).getByText(/Undo swap: a later swap on Sun Oct 25 has to be undone first\./)).toBeInTheDocument();
  });
});

describe("bulk", () => {
  const chip = (dayOffset: number) => {
    const e = s.entries.find((x) => x.date === addDays(MON, dayOffset))!;
    return document.querySelector<HTMLElement>(`[data-occ="${e.id}"]`)!;
  };
  const start = async () => {
    show();
    await screen.findAllByRole("button", { name: /Walk the dog/ });
    await userEvent.click(screen.getByRole("button", { name: "Bulk" }));
    return screen.getByRole("region", { name: "Selected chores" });
  };

  it("click picks one; Ctrl-click adds another; Shift-click picks everything between; no panel opens", async () => {
    const bar = await start();
    const user = userEvent.setup();
    await user.click(chip(0));
    expect(within(bar).getByText("1 selected")).toBeInTheDocument();
    await user.click(chip(1));
    expect(within(bar).getByText("1 selected")).toBeInTheDocument();     // a plain click: just this one
    expect(chip(0)).not.toHaveClass("sel");
    await user.keyboard("{Control>}"); await user.click(chip(4)); await user.keyboard("{/Control}");
    expect(within(bar).getByText("2 selected")).toBeInTheDocument();
    await user.keyboard("{Shift>}"); await user.click(chip(6)); await user.keyboard("{/Shift}");
    expect(within(bar).getByText("4 selected")).toBeInTheDocument();     // 1, then 4..6
    expect([1, 4, 5, 6].every((d) => chip(d).classList.contains("sel"))).toBe(true);
    expect(chip(2)).not.toHaveClass("sel");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(within(bar).getByRole("button", { name: /Mark done \(4\)/ }));
    await waitFor(() => expect(within(bar).getByRole("status")).toHaveTextContent("Marked done: 4"));
    expect(within(bar).getByText("0 selected")).toBeInTheDocument();     // applied: cleared
  });

  it("picks are kept when the view or the week changes, and act on all of them", async () => {
    const bar = await start();
    const user = userEvent.setup();
    await user.click(chip(0));
    await user.click(screen.getByRole("button", { name: "Next week" }));
    await screen.findAllByRole("button", { name: /Walk the dog/ });
    await user.keyboard("{Control>}"); await user.click(chip(9)); await user.keyboard("{/Control}");
    await user.click(screen.getByRole("button", { name: "Week" }));
    expect(within(bar).getByText("2 selected")).toBeInTheDocument();
    await user.click(within(bar).getByRole("button", { name: /Mark done \(2\)/ }));
    await waitFor(() => expect(within(bar).getByRole("status")).toHaveTextContent("Marked done: 2"));
    expect(s.calls.filter((c) => /outcome$/.test(c.path)).map((c) => c.path)).toEqual(
      [`/api/occurrences/7:${addDays(MON, 0)}:rule:2/outcome`, `/api/occurrences/7:${addDays(MON, 9)}:rule:2/outcome`]);
  });

  it("Mark not done takes back each outcome, with the reason given once", async () => {
    s.entries[0].outcome = { id: 50, status: "done", assignee_id: 2, done_by_id: 2, note: "", recorded_by: 1, recorded_at: "x" };
    s.entries[1].outcome = { id: 51, status: "done", assignee_id: 3, done_by_id: 3, note: "", recorded_by: 1, recorded_at: "x" };
    const bar = await start();
    const user = userEvent.setup();
    await user.click(chip(0));
    await user.keyboard("{Shift>}"); await user.click(chip(2)); await user.keyboard("{/Shift}");
    expect(within(bar).getByRole("button", { name: /Mark done \(1\)/ })).toBeInTheDocument();
    const why = within(bar).getByLabelText("Why undo");
    await user.clear(why); await user.type(why, "wrong week");
    await user.click(within(bar).getByRole("button", { name: /Mark not done \(2\)/ }));
    await waitFor(() => expect(within(bar).getByRole("status")).toHaveTextContent("Undone: 2 · 1 already not recorded"));
    expect(s.calls.filter((c) => /undo$/.test(c.path)).map((c) => c.body)).toEqual([{ note: "wrong week" }, { note: "wrong week" }]);
  });

  it("a chore you may not mark is listed with why, not tried", async () => {
    s.entries[0] = { ...s.entries[0], can: [], cannot: { done: "opens at 4 PM" } };
    const bar = await start();
    await userEvent.click(chip(0));
    await userEvent.click(within(bar).getByRole("button", { name: /Mark done/ }));
    await waitFor(() => expect(within(bar).getByRole("status")).toHaveTextContent(/refused: Walk the dog .*: opens at 4 PM/));
    expect(s.calls.some((c) => /outcome$/.test(c.path))).toBe(false);
  });

  it("logs a chore done today, and shows an anyone's chore as Anyone", async () => {
    s.entries.push(entry(1, 0, { id: `7:${addDays(MON, 1)}:rule:99`, person_id: null, rule_id: 99 }));
    show();
    expect(await screen.findAllByRole("button", { name: /Walk the dog.*Anyone/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: /Log a chore on/ }));   // members: today only
    const panel = await screen.findByRole("dialog", { name: "Log a chore" });
    await userEvent.type(within(panel).getByLabelText("Note"), "after dinner");
    await userEvent.click(within(panel).getByRole("button", { name: "Log it" }));
    await waitFor(() => expect(s.calls.find((c) => c.path === "/api/log")?.body).toEqual(
      { chore_id: 7, date: today(), person_id: 1, note: "after dinner" }));
  });
});
