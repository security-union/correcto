// The microwave as a plain Zustand store, the shape most React projects
// start with: actions that set fields and do their side effects inline.
// Two versions, both real and both compile. `usePlainMicrowave` is the first
// draft; `usePatchedMicrowave` is the same store after the usual fix for the
// door bug. The tutorial shows both as the "before". The oven on the page runs
// the Correcto version (store.ts).

// ---- plain
import { create } from "zustand";

// ---- skip
interface MicrowaveStore {
  door: "open" | "closed";
  phase: "idle" | "cooking" | "error";
  magnetron: boolean;
  start: () => void;
  stop: () => void;
  openDoor: () => void;
  closeDoor: () => void;
}
// ---- endskip

export const usePlainMicrowave = create<MicrowaveStore>()((set, get) => ({
  door: "closed",
  phase: "idle",
  magnetron: false,

  // ---- plainStart
  start: () => {
    const state = get();
    if (state.phase !== "idle") return;
    if (state.door === "open") { set({ phase: "error" }); beep(); return; }
    set({ phase: "cooking", magnetron: true });
    magnetronPower(true);
    setTimeout(() => {
      set({ phase: "idle", magnetron: false }); magnetronPower(false); beep();
    }, COOK_MS);
  },
  // ---- end plainStart

  stop: () => {
    if (get().phase === "cooking") {
      set({ phase: "idle", magnetron: false }); magnetronPower(false);
    } else if (get().phase === "error") set({ phase: "idle" });
  },

  // ---- plainDoor
  openDoor: () => set({ door: "open" }),
  // ---- end plainDoor
  // ---- skip
  closeDoor: () => set({ door: "closed", phase: get().phase === "error" ? "idle" : get().phase }),
  // ---- endskip
}));
// ---- end

// The usual fix. Someone opened the door mid-cook and the magnetron stayed on,
// so `openDoor` now cuts the heat and kills the timer. The timer handle has to
// live somewhere, so it becomes a variable next to the store.
// ---- patched
let cookTimer: ReturnType<typeof setTimeout> | null = null;

export const usePatchedMicrowave = create<MicrowaveStore>()((set, get) => ({
  // ---- skip
  door: "closed",
  phase: "idle",
  magnetron: false,
  // ---- endskip

  start: () => {
    const state = get();
    if (state.phase !== "idle") return;
    if (state.door === "open") { set({ phase: "error" }); beep(); return; }
    set({ phase: "cooking", magnetron: true });
    magnetronPower(true);
    cookTimer = setTimeout(() => {
      cookTimer = null;
      set({ phase: "idle", magnetron: false }); magnetronPower(false); beep();
    }, COOK_MS);
  },

  // ---- skip
  stop: () => {
    if (get().phase === "cooking") {
      if (cookTimer) clearTimeout(cookTimer);
      cookTimer = null;
      set({ phase: "idle", magnetron: false }); magnetronPower(false);
    } else if (get().phase === "error") set({ phase: "idle" });
  },
  // ---- endskip

  // ---- patchedDoor
  openDoor: () => {
    if (get().phase === "cooking") {          // the fix: remember the rule here
      if (cookTimer) clearTimeout(cookTimer);
      cookTimer = null;
      set({ phase: "idle", magnetron: false }); magnetronPower(false);
    }
    set({ door: "open" });
  },
  // ---- end patchedDoor
  // ---- skip
  closeDoor: () => set({ door: "closed", phase: get().phase === "error" ? "idle" : get().phase }),
  // ---- endskip
}));
// ---- end

const COOK_MS = 4_000; // four seconds on this page; a real oven, whatever you keyed in
const magnetronPower = (on: boolean) => console.log(`magnetron ${on ? "ON" : "off"}`);
const beep = () => console.log("beep");
