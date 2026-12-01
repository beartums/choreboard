import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, timeWindow, type Chore, type Entry, type Person } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { OccurrencePanel } from "../components/OccurrencePanel";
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
  const [error, setError] = useState<unknown>(null);
  // Bulk: Select (or a drag on the calendar) picks chores; the bar acts on them all.
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [bulkMsg, setBulkMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const setView = (v: View) => {
    setViewState(v);
    try { localStorage.setItem("choreboard.view", v); } catch { /* private mode: fine */ }
  };
  const [from, to] = view === "month" ? monthGrid(anchor) : [weekStart(anchor), addDays(weekStart(anchor), 6)];

  const load = useCallback(async () => {
    try {
      const [e, c, p] = await Promise.all([api.calendar(from, to, mine ? me.id : undefined), api.chores(), api.people()]);
      setEntries(e); setChores(c); setPeople(p);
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

  const toggle = (id: string) => setSel((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const ctx: ItemCtx = {
    chore: (id) => chores.find((c) => c.id === id),
    person: (id) => people.find((p) => p.id === id),
    open: (e) => (selecting ? toggle(e.id) : setOpen(e)),
    selected: (id) => sel.has(id),
  };

  // A drag on the calendar draws a box; every chore it touches is selected
  // (Shift or Cmd/Ctrl adds to what is already selected). It starts off a
  // chore, so clicks still open chores; under 5px it is a click, not a box.
  const onPointerDown = (ev: React.PointerEvent) => {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest("button, a, input, select, textarea")) return;
    const sx = ev.clientX, sy = ev.clientY, add = ev.shiftKey || ev.metaKey || ev.ctrlKey;
    let moved = false;
    const move = (e: PointerEvent) => {
      const w = e.clientX - sx, h = e.clientY - sy;
      if (!moved && Math.abs(w) < 5 && Math.abs(h) < 5) return;
      moved = true;
      setBox({ x: Math.min(sx, e.clientX), y: Math.min(sy, e.clientY), w: Math.abs(w), h: Math.abs(h) });
    };
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setBox(null);
      if (!moved) return;
      const r = { l: Math.min(sx, e.clientX), t: Math.min(sy, e.clientY), r: Math.max(sx, e.clientX), b: Math.max(sy, e.clientY) };
      const hit: string[] = [];
      bodyRef.current?.querySelectorAll<HTMLElement>("[data-occ]").forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.right >= r.l && b.left <= r.r && b.bottom >= r.t && b.top <= r.b) hit.push(el.dataset.occ!);
      });
      setSelecting(true);
      setSel((prev) => new Set(add ? [...prev, ...hit] : hit));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const picked = (entries ?? []).filter((e) => sel.has(e.id));
  const leave = () => { setSelecting(false); setSel(new Set()); setBulkMsg(""); };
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
    setSel(new Set());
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
            title="Pick several chores (or drag a box over them) to mark them done or not done together"
            onClick={() => (selecting ? leave() : setSelecting(true))}>Select</button>
        </div>
      </div>

      <ul className="points" aria-label="Points">
        {people.map((p) => (
          <li key={p.id}><span className={`swatch c-${p.color || "none"}`} aria-hidden /> {p.name} <strong>{points[p.id] ?? "…"}</strong></li>
        ))}
      </ul>

      <ErrorNote error={error} />
      <div ref={bodyRef} onPointerDown={onPointerDown} className={selecting ? "selecting" : ""}>
      {entries && view === "agenda" && (
        <ol className="days">
          {days.map((d) => (
            <li key={d} className={d === today() ? "day today" : "day"}>
              <h2>{dayLabel(d)}</h2>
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
              <div className="num">{view === "month" ? parse(d).getDate() : parse(d).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</div>
              {(byDay.get(d) ?? []).map((e) => <Item key={e.id} e={e} ctx={ctx} compact />)}
            </div>
          ))}
        </div>
      )}

      </div>
      {box && <div className="marquee" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} aria-hidden />}
      {selecting && (
        <BulkBar count={picked.length} busy={busy} message={bulkMsg}
          canDone={picked.filter((e) => !e.outcome && !e.skipped).length}
          canUndo={picked.filter((e) => e.outcome).length}
          onDone={() => bulk("done", "")} onUndo={(note) => bulk("undo", note)}
          onClear={() => { setSel(new Set()); setBulkMsg(""); }} onLeave={leave} />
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
  open: (e: Entry) => void;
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
      <span className="muted hint">{count ? "" : "Click chores, or drag a box over them."}</span>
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
  const p = ctx.person(covered ? doer! : e.person_id);
  const forWhom = covered ? ctx.person(e.person_id)?.name : null;
  const moved = e.scheduled_person_id != null;
  const cls = `occ${compact ? " chip" : ""}${e.skipped ? " skipped" : ""}${e.outcome ? ` st-${e.outcome.status}` : ""}${ctx.selected(e.id) ? " sel" : ""}`;
  const state = e.skipped ? "Skipped" : e.outcome ? STATUS_LABEL[e.outcome.status] : e.pending_swap ? "Swap pending"
    : e.group_id ? "Swapped" : "";
  if (compact) {
    return (
      <button className={cls} onClick={() => ctx.open(e)} data-occ={e.id} aria-pressed={ctx.selected(e.id) || undefined}
        aria-label={`${c?.title ?? "Chore"}, ${p?.name ?? "?"}${covered ? ` for ${forWhom}` : ""}${state ? `, ${state}` : ""}`}
        title={`${c?.title ?? "Chore"} — ${p?.name}${timeWindow(e.available, e.due) ? `, ${timeWindow(e.available, e.due)}` : ""}${state ? ` (${state})` : ""}`}>
        <span aria-hidden>{c?.icon || "•"}</span>
        <span className={`swatch c-${p?.color || "none"}`} aria-hidden />
        <span className="chipname">{p?.name}</span>
        {state && <span className="chipstate" aria-hidden>{e.outcome ? "✓" : e.skipped ? "–" : e.pending_swap ? "⇄?" : "⇄"}</span>}
      </button>
    );
  }
  return (
    <button className={cls} onClick={() => ctx.open(e)} data-occ={e.id} aria-pressed={ctx.selected(e.id) || undefined}>
      <span className="icon" aria-hidden>{c?.icon || "•"}</span>
      <span className="grow">
        <strong>{c?.title ?? `Chore ${e.chore_id}`}</strong>
        <span className="muted block">
          <span className={`swatch c-${p?.color || "none"}`} aria-hidden /> {p?.name ?? "?"}
          {timeWindow(e.available, e.due) && ` · ${timeWindow(e.available, e.due)}`}
          {moved && ` · instead of ${ctx.person(e.scheduled_person_id)?.name}`}
          {covered && (e.outcome!.status === "covered" ? ` · covering for ${forWhom}` : ` · ${forWhom} missed it`)}
          {e.source === "override" && !moved && !e.skipped && e.rule_id == null && " · extra"}
          {e.unscheduled && " · no longer scheduled"}
        </span>
      </span>
      {state && <span className={`badge${(e.group_id || e.pending_swap) && !e.outcome && !e.skipped ? " swap" : ""}${e.pending_swap ? " tentative" : ""}`}>{state}</span>}
    </button>
  );
}
