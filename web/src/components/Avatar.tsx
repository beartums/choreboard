import { useEffect, useRef, useState } from "react";

export interface AvatarPerson { name: string; color?: string; avatar_url?: string | null }

const PEEK_PX = 168;
const HOVER_MS = 250;
const HOLD_MS = 450;

/** A person's picture: round, `size` px, ringed in their colour so colour
 *  coding survives. With no picture (no URL: the server has no
 *  CHOREBOARD_AVATAR_URL, or they have no email) it is exactly what was shown
 *  before -- the colour dot, or nothing (`empty="none"`). A picture that fails
 *  to load becomes the dot inside the same box, so nothing moves.
 *
 *  Avatars are small, so a picture also has a big, legible copy: hover it a
 *  moment with a mouse, or press and hold on touch. */
export function Avatar({ person, size = 20, empty = "dot" }:
  { person?: AvatarPerson | null; size?: number; empty?: "dot" | "none" }) {
  const url = person?.avatar_url;
  const [failed, setFailed] = useState<string | null>(null);
  const [peek, setPeek] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const color = `c-${person?.color || "none"}`;
  const dot = <span className={`swatch ${color}`} aria-hidden />;
  if (!url) return empty === "dot" ? dot : null;
  const ok = failed !== url;

  const place = () => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return null;
    const w = PEEK_PX + 12;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    let top = r.bottom + 8;
    if (top + w > window.innerHeight - 8) top = Math.max(8, r.top - w - 8);
    return { left, top };
  };
  const later = (ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek(place()), ms);
  };
  const hide = () => { window.clearTimeout(timer.current); setPeek(null); };

  return (
    <span ref={box} className={ok ? `avatar ${color}` : "avatar failed"} data-avatar
      style={{ width: size, height: size, padding: size >= 28 ? 3 : size >= 18 ? 2 : 1.5 }}
      onMouseEnter={ok ? () => later(HOVER_MS) : undefined}
      onMouseLeave={hide}
      onPointerDown={ok ? (e) => { if (e.pointerType === "touch") { held.current = false; later(HOLD_MS); } } : undefined}
      onPointerUp={(e) => {
        if (e.pointerType !== "touch") return;
        window.clearTimeout(timer.current);
        if (peek) { held.current = true; window.setTimeout(() => setPeek(null), 2500); }
      }}
      onClickCapture={(e) => { if (held.current) { held.current = false; e.preventDefault(); e.stopPropagation(); } }}>
      {ok ? (
        <img src={url} alt={person?.name ?? ""} loading="lazy" width={size} height={size} onError={() => setFailed(url)} />
      ) : dot}
      {ok && peek && (
        <span className="avatar-peek" role="tooltip" style={{ left: peek.left, top: peek.top }}>
          <img src={url} alt="" width={PEEK_PX} height={PEEK_PX} />
          {person?.name && <span className="avatar-peek-name">{person.name}</span>}
        </span>
      )}
    </span>
  );
}
