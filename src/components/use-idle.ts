"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * For player bars that hide in time: `idle` turns true `ms` after the last `wake()` (call it on
 * pointer moves) or after `active` turns on. While `active` is false (paused), it stays awake.
 */
export function useIdle(active: boolean, ms = 2500): { idle: boolean; wake: () => void } {
  // Each wake (and each start) is a new "moment"; the timer marks that moment idle when it ends.
  const [moment, setMoment] = useState(0);
  const [idleMoment, setIdleMoment] = useState(-1);
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    setMoment((m) => m + 1);
  }
  useEffect(() => {
    if (!active) return;
    const id = setTimeout(() => setIdleMoment(moment), ms);
    return () => clearTimeout(id);
  }, [active, moment, ms]);
  // Pointer moves come many times a second: a new moment at most every 250 ms (once idle, the next
  // move is always later than that, so it wakes at once).
  const last = useRef(0);
  const wake = useCallback(() => {
    const now = Date.now();
    if (now - last.current < 250) return;
    last.current = now;
    setMoment((m) => m + 1);
  }, []);
  return { idle: active && idleMoment === moment, wake };
}
