import { useEffect } from "react";
import { useLocation } from "react-router-dom";

export default function ScrollToTop() {
  const { pathname, search, hash } = useLocation();

  useEffect(() => {
    if (hash) return;
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
    const snap = () => {
      const el = document.documentElement;
      const prev = el.style.scrollBehavior;
      el.style.scrollBehavior = "auto";
      window.scrollTo(0, 0);
      el.style.scrollBehavior = prev;
    };
    snap();
    // Lazy route chunks mount after the pathname changes; snap again
    // once the new page is in so it never opens mid-content.
    const raf = requestAnimationFrame(snap);
    const t = setTimeout(snap, 120);
    return () => { cancelAnimationFrame(raf); clearTimeout(t); };
  }, [pathname, search, hash]);

  return null;
}
