// The only side effects in the app: the magnetron relay (a log line here), the
// cook timer (a real setTimeout), and the beeper. Swap in the real parts and
// the model doesn't change.
import type { Hardware } from "correcto";
import type { MicrowaveEffect, MicrowaveEvent } from "./microwave";

// ---- skip
export interface SimulatedHardware {
  perform: Hardware<MicrowaveEffect, MicrowaveEvent>;
  /** Drop a pending cook timer (the page uses it to hold a found state on screen). */
  pause: () => void;
}
// ---- endskip

// ---- hardware
export function createHardware(log: (line: string) => void, cookMs = 4000): SimulatedHardware {
  let timer: number | null = null;
  let remaining = cookMs;   // what's left on the clock, kept across a pause
  let startedAt = 0;
  // ---- skip
  const clear = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };
  // ---- endskip
  const run = (send: (event: MicrowaveEvent) => void) => {
    clear();
    startedAt = Date.now();
    timer = window.setTimeout(() => send({ type: "timerDone" }), remaining);
  };
  return {
    pause: clear,
    perform(effect, send) {
      switch (effect.type) {
        case "magnetron":
          log(`magnetron ${effect.on ? "ON" : "off"}`);
          break;
        case "armCookTimer":
          remaining = cookMs;
          run(send);
          log(`cook timer set: ${cookMs / 1000}s`);
          break;
        case "pauseCookTimer":
          remaining = Math.max(0, remaining - (Date.now() - startedAt));
          clear();
          log(`cook timer paused with ${(remaining / 1000).toFixed(1)}s left`);
          break;
        // ---- skip
        case "resumeCookTimer":
          run(send);
          log(`cook timer resumed, ${(remaining / 1000).toFixed(1)}s left`);
          break;
        case "cancelCookTimer":
          clear();
          log("cook timer cleared");
          break;
        case "beep":
          log("beep");
          break;
        // ---- endskip
      }
    },
  };
}
// ---- end
