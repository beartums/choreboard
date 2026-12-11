import { useEffect, useMemo, useRef, useState } from "react";
import { ICON_GROUPS } from "../icons";
import { ChoreIcon, ICON_BGS } from "./ChoreIcon";

type EmojiData = Record<string, { name: string; group: string }>;
let allEmoji: Promise<EmojiData> | null = null;
/** Every Unicode emoji with its name, fetched the first time someone searches
 *  (a separate chunk, so the app doesn't carry it until then). */
const loadAll = () => (allEmoji ??= import("unicode-emoji-json/data-by-emoji.json").then((m) => m.default as EmojiData));

/** The chore icon: click to choose from a grid or search every emoji, or type
 *  one. No length limit -- emoji like 🐕‍🦺 are several characters long, and a
 *  cap cut them in half (that was the vanishing-icon bug). The background is
 *  picked in the same pop-up. */
export function IconPicker({ value, onChange, bg = "", onBgChange }:
  { value: string; onChange: (icon: string) => void; bg?: string; onBgChange?: (bg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [all, setAll] = useState<EmojiData | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  useEffect(() => { if (q.trim() && !all) loadAll().then(setAll).catch(() => { /* curated results only */ }); }, [q, all]);

  const results = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const hit = (text: string) => words.every((w) => text.includes(w));
    const out = new Map<string, string>();
    for (const g of ICON_GROUPS) for (const { icon, label } of g.icons)
      if (hit(`${label} ${g.name}`.toLowerCase())) out.set(icon, label);
    if (all) for (const [icon, { name, group }] of Object.entries(all)) {
      if (out.size >= 120) break;
      if (!out.has(icon) && hit(`${name} ${group}`.toLowerCase())) out.set(icon, name);
    }
    return [...out].map(([icon, label]) => ({ icon, label }));
  }, [q, all]);

  const pick = (icon: string) => { onChange(icon); setOpen(false); setQ(""); };
  const grid = (icons: { icon: string; label: string }[]) => (
    <div className="icongrid">
      {icons.map(({ icon, label }) => (
        <button type="button" key={icon} role="option" aria-selected={icon === value} aria-label={label}
          title={label} onClick={() => pick(icon)}>{icon}</button>
      ))}
    </div>
  );
  const custom = !!bg && !(ICON_BGS as readonly string[]).includes(bg);

  return (
    <div className="iconpick" ref={box}>
      <span className="label">Icon</span>
      <div className="iconfield">
        <button type="button" className="iconbtn" aria-label="Choose an icon" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChoreIcon icon={value || "＋"} bg={bg} className="iconbtn-face" />
        </button>
        <input aria-label="Icon (type any emoji)" value={value} onChange={(e) => onChange(e.target.value.trim())}
          placeholder="or type one" />
      </div>
      {open && (
        <div className="iconpop card" aria-label="Icons">
          {onBgChange && (
            <div className="bgrow" role="group" aria-label="Background">
              <h4>Background</h4>
              <div className="bgswatches">
                <button type="button" className="bgswatch none" aria-pressed={!bg} title="No background"
                  aria-label="No background" onClick={() => onBgChange("")} />
                {ICON_BGS.map((c) => (
                  <button type="button" key={c} className={`bgswatch c-${c}`} aria-pressed={bg === c} title={c}
                    aria-label={c} onClick={() => onBgChange(c)} />
                ))}
                <label className={`bgswatch custom${custom ? " on" : ""}`} title="Any colour"
                  style={custom ? { background: bg } : undefined}>
                  <input type="color" aria-label="Any colour" value={custom ? bg : "#888888"}
                    onChange={(e) => onBgChange(e.target.value)} />
                </label>
              </div>
            </div>
          )}
          <input className="iconsearch" type="search" aria-label="Search all emoji" placeholder="Search all emoji: broom, plant, car…"
            value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <div role="listbox" aria-label="Icon choices">
            {results
              ? (results.length ? grid(results) : <p className="muted">{all ? "No emoji match." : "Searching…"}</p>)
              : ICON_GROUPS.map((g) => <div key={g.name}><h4>{g.name}</h4>{grid(g.icons)}</div>)}
          </div>
          {value && <button type="button" className="ghost" onClick={() => pick("")}>No icon</button>}
        </div>
      )}
    </div>
  );
}
