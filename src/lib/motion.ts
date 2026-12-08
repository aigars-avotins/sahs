import { useEffect, type RefObject } from "react";

/* Entrance motion and the jump-to-game highlight. Native scrolling is never changed. */

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/**
 * Entrances: elements marked data-reveal get .is-in the first time they are seen. They are hidden
 * only while <html data-js> is set (by the head script), so the page reads without JavaScript.
 */
export function useReveals(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    if (typeof IntersectionObserver === "undefined" || prefersReducedMotion()) {
      root.querySelectorAll("[data-reveal]").forEach((el) => el.classList.add("is-in"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    const watch = () => root.querySelectorAll("[data-reveal]:not(.is-in)").forEach((el) => io.observe(el));
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(root, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      io.disconnect();
    };
  }, [ref]);
}

/** Scroll to an element and briefly mark it (round chips → their game row). */
export function flashTo(id: string) {
  const el = typeof document !== "undefined" ? document.getElementById(id) : null;
  if (!el) return;
  const reduced = prefersReducedMotion();
  el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
  if (reduced || typeof el.animate !== "function") return;
  el.animate(
    [
      { boxShadow: "0 0 0 0 color-mix(in srgb, var(--color-pine) 0%, transparent)" },
      { boxShadow: "0 0 0 3px color-mix(in srgb, var(--color-pine) 70%, transparent)", offset: 0.25 },
      { boxShadow: "0 0 0 0 color-mix(in srgb, var(--color-pine) 0%, transparent)" },
    ],
    { duration: 1400, easing: "cubic-bezier(0.16, 1, 0.3, 1)", delay: 250 },
  );
}
