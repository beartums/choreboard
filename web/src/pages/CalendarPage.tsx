import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, timeWindow, type Chore, type Entry, type Person } from "../api";
import { Avatar } from "../components/Avatar";
import { ChoreIcon } from "../components/ChoreIcon";
import { ErrorNote } from "../components/ErrorNote";
import { LogPanel } from "../components/LogPanel";
import { OccurrencePanel } from "../components/OccurrencePanel";
import { useIsAdmin } from "../me";
import { addDays, addMonths, dayLabel, monthGrid, monthLabel, parse, today, weekStart } from "../dates";

export type View = "agenda" | "week" | "month";

const STATUS_LABEL: Record<string, string> = {
  done: "Done", skipped: "Not needed", failed: "Missed", covered: "Covered", failed_covered: "Missed · covered",
};

function savedView(): View {
  try {
    const v = localStorage.getItem("choreboard.view");
    return v === "week" || v === "month" ? v : "agenda";
  } catch {
    return "agenda";
  }
}

/** The household's calendar: the schedule with every override applied, and
 *  what was recorded -- as an agenda, a week grid or a month grid. Click
 *  anything to act on it. */
export function CalendarPage({ me }: { me: Person }) {
  const [params] = useSearchParams();
  const [view, setViewState] = useState<View>(savedView);
  // Any day in the period shown; ?date= (from a notification) opens there.
  const [anchor, setAnchor] = useState(() => {
    const d = params.get("date");
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : today();
  });
  const [mine, setMine] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [chores, setChores] = useState<Chore[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [points, setPoints] = useState<Record<number, number>>({});
  const [open, setOpen] = useState<Entry | null>(null);
  const [logDay, setLogDay] = useState<string | null>(null);
  const admin = useIsAdmin();
  /** Log a chore on this day? Members: today only; admins: any day so far. */
  const canLog = (d: string) => d <= today() && (admin || d === today());
  const logBtn = (d: string) => canLog(d) && !selecting && (
    <button className="ghost logday" onClick={() => setLogDay(d)} aria-label={`Log a chore on ${dayLabel(d)}`}
      title="Log a chore done this day (scheduled or not)">＋</button>
  );
  const [error, setError] = useState<unknown>(null);
  // Bulk mode: click picks a chore, Ctrl/Cmd-click adds or drops one, Shift-
  // click picks everything between the last one picked and this one. The
  // picks are kept as entries (not ids) so they survive a change of view or
  // period; they are cleared only when an action has been applied.
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<Map<string, Entry>>(new Map());
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [bulkMsg, setBulkMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const setView = (v: View) => {
    setViewState(v);
    try { localStorage.setItem("choreboard.view", v); } catch { /* private mode: fine */ }
  };
  const [from, to] = view === "month" ? monthGrid(anchor) : [weekStart(anchor), addDays(weekStart(anchor), 6)];

  const load = useCallback(async () => {
    try {
      const [e, c, p] = await Promise.all([api.calendar(from, to, mine ? me.id : undefined), api.chores(), api.people()]);
      setEntries(e); setChores(c); setPeople(p);
      // Picks shown again get their latest state (an outcome recorded meanwhile).
      setSel((prev) => {
        if (!prev.size) return prev;
        const next = new Map(prev);
        for (const x of e) if (next.has(x.id)) next.set(x.id, x);
        return next;
      });
      const balances = await Promise.all(p.map((x) => api.points(x.id).then((r) => [x.id, r.balance] as const)));
      setPoints(Object.fromEntries(balances));
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [from, to, mine, me.id]);
  useEffect(() => { load(); }, [load]);

  const step = (n: number) => setAnchor(view === "month" ? addMonths(anchor, n) : addDays(anchor, 7 * n));
  const days = useMemo(() => {
    const out: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  }, [from, to]);
  const byDay = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of entries ?? []) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return m;
  }, [entries]);

  /** A click in bulk mode. Plain: just this one. Ctrl/Cmd: add or drop this
   *  one. Shift: everything from the last one picked to this one, in the
   *  order shown (by day, then as listed). */
  const pick = (e: Entry, how: { shift: boolean; add: boolean }) => {
    const shown = days.flatMap((d) => byDay.get(d) ?? []);
    setSel((prev) => {
      if (how.shift && anchorId) {
        const a = shown.findIndex((x) => x.id === anchorId), b = shown.findIndex((x) => x.id === e.id);
        if (a >= 0 && b >= 0) {
          const next = new Map(prev);
          for (const x of shown.slice(Math.min(a, b), Math.max(a, b) + 1)) next.set(x.id, x);
          return next;
        }
      }
      if (how.add || how.shift) {
        const next = new Map(prev);
        if (next.has(e.id)) next.delete(e.id); else next.set(e.id, e);
        return next;
      }
      return new Map([[e.id, e]]);
    });
    if (!how.shift) setAnchorId(e.id);
  };
  const ctx: ItemCtx = {
    chore: (id) => chores.find((c) => c.id === id),
    person: (id) => people.find((p) => p.id === id),
    open: (e, ev) => (selecting ? pick(e, { shift: !!ev?.shiftKey, add: !!(ev?.ctrlKey || ev?.metaKey) }) : setOpen(e)),
    selected: (id) => sel.has(id),
  };

  const picked = [...sel.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const leave = () => { setSelecting(false); setSel(new Map()); setAnchorId(null); setBulkMsg(""); };
  /** Mark each picked chore done, or take back its outcome -- one call each,
   *  as the panel would make, so Choreboard's own rules decide every one. */
  const bulk = async (what: "done" | "undo", note: string) => {
    const want = what === "done"
      ? picked.filter((e) => !e.outcome && !e.skipped)
      : picked.filter((e) => e.outcome);
    let ok = 0;
    const refused: string[] = [];
    setBusy(true);
    for (const e of want) {
      const name = `${ctx.chore(e.chore_id)?.title ?? "Chore"} (${dayLabel(e.date)})`;
      if (e.can && !e.can.includes(what)) {
        refused.push(`${name}: ${e.cannot?.[what] ?? "not allowed"}`);
        continue;
      }
      try {
        if (what === "done") await api.record(e.id, { status: "done" });
        else await api.undo(e.outcome!.id, note);
        ok += 1;
      } catch (err) {
        refused.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setBusy(false);
    const skipped = picked.length - want.length;
    setBulkMsg([
      `${what === "done" ? "Marked done" : "Undone"}: ${ok}`,
      skipped ? `${skipped} already ${what === "done" ? "recorded or skipped" : "not recorded"}` : "",
      refused.length ? `refused: ${refused.join("; ")}` : "",
    ].filter(Boolean).join(" · "));
    setSel(new Map());      // applied: the picks are done with
    setAnchorId(null);
    load();
  };
  const title = view === "month" ? monthLabel(anchor)
    : `${parse(from).toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${parse(to).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;

  return (
    <section className={view === "agenda" ? "" : "wide"}>
      <div className="calhead">
        <h1>Calendar <span className="muted period">{title}</span></h1>
        <div className="actions">
          <div className="seg" role="group" aria-label="View">
            {(["agenda", "week", "month"] as View[]).map((v) => (
              <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>
            ))}
          </div>
          <button className="ghost" onClick={() => step(-1)} aria-label={view === "month" ? "Previous month" : "Previous week"}>‹</button>
          <button className="ghost" onClick={() => setAnchor(today())}>Today</button>
          <button className="ghost" onClick={() => step(1)} aria-label={view === "month" ? "Next month" : "Next week"}>›</button>
          <label className="inline"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine</label>
          <button className={selecting ? "" : "ghost"} aria-pressed={selecting}
            title="Bulk: click to pick a chore, Ctrl/Cmd-click to add another, Shift-click to pick everything between; then mark them done or not done together"
            onClick={() => (selecting ? leave() : setSelecting(true))}>Bulk</button>
        </div>
      </div>

      <ul className="points" aria-label="Points">
        {people.map((p) => (
          <li key={p.id}><Avatar person={p} size={22} /> {p.name} <strong>{points[p.id] ?? "…"}</strong></li>
        ))}
      </ul>

      <ErrorNote error={error} />
      <div className={selecting ? "selecting" : ""}>
      {entries && view === "agenda" && (
        <ol className="days">
          {days.map((d) => (
            <li key={d} className={d === today() ? "day today" : "day"}>
              <h2>{dayLabel(d)} {logBtn(d)}</h2>
              {(byDay.get(d) ?? []).length === 0 ? <p className="muted">Nothing.</p> : (
                <ul className="list">{(byDay.get(d) ?? []).map((e) => <li key={e.id}><Item e={e} ctx={ctx} /></li>)}</ul>
              )}
            </li>
          ))}
        </ol>
      )}
      {entries && view !== "agenda" && (
        <div className={`grid ${view}`} role="grid" aria-label={view === "month" ? "Month" : "Week"}>
          {days.slice(0, 7).map((d) => <div key={d} className="dow" role="columnheader">
            {parse(d).toLocaleDateString(undefined, { weekday: "short" })}</div>)}
          {days.map((d) => (
            <div key={d} role="gridcell" aria-label={dayLabel(d)}
              className={`cell${d === today() ? " today" : ""}${view === "month" && d.slice(0, 7) !== anchor.slice(0, 7) ? " out" : ""}`}>
              <div className="num">{view === "month" ? parse(d).getDate() : parse(d).toLocaleDateString(undefined, { month: "short", day: "numeric" })}{logBtn(d)}</div>
              {(byDay.get(d) ?? []).map((e) => <Item key={e.id} e={e} ctx={ctx} compact />)}
            </div>
          ))}
        </div>
      )}

      </div>
      {selecting && (
        <BulkBar count={picked.length} busy={busy} message={bulkMsg}
          canDone={picked.filter((e) => !e.outcome && !e.skipped).length}
          canUndo={picked.filter((e) => e.outcome).length}
          onDone={() => bulk("done", "")} onUndo={(note) => bulk("undo", note)}
          onClear={() => { setSel(new Map()); setAnchorId(null); setBulkMsg(""); }} onLeave={leave} />
      )}

      {logDay && (
        <LogPanel date={logDay} me={me} admin={admin} chores={chores} people={people}
          onClose={() => setLogDay(null)} onChanged={() => { setLogDay(null); load(); }} />
      )}
      {open && (
        <OccurrencePanel entry={open} me={me} chores={chores} people={people}
          onClose={() => setOpen(null)} onChanged={() => { setOpen(null); load(); }} />
      )}
    </section>
  );
}

interface ItemCtx {
  chore: (id: number) => Chore | undefined;
  person: (id: number | null) => Person | undefined;
  open: (e: Entry, ev?: React.MouseEvent) => void;
  selected: (id: string) => boolean;
}

/** The bar while selecting: how many, and what to do with them. An undo needs
 *  a reason (Choreboard records one), asked for here once for them all. */
function BulkBar({ count, busy, message, canDone, canUndo, onDone, onUndo, onClear, onLeave }: {
  count: number; busy: boolean; message: string; canDone: number; canUndo: number;
  onDone: () => void; onUndo: (note: string) => void; onClear: () => void; onLeave: () => void;
}) {
  const [note, setNote] = useState("Undone together");
  return (
    <div className="bulkbar" role="region" aria-label="Selected chores">
      <strong>{count} selected</strong>
      <span className="muted hint">{count ? "Kept across views until you apply an action." : "Click a chore; Ctrl/Cmd-click adds another; Shift-click picks everything between."}</span>
      <button disabled={busy || !canDone} onClick={onDone} title={`Mark ${canDone} done`}>Mark done{canDone ? ` (${canDone})` : ""}</button>
      <label className="inline undo-note">Why
        <input aria-label="Why undo" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button className="ghost" disabled={busy || !canUndo || !note.trim()} onClick={() => onUndo(note)}
        title={`Take back ${canUndo} recorded outcome${canUndo === 1 ? "" : "s"}`}>Mark not done{canUndo ? ` (${canUndo})` : ""}</button>
      <button className="ghost" disabled={busy || !count} onClick={onClear}>Clear</button>
      <button className="ghost" onClick={onLeave}>Finish</button>
      {message && <p className="bulkmsg" role="status">{message}</p>}
    </div>
  );
}

/** One occurrence. Full in the agenda; a chip (icon, person, state) in the grids. */
function Item({ e, ctx, compact }: { e: Entry; ctx: ItemCtx; compact?: boolean }) {
  const c = ctx.chore(e.chore_id);
  // Covered: show the person who DID it; whose it was goes in the detail.
  const doer = e.outcome?.done_by_id;
  const covered = !!e.outcome && (e.outcome.status === "covered" || e.outcome.status === "failed_covered")
    && doer != null && doer !== e.person_id;
  // Anyone's: show whoever did it, once someone has.
  const anyone = e.person_id === null;
  const p = ctx.person(covered || (anyone && doer != null) ? doer! : e.person_id);
  const pname = p?.name ?? (anyone ? "Anyone" : "?");
  const forWhom = covered ? ctx.person(e.person_id)?.name : null;
  const moved = e.scheduled_person_id != null;
  const cls = `occ${compact ? " chip" : ""}${e.skipped ? " skipped" : ""}${e.outcome ? ` st-${e.outcome.status}` : ""}${ctx.selected(e.id) ? " sel" : ""}`;
  const logged = !!e.group_id?.startsWith("log_");
  const state = e.skipped ? "Skipped" : e.outcome ? (logged ? "Logged" : STATUS_LABEL[e.outcome.status])
    : e.pending_swap ? "Swap pending" : e.group_id ? "Swapped" : "";
  if (compact) {
    return (
      <button className={cls} onClick={(ev) => ctx.open(e, ev)} data-occ={e.id} aria-pressed={ctx.selected(e.id) || undefined}
        aria-label={`${c?.title ?? "Chore"}, ${pname}${covered ? ` for ${forWhom}` : ""}${state ? `, ${state}` : ""}`}
        title={`${c?.title ?? "Chore"} — ${pname}${timeWindow(e.available, e.due) ? `, ${timeWindow(e.available, e.due)}` : ""}${state ? ` (${state})` : ""}`}>
        <ChoreIcon icon={c?.icon} bg={c?.icon_bg} className="chipicon" />
        <Avatar person={p} size={18} />
        <span className="chipname">{pname}</span>
        {state && <span className="chipstate" aria-hidden>{e.outcome ? "✓" : e.skipped ? "–" : e.pending_swap ? "⇄?" : "⇄"}</span>}
      </button>
    );
  }
  return (
    <button className={cls} onClick={(ev) => ctx.open(e, ev)} data-occ={e.id} aria-pressed={ctx.selected(e.id) || undefined}>
      <ChoreIcon icon={c?.icon} bg={c?.icon_bg} />
      <span className="grow">
        <strong>{c?.title ?? `Chore ${e.chore_id}`}</strong>
        <span className="muted block">
          <Avatar person={p} size={18} /> {pname}{anyone && doer != null && " (was anyone's)"}
          {timeWindow(e.available, e.due) && ` · ${timeWindow(e.available, e.due)}`}
          {moved && ` · instead of ${ctx.person(e.scheduled_person_id)?.name}`}
          {covered && (e.outcome!.status === "covered" ? ` · covering for ${forWhom}` : ` · ${forWhom} missed it`)}
          {e.source === "override" && !moved && !e.skipped && e.rule_id == null && !logged && " · extra"}
          {e.unscheduled && " · no longer scheduled"}
        </span>
      </span>
      {state && <span className={`badge${(e.group_id || e.pending_swap) && !e.outcome && !e.skipped ? " swap" : ""}${e.pending_swap ? " tentative" : ""}`}>{state}</span>}
    </button>
  );
}
