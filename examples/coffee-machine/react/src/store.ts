// The Zustand store, with the model installed. This is the whole integration.
import { model, type ModelState } from "correcto/zustand";
import type { Transition } from "correcto";
import { createStore, type StoreApi } from "zustand/vanilla";
import { devtools } from "zustand/middleware";
import { buggyCoffee, coffee, type CoffeeEffect, type CoffeeEvent, type CoffeeState } from "./coffee";
import { createHardware, type SimulatedHardware } from "./hardware";

export type CoffeeStore = StoreApi<ModelState<CoffeeState, CoffeeEvent>>;

// ---- store
export function makeCoffeeStore(options: {
  buggy: boolean;
  log: (line: string) => void;
  onTransition: (t: Transition<CoffeeState, CoffeeEvent, CoffeeEffect>) => void;
}): { store: CoffeeStore; hardware: SimulatedHardware } {
  const hardware = createHardware((line) => options.log(`    [hw] ${line}`));
  const store = createStore<ModelState<CoffeeState, CoffeeEvent>>()(
    devtools(
      model(options.buggy ? buggyCoffee : coffee, { water: 2 }, hardware.perform, { onTransition: options.onTransition }),
      // ---- skip
      { name: options.buggy ? "coffee (has a bug)" : "coffee" },
      // ---- endskip
    ),
  );
  return { store, hardware };
}
// ---- end
