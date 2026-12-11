import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, describeRule, type Chore, type Person, type Rule } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { ChoreIcon } from "../components/ChoreIcon";
import { IconPicker } from "../components/IconPicker";
import { useIsAdmin } from "../me";

/** Every chore, with who does it when -- the household's default week. */
export function ChoresPage() {
  const [chores, setChores] = useState<Chore[] | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => {
    Promise.all([api.chores(), api.rules(), api.people()]).then(([c, r, p]) => {
      setChores(c); setRules(r); setPeople(p);
    }, setError);
  }, []);
  useEffect(load, [load]);

  const name = (id: number | null) => id === null ? "Anyone" : people.find((p) => p.id === id)?.name ?? `#${id}`;
  const admin = useIsAdmin();

  return (
    <section>
      <h1>Chores</h1>
      <ErrorNote error={error} />
      {chores && chores.length === 0 && <p className="muted">No chores yet. Add the first one below.</p>}
      {chores && (
        <ul className="list" aria-label="Chores">
          {chores.map((c) => {
            const mine = rules.filter((r) => r.chore_id === c.id);
            return (
              <li key={c.id}>
                <Link to={`/chores/${c.id}`} className="row link">
                  <ChoreIcon icon={c.icon} bg={c.icon_bg} />
                  <span className="grow">
                    <strong>{c.title}</strong> <span className="muted">{c.points} pt{c.points === 1 ? "" : "s"}</span>
                    {mine.length === 0
                      ? <span className="muted block">Not scheduled: log it on the calendar when it's done</span>
                      : mine.map((r) => <span key={r.id} className="muted block">{name(r.person_id)}: {describeRule(r)}</span>)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {admin && <><h2>Add a chore</h2><NewChore /></>}
    </section>
  );
}

function NewChore() {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [icon, setIcon] = useState("");
  const [iconBg, setIconBg] = useState("");
  const [points, setPoints] = useState(1);
  const [error, setError] = useState<unknown>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const c = await api.createChore({ title: title.trim(), icon: icon.trim(), icon_bg: iconBg, points });
      navigate(`/chores/${c.id}`);            // on to scheduling it (optional)
    } catch (err) {
      setError(err);
    }
  }

  return (
    <form onSubmit={submit} className="card stack" aria-label="Add a chore">
      <div className="grid3">
        <label>Chore<input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="Walk the dog" /></label>
        <IconPicker value={icon} onChange={setIcon} bg={iconBg} onBgChange={setIconBg} />
        <label>Points<input type="number" min={0} value={points} onChange={(e) => setPoints(Number(e.target.value))} /></label>
      </div>
      <ErrorNote error={error} />
      <div className="actions"><button type="submit" disabled={!title.trim()}>Add</button>
        <span className="muted">Then give it a schedule, or don't: anyone can log it on the calendar when it's done.</span></div>
    </form>
  );
}
