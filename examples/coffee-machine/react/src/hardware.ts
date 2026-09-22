// The only side effects in the app. A pump that is a log line, and a real
// timer. Swap in a device and the model doesn't change.
import type { Hardware } from "correcto";
import type { CoffeeEffect, CoffeeEvent } from "./coffee";

// ---- skip
export interface SimulatedHardware {
  perform: Hardware<CoffeeEffect, CoffeeEvent>;
  /** Drop any pending timer (used by the page to hold a found state on screen). */
  pause: () => void;
}

// ---- endskip
// ---- hardware
export function createHardware(log: (line: string) => void, brewMs = 3000): SimulatedHardware {
  let timer: number | null = null;
  // ---- skip
  const clear = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };
  // ---- endskip
  return {
    pause: clear,
    perform(effect, send) {
      switch (effect.type) {
        case "pump":
          log(`pump ${effect.on ? "ON" : "off"}`);
          break;
        case "armBrewTimer":
          clear();
          timer = window.setTimeout(() => send({ type: "brewTimer", generation: effect.generation }), brewMs);
          log(`brew timer armed: ${brewMs / 1000}s, generation ${effect.generation}`);
          break;
        case "cancelBrewTimer":
          clear();
          log("brew timer cancelled");
          break;
      }
    },
  };
}
// ---- end
