export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** Scroll to an element and briefly outline it (round squares → their game row). */
export function flashTo(id: string) {
  const el = typeof document !== "undefined" ? document.getElementById(id) : null;
  if (!el) return;
  const reduced = prefersReducedMotion();
  el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
  if (reduced || typeof el.animate !== "function") return;
  el.animate(
    [
      { boxShadow: "0 0 0 0 transparent" },
      { boxShadow: "0 0 0 2px var(--color-ink)", offset: 0.25 },
      { boxShadow: "0 0 0 0 transparent" },
    ],
    { duration: 1400, easing: "ease-out", delay: 250 },
  );
}
