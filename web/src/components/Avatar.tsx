import { useState } from "react";

export interface AvatarPerson { name: string; color?: string; avatar_url?: string | null }

/** A person's picture: round, `size` px, ringed in their colour so colour
 *  coding survives. With no picture (no URL: the server has no
 *  CHOREBOARD_AVATAR_URL, or they have no email) it is exactly what was shown
 *  before -- the colour dot, or nothing (`empty="none"`). A picture that fails
 *  to load becomes the dot inside the same box, so nothing moves. */
export function Avatar({ person, size = 20, empty = "dot" }:
  { person?: AvatarPerson | null; size?: number; empty?: "dot" | "none" }) {
  const url = person?.avatar_url;
  const [failed, setFailed] = useState<string | null>(null);
  const color = `c-${person?.color || "none"}`;
  const dot = <span className={`swatch ${color}`} aria-hidden />;
  if (!url) return empty === "dot" ? dot : null;
  return (
    <span className={failed === url ? "avatar failed" : `avatar ${color}`} data-avatar
      style={{ width: size, height: size, padding: size >= 28 ? 3 : size >= 18 ? 2 : 1.5 }}>
      {failed === url ? dot : (
        <img src={url} alt={person?.name ?? ""} loading="lazy" width={size} height={size} onError={() => setFailed(url)} />
      )}
    </span>
  );
}
