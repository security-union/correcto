// The Zustand store, with the model installed. This is the whole integration.
import { model, type ModelState } from "correcto/zustand";
import type { Transition } from "correcto";
import { createStore, type StoreApi } from "zustand/vanilla";
import { devtools } from "zustand/middleware";
import { buggyMicrowave, microwave, type MicrowaveEffect, type MicrowaveEvent, type MicrowaveState } from "./microwave";
import { createHardware, type SimulatedHardware } from "./hardware";

export type MicrowaveStore = StoreApi<ModelState<MicrowaveState, MicrowaveEvent>>;

// ---- store
export function makeMicrowaveStore(options: {
  buggy: boolean;
  cookMs?: number;
  log: (line: string) => void;
  onTransition: (t: Transition<MicrowaveState, MicrowaveEvent, MicrowaveEffect>) => void;
}): { store: MicrowaveStore; hardware: SimulatedHardware } {
  const hardware = createHardware((line) => options.log(`    [hw] ${line}`), options.cookMs);
  const store = createStore<ModelState<MicrowaveState, MicrowaveEvent>>()(
    devtools(
      model(options.buggy ? buggyMicrowave : microwave, undefined, hardware.perform, { onTransition: options.onTransition }),
      // ---- skip
      { name: options.buggy ? "microwave (has a bug)" : "microwave" },
      // ---- endskip
    ),
  );
  return { store, hardware };
}
// ---- end
