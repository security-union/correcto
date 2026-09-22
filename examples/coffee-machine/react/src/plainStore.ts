// The coffee machine as a plain Zustand store, the way most of us write one:
// actions that read the state, set the fields they think of, and do their side
// effects inline. This file is real and compiles; the tutorial shows it as the
// "before". The machine on the page runs the Correcto version (store.ts).

// ---- plain
import { create } from "zustand";

// ---- skip
interface CoffeeStore {
  phase: "idle" | "brewing";
  lid: "open" | "closed";
  water: number;
  pumpOn: boolean;
  brew: () => void;
  openLid: () => void;
  closeLid: () => void;
  refill: () => void;
}
// ---- endskip

export const usePlainCoffee = create<CoffeeStore>()((set, get) => ({
  phase: "idle",
  lid: "closed",
  water: 2,
  pumpOn: false,

  brew: () => {
    const s = get();
    if (s.phase !== "idle" || s.lid !== "closed" || s.water === 0) return;
    set({ phase: "brewing", pumpOn: true });
    pump.on();
    setTimeout(() => {
      set({ phase: "idle", pumpOn: false, water: get().water - 1 });
      pump.off();
    }, 3000);
  },

  openLid: () => set({ lid: "open" }),
  // ---- skip
  closeLid: () => set({ lid: "closed" }),

  refill: () => {
    const s = get();
    if (s.phase === "idle" && s.lid === "open") set({ water: 2 });
  },
  // ---- endskip
}));
// ---- end

const pump = { on: () => console.log("pump ON"), off: () => console.log("pump off") };
