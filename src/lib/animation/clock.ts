// The virtual clock injected into animation pages (kept as a string so both the worker's renderer
// and the Studio editor's overlay preview can use it).
export const CLOCK_JS = String.raw`// Injected before any page script runs. Replaces the page's clock with a virtual one that only moves
// when the renderer calls window.__seek(ms), so every frame shows exactly that moment, however long
// the frame takes to capture.
//
// Covered: requestAnimationFrame, performance.now, Date / Date.now, setTimeout / setInterval,
// CSS animations and transitions, and Web Animations (element.animate). Libraries built on these
// (GSAP, anime.js, Motion One…) follow automatically.
// Not covered in this prototype: <video>/<audio> elements, canvas libraries with their own workers.
(() => {
  const EPOCH = Date.UTC(2026, 0, 1); // fixed "wall clock" so Date-based output is repeatable
  const RealDate = Date;
  let now = 0; // virtual ms since the page started
  let nextId = 1;
  const timers = new Map(); // id -> { at, fn, args, every }
  const rafs = new Map(); // id -> callback

  window.setTimeout = (fn, ms = 0, ...args) => {
    const id = nextId++;
    timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn, args, every: 0 });
    return id;
  };
  window.setInterval = (fn, ms = 0, ...args) => {
    const id = nextId++;
    const every = Math.max(1, Number(ms) || 0);
    timers.set(id, { at: now + every, fn, args, every });
    return id;
  };
  window.clearTimeout = window.clearInterval = (id) => void timers.delete(id);
  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    rafs.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => void rafs.delete(id);
  performance.now = () => now;

  class VirtualDate extends RealDate {
    constructor(...a) {
      if (a.length === 0) super(EPOCH + now);
      else super(...a);
    }
    static now() {
      return EPOCH + now;
    }
  }
  window.Date = VirtualDate;

  // CSS animations/transitions and element.animate(): paused, and set to the virtual time since
  // each one was first seen (its start).
  const starts = new WeakMap();
  function syncAnimations() {
    for (const a of document.getAnimations()) {
      if (!starts.has(a)) starts.set(a, now);
      if (a.playState !== "paused") a.pause();
      a.currentTime = now - starts.get(a);
    }
  }

  const run = (fn, args) => {
    try {
      if (typeof fn === "function") fn(...args);
      else (0, eval)(String(fn));
    } catch (e) {
      console.error("[clock] callback threw", e);
    }
  };

  /** Moves the clock forward to t ms: due timers fire in order, then one animation frame. */
  window.__seek = (t) => {
    if (t < now) throw new Error("clock can't go back (" + now + " → " + t + ")");
    for (let guard = 0; guard < 100_000; guard++) {
      let due;
      for (const [id, tm] of timers) if (tm.at <= t && (!due || tm.at < due[1].at)) due = [id, tm];
      if (!due) break;
      const [id, tm] = due;
      now = tm.at;
      if (tm.every) tm.at += tm.every;
      else timers.delete(id);
      run(tm.fn, tm.args);
      // Register anything the callback started (e.g. a CSS transition) at the timer's own time.
      syncAnimations();
    }
    now = t;
    const cbs = [...rafs.values()];
    rafs.clear();
    for (const cb of cbs) run(cb, [now]);
    syncAnimations();
  };

  /** Resolves when fonts and images have loaded, so frame 0 isn't missing anything. */
  window.__ready = async () => {
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map((img) =>
        img.complete
          ? null
          : new Promise((r) => {
              img.addEventListener("load", r, { once: true });
              img.addEventListener("error", r, { once: true });
            }),
      ),
    );
  };
})();
`;
