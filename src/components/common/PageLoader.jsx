import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useLoading } from "../../context/LoadingContext";

// Top progress bar. Route changes animate quickly and always complete;
// global loading (Watch page) is capped and force-completed by
// LoadingContext, so the bar can never stick part-way.
export default function PageLoader() {
  const location = useLocation();
  const { isPageLoading, progress } = useLoading();
  const [visible, setVisible] = useState(false);
  const [localProgress, setLocalProgress] = useState(0);
  const prevPath = useRef(location.pathname + location.search);

  useEffect(() => {
    if (isPageLoading) {
      setVisible(true);
      return;
    }
    const currentPath = location.pathname + location.search;
    if (prevPath.current === currentPath) return;
    prevPath.current = currentPath;

    setVisible(true);
    setLocalProgress(35);
    const timers = [
      setTimeout(() => setLocalProgress(70), 250),
      setTimeout(() => setLocalProgress(100), 550),
      setTimeout(() => { setVisible(false); setLocalProgress(0); }, 850),
    ];
    return () => timers.forEach(clearTimeout);
  }, [location.pathname, location.search, isPageLoading]);

  // Global loading finished: complete then hide. Safety: never stay
  // visible longer than 3s after loading ends.
  useEffect(() => {
    if (!isPageLoading && visible && progress >= 100) {
      const t = setTimeout(() => setVisible(false), 350);
      return () => clearTimeout(t);
    }
    if (visible) {
      const t = setTimeout(() => setVisible(false), 3000);
      return () => clearTimeout(t);
    }
  }, [isPageLoading, progress, visible]);

  if (!visible) return null;

  const currentProgress = isPageLoading ? Math.min(progress, 92) : localProgress;

  return (
    <div
      aria-hidden="true"
      className="fixed top-0 left-0 h-[2.5px] z-[9999]"
      style={{
        width: `${currentProgress}%`,
        transition: "width 250ms ease-out, opacity 250ms ease-out",
        background: "linear-gradient(90deg, #dc2626, #ef4444, #f87171)",
        boxShadow: "0 0 12px rgba(220, 38, 38, 0.5), 0 0 4px rgba(220, 38, 38, 0.3)",
        opacity: visible ? 1 : 0,
        pointerEvents: "none",
      }}
    />
  );
}
