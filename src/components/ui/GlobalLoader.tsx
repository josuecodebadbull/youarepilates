"use client";

import { useEffect, useState } from "react";

import { useGlobalLoading } from "@/lib/loading";
import { ReformerLoader } from "@/components/ui/ReformerLoader";

/** Waits this long before showing, so quick actions don't flash the overlay. */
const SHOW_DELAY_MS = 250;
/** Once shown, stays at least this long so it reads as intentional, not a flicker. */
const MIN_VISIBLE_MS = 600;

/** Full-screen ReformerLoader while any tracked task (server calls) is running. */
export function GlobalLoader() {
  const { active, label } = useGlobalLoading();
  const [visible, setVisible] = useState(false);
  const [shownAt, setShownAt] = useState(0);
  const [shownLabel, setShownLabel] = useState("");

  useEffect(() => {
    if (active) {
      setShownLabel(label);
      if (visible) return;
      const timer = setTimeout(() => {
        setVisible(true);
        setShownAt(Date.now());
      }, SHOW_DELAY_MS);
      return () => clearTimeout(timer);
    }
    if (!visible) return;
    const timer = setTimeout(() => setVisible(false), Math.max(0, MIN_VISIBLE_MS - (Date.now() - shownAt)));
    return () => clearTimeout(timer);
  }, [active, label, visible, shownAt]);

  return visible ? <ReformerLoader overlay size="lg" label={shownLabel} /> : null;
}
