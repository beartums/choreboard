/** Icon background choices: the people palette (styled for both themes by the
 *  c-* classes), or any #rrggbb. "" = none. */
export const ICON_BGS = ["coral", "mint", "butter", "sky", "rose", "leaf", "lilac", "sand"] as const;

const isHex = (bg: string) => /^#[0-9a-f]{6}$/i.test(bg);

/** A chore's icon, on its background colour when it has one. */
export function ChoreIcon({ icon, bg, className = "icon" }: { icon?: string; bg?: string; className?: string }) {
  const named = !!bg && (ICON_BGS as readonly string[]).includes(bg);
  const cls = `${className}${bg && (named || isHex(bg)) ? ` iconbg${named ? ` c-${bg}` : ""}` : ""}`;
  return (
    <span className={cls} style={bg && isHex(bg) ? { background: bg } : undefined} aria-hidden>
      {icon || "•"}
    </span>
  );
}
