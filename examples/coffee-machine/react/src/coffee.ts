// The coffee machine. This file is the model: the only place the logic lives.
// The Zustand store runs it, the checker proves rules about it, and the
// tutorial page shows slices of it (the `// ---- name` markers are for that).

import { always, defineModel, ignore, quiescent, transition, the, type Environment, type Rule, type TransitionRule } from "correcto";

// ---- types
export interface CoffeeState {
  phase: { kind: "idle" } | { kind: "brewing"; generation: number };
  lid: "open" | "closed";
  water: number;        // cups left in the tank
  pumpOn: boolean;      // what we last told the pump
  generation: number;   // so a stale timer can be told from a live one
}

export type CoffeeEvent =
  | { type: "pressBrew" }
  | { type: "lidOpened" }
  | { type: "lidClosed" }
  | { type: "refilled" }
  | { type: "brewTimer"; generation: number };

export type CoffeeEffect =
  | { type: "pump"; on: boolean }
  | { type: "armBrewTimer"; generation: number }
  | { type: "cancelBrewTimer" };
// ---- end

export type Step = readonly [CoffeeState, readonly CoffeeEffect[]];

// The version you'd write on a Tuesday: the lid moved, so record that.
// ---- lidBuggy
function lidOpenedBuggy(state: CoffeeState): Step {
  return [{ ...state, lid: "open" }, []];
}
// ---- end

// The lid opened. If a brew is running, it stops: pump off, timer cancelled.
// ---- lidFixed
function lidOpenedFixed(state: CoffeeState): Step {
  if (state.phase.kind !== "brewing") return [{ ...state, lid: "open" }, []];
  return [
    { ...state, lid: "open", phase: { kind: "idle" }, pumpOn: false },
    [{ type: "pump", on: false }, { type: "cancelBrewTimer" }],
  ];
}
// ---- end

// ---- step
function coffeeStep(onLidOpened: (state: CoffeeState) => Step) {
  return (state: CoffeeState, event: CoffeeEvent): Step => {
    switch (event.type) {
      case "pressBrew": {
        if (state.phase.kind !== "idle" || state.lid !== "closed" || state.water === 0) return ignore(state);
        const generation = state.generation + 1;
        return [
          { ...state, phase: { kind: "brewing", generation }, pumpOn: true, generation },
          [{ type: "pump", on: true }, { type: "armBrewTimer", generation }],
        ];
      }
      case "brewTimer": {
        // Only the timer for this brew may finish it. A stale one is ignored.
        if (state.phase.kind !== "brewing" || state.phase.generation !== event.generation) return ignore(state);
        return [{ ...state, phase: { kind: "idle" }, pumpOn: false, water: state.water - 1 }, [{ type: "pump", on: false }]];
      }
      case "lidOpened":
        return onLidOpened(state);
      // ---- skip
      case "lidClosed":
        return [{ ...state, lid: "closed" }, []];
      case "refilled":
        if (state.phase.kind !== "idle" || state.lid !== "open") return ignore(state);
        return [{ ...state, water: 2 }, []];
      // ---- endskip
    }
  };
}
// ---- end

export interface CoffeeParams {
  water: number;
}

const initial = ({ water }: CoffeeParams): CoffeeState => ({
  phase: { kind: "idle" }, lid: "closed", water, pumpOn: false, generation: 0,
});

/** The fixed machine. */
export const coffee = defineModel<CoffeeState, CoffeeEvent, CoffeeEffect, CoffeeParams>({ initial, step: coffeeStep(lidOpenedFixed) });
/** The machine with the bug, for the tutorial. */
export const buggyCoffee = defineModel<CoffeeState, CoffeeEvent, CoffeeEffect, CoffeeParams>({ initial, step: coffeeStep(lidOpenedBuggy) });

/** "idle, lid closed, water 2, pump off": the same line every Correcto core prints. */
export function describe(s: CoffeeState): string {
  const phase = s.phase.kind === "idle" ? "idle" : `brewing#${s.phase.generation}`;
  return `${phase}, lid ${s.lid}, water ${s.water}, pump ${s.pumpOn ? "ON" : "off"}`;
}

// ---- rules
export const rules: Rule<CoffeeState>[] = [
  always("the pump never runs with the lid open", (world) => !(the(world).pumpOn && the(world).lid === "open")),
  // ---- skip
  always("the pump never runs on an empty tank", (world) => !(the(world).pumpOn && the(world).water === 0)),
  always("brewing means exactly one armed brew timer, for this generation", (world) => {
    const machine = the(world);
    const armed = world.timers.armed;
    return machine.phase.kind === "idle" ? armed.length === 0 : armed.length === 1 && armed[0].generation === machine.phase.generation;
  }),
  // ---- endskip
  quiescent("when nothing more can happen, the machine is not mid-brew", (world) => the(world).phase.kind === "idle"),
];

// ---- skip
export const transitionRules: TransitionRule<CoffeeState, CoffeeEvent, CoffeeEffect>[] = [
  transition("a stale brew timer is a no-op", (change) => {
    if (change.event.type !== "brewTimer") return true;
    if (change.before.phase.kind === "brewing" && change.before.phase.generation === change.event.generation) return true;
    return change.ignored;
  }),
];
// ---- endskip
// ---- end

// ---- environment
// What can happen, and how often. The checker tries every order of these.
export const environment: Environment<CoffeeState, CoffeeEvent, CoffeeEffect> = {
  actions: [
    { label: "press brew", event: { type: "pressBrew" }, budget: 2 },
    { label: "lid opens", event: { type: "lidOpened" }, group: "lid moves", budget: 2, enabled: (state) => state.lid === "closed" },
    // ---- skip
    { label: "lid closes", event: { type: "lidClosed" }, group: "lid moves", budget: 2, enabled: (state) => state.lid === "open" },
    { label: "refill tank", event: { type: "refilled" }, budget: 1 },
    // ---- endskip
  ],
  classify: (effect) =>
    effect.type === "armBrewTimer" ? { kind: "armTimer", id: "brew", generation: effect.generation }
    : effect.type === "cancelBrewTimer" ? { kind: "cancelTimer", id: "brew" }
    : { kind: "ignore" },
  timerEvent: (_id, generation) => ({ type: "brewTimer", generation }),
};
// ---- end
