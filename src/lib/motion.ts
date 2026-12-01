import { useEffect, type RefObject } from "react";

/*
 * Scroll and entrance motion, after the scroll-engine and reveals patterns of the Scrolltide
 * ai-studio skill: one requestAnimationFrame loop per scroll section, running only while the
 * section is on screen, writing styles straight to elements (never through React state while
 * scrolling). Native scrolling is never changed: no smoothing library, no snapping.
 */

export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
/** Where v sits between a and b, clamped to 0–1. */
export const range = (value: number, a: number, b: number) => clamp((value - a) / (b - a));
export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
export const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** Progress through a tall section whose child is sticky: 0 at its top, 1 when the child unpins. */
export function pinProgress(section: HTMLElement): number {
  const rect = section.getBoundingClientRect();
  return clamp(-rect.top / Math.max(1, rect.height - window.innerHeight));
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/**
 * Calls render(p) every frame while the section is on screen and its progress moved.
 * Reduced motion keeps the mapping (the visitor drives it with the scrollbar).
 */
export function useDrive(ref: RefObject<HTMLElement | null>, render: (p: number) => void, deps: unknown[] = []) {
  useEffect(() => {
    const section = ref.current;
    if (!section || typeof IntersectionObserver === "undefined") return;
    let raf = 0;
    let last = -1;
    const frame = () => {
      const p = pinProgress(section);
      if (Math.abs(p - last) > 0.00005) {
        last = p;
        render(p);
      }
      raf = requestAnimationFrame(frame);
    };
    const observer = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(raf);
      if (entry.isIntersecting) raf = requestAnimationFrame(frame);
    });
    observer.observe(section);
    // Render once right away so the first paint already matches the scroll position.
    render(pinProgress(section));
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- render reads refs; deps say when to rebind
  }, deps);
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
