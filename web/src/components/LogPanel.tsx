import { useEffect, useState, type FormEvent } from "react";
import { api, type Chore, type Person } from "../api";
import { dayLabel } from "../dates";
import { ErrorNote } from "./ErrorNote";

/** Say a chore was done on a day, scheduled or not. Members log their own,
 *  today; admins anyone's, any day up to today (the server enforces both). */
export function LogPanel({ date, me, admin, chores, people, onClose, onChanged }: {
  date: string; me: Person; admin: boolean; chores: Chore[]; people: Person[];
  onClose: () => void; onChanged: () => void;
}) {
  const [chore, setChore] = useState<number | "">(chores[0]?.id ?? "");
  const [who, setWho] = useState<number>(me.id);
  const [note, setNote] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (chore === "") return;
    setBusy(true); setError(null);
    try {
      await api.logChore({ chore_id: chore, date, person_id: who, note: note.trim() });
      onChanged();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <div className="backdrop" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Log a chore" className="panel card stack" onClick={(e) => e.stopPropagation()}>
        <div className="row-plain">
          <h2 className="grow">Log a chore <span className="muted">{dayLabel(date)}</span></h2>
          <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form className="stack" onSubmit={submit}>
          <label>Chore
            <select value={chore} onChange={(e) => setChore(Number(e.target.value))} required autoFocus>
              {chores.map((c) => <option key={c.id} value={c.id}>{c.icon ? `${c.icon} ` : ""}{c.title} ({c.points} pt{c.points === 1 ? "" : "s"})</option>)}
            </select>
          </label>
          {admin && (
            <label>Who did it
              <select value={who} onChange={(e) => setWho(Number(e.target.value))}>
                {people.map((p) => <option key={p.id} value={p.id}>{p.id === me.id ? `${p.name} (me)` : p.name}</option>)}
              </select>
            </label>
          )}
          <label>Note<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="optional" /></label>
          <p className="muted">It goes on the calendar as done, and {admin && who !== me.id ? "they get" : "you get"} its points.</p>
          <ErrorNote error={error} />
          <div className="actions">
            <button type="submit" disabled={busy || chore === ""}>Log it</button>
            <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
}
