// The microwave oven: the textbook model-checking example (Clarke, Grumberg
// and Peled, Model Checking, ch. 4). Open the door mid-cook and it pauses: heat
// off, time kept; close the door and press start to resume. This file is the
// model: the only place the logic lives. The Zustand store runs it, the checker proves rules about
// it, and the tutorial page shows slices of it (the `// ---- name` markers).

import { always, defineModel, ignore, quiescent, the, transition, type Environment, type Rule, type TransitionRule } from "correcto";

// ---- types
export interface MicrowaveState {
  door: "open" | "closed";
  phase: "idle" | "cooking" | "paused" | "error";   // paused: door opened mid-cook
  magnetron: boolean;                                // what we last told the magnetron
}

export type MicrowaveEvent =
  | { type: "pressStart" }
  | { type: "pressStop" }
  | { type: "openDoor" }
  | { type: "closeDoor" }
  | { type: "timerDone" };              // the cook time ran out

export type MicrowaveEffect =
  | { type: "magnetron"; on: boolean }
  | { type: "armCookTimer" }
  | { type: "pauseCookTimer" }       // stop the countdown, keep the remaining time
  | { type: "resumeCookTimer" }      // continue from the remaining time
  | { type: "cancelCookTimer" }
  | { type: "beep" };
// ---- end

export type Step = readonly [MicrowaveState, readonly MicrowaveEffect[]];

// The door opened while cooking, first version: record that the door opened.
// ---- doorBuggy
function doorOpenedBuggy(state: MicrowaveState): Step {
  return [{ ...state, door: "open" }, []];
}
// ---- end

// The door opened while cooking: pause. Magnetron off, countdown held.
// ---- doorFixed
function doorOpenedFixed(state: MicrowaveState): Step {
  return [
    { ...state, door: "open", phase: "paused", magnetron: false },
    [{ type: "magnetron", on: false }, { type: "pauseCookTimer" }],
  ];
}
// ---- end

// ---- step
function microwaveStep(onDoorOpenedWhileCooking: (state: MicrowaveState) => Step) {
  return (state: MicrowaveState, event: MicrowaveEvent): Step => {
    switch (event.type) {
      case "pressStart":
        if (state.phase === "paused" && state.door === "closed")
          return [{ ...state, phase: "cooking", magnetron: true },
                  [{ type: "magnetron", on: true }, { type: "resumeCookTimer" }]];
        if (state.phase !== "idle") return ignore(state);
        if (state.door === "open") return [{ ...state, phase: "error" }, [{ type: "beep" }]];
        return [{ ...state, phase: "cooking", magnetron: true },
                [{ type: "magnetron", on: true }, { type: "armCookTimer" }]];
      case "timerDone":
        if (state.phase !== "cooking") return ignore(state);
        return [{ ...state, phase: "idle", magnetron: false },
                [{ type: "magnetron", on: false }, { type: "beep" }]];
      case "pressStop":
        if (state.phase === "cooking")
          return [{ ...state, phase: "idle", magnetron: false },
                  [{ type: "magnetron", on: false }, { type: "cancelCookTimer" }]];
        if (state.phase === "paused") return [{ ...state, phase: "idle" }, [{ type: "cancelCookTimer" }]];
        if (state.phase === "error") return [{ ...state, phase: "idle" }, []];
        return ignore(state);
      // ---- stepDoor
      case "openDoor":
        if (state.phase === "cooking") return onDoorOpenedWhileCooking(state);
        return [{ ...state, door: "open" }, []];
      // ---- end stepDoor
      // ---- skip
      case "closeDoor":
        if (state.phase === "error") return [{ ...state, door: "closed", phase: "idle" }, []];
        return [{ ...state, door: "closed" }, []];
      // ---- endskip
    }
  };
}
// ---- end

const initial = (): MicrowaveState => ({ door: "closed", phase: "idle", magnetron: false });

/** The fixed oven. */
export const microwave = defineModel<MicrowaveState, MicrowaveEvent, MicrowaveEffect, void>({ initial, step: microwaveStep(doorOpenedFixed) });
/** The oven with the bug, for the tutorial. */
export const buggyMicrowave = defineModel<MicrowaveState, MicrowaveEvent, MicrowaveEffect, void>({ initial, step: microwaveStep(doorOpenedBuggy) });

// ---- staleTimer
// The same oven with one effect removed: Stop turns the heat off and forgets to
// cancel the countdown. This is the plain store's uncleared setTimeout, as a model.
export const staleTimerMicrowave = defineModel<MicrowaveState, MicrowaveEvent, MicrowaveEffect, void>({
  initial,
  step: (state, event) =>
    event.type === "pressStop" && state.phase === "cooking"
      ? [{ ...state, phase: "idle", magnetron: false }, [{ type: "magnetron", on: false }]]
      : microwaveStep(doorOpenedFixed)(state, event),
});
// ---- end staleTimer

/** "idle, door closed, magnetron off": the same line every Correcto core prints. */
export function describe(state: MicrowaveState): string {
  return `${state.phase}, door ${state.door}, magnetron ${state.magnetron ? "ON" : "off"}`;
}

// ---- rules
export const rules: Rule<MicrowaveState>[] = [
  always("the magnetron is never on with the door open",
    (world) => !(the(world).magnetron && the(world).door === "open")),
  // ---- skip
  always("the magnetron is on only while cooking",
    (world) => the(world).magnetron === (the(world).phase === "cooking")),
  always("paused means the door was opened mid-cook and the heat is off",
    (world) => the(world).phase !== "paused" || !the(world).magnetron),
  // ---- endskip
  always("cooking means the cook timer is armed",
    (world) => (the(world).phase === "cooking") === world.timers.armed.length > 0),
  // ---- skip
  quiescent("when nothing more can happen, the oven is not cooking",
    (world) => the(world).phase !== "cooking"),
  // ---- endskip
];
// ---- end

export const transitionRules: TransitionRule<MicrowaveState, MicrowaveEvent, MicrowaveEffect>[] = [
  transition("a timer that fires when not cooking is a no-op",
    (change) => change.event.type !== "timerDone" || change.before.phase === "cooking" || change.ignored),
];

// ---- environment
// What can happen, and how often. The checker tries every order of these.
export const environment: Environment<MicrowaveState, MicrowaveEvent, MicrowaveEffect> = {
  actions: [
    { label: "press start", event: { type: "pressStart" }, budget: 2 },
    { label: "door opens", event: { type: "openDoor" }, group: "door", budget: 2,
      enabled: (state) => state.door === "closed" },
    // ---- skip
    { label: "door closes", event: { type: "closeDoor" }, group: "door", budget: 2,
      enabled: (state) => state.door === "open" },
    { label: "press stop", event: { type: "pressStop" }, budget: 1 },
    // ---- endskip
  ],
  classify: (effect) =>
    effect.type === "armCookTimer" || effect.type === "resumeCookTimer"
      ? { kind: "armTimer", id: "cook", generation: 0 }
    : effect.type === "cancelCookTimer" || effect.type === "pauseCookTimer"
      ? { kind: "cancelTimer", id: "cook" }
    : { kind: "ignore" },
  timerEvent: () => ({ type: "timerDone" }),
};
// ---- end
