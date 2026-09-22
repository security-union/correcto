import { loadEngine } from "./engine";
import type { Model } from "./model";

/**
 * The checker. You describe what can happen (the environment), what must
 * always be true (the rules), and how many times the user may act (budgets).
 * The engine tries every order and returns either "every rule held across N
 * states" or the shortest sequence that breaks one.
 */

/** What an effect means to the environment. */
export type Op =
  | { kind: "armTimer"; id: string; generation: number }
  | { kind: "cancelTimer"; id: string }
  | { kind: "send"; message: unknown; to?: string; reliable?: boolean }
  | { kind: "request"; command: unknown }
  | { kind: "ignore" };

export interface Action<S, E> {
  /** Shown in traces: "press brew". */
  label: string;
  event: E;
  /** How many times the search may use it. Default 1. */
  budget?: number;
  /** Only offered when this holds. Default: always. */
  enabled?: (state: S) => boolean;
  /** Only for this machine. Default: any. */
  machine?: string;
  /** Actions in the same group share one budget. Default: the label. */
  group?: string;
}

export interface Environment<S, E, F> {
  actions: Action<S, E>[];
  /** Which effects arm timers, send messages, or ask hardware. Others are ignored. */
  classify?: (effect: F) => Op;
  /** The event a fired timer becomes. */
  timerEvent?: (id: string, generation: number) => E;
  /** The event a delivered message becomes. */
  deliverEvent?: (message: unknown, from: string) => E;
  /** The outcomes a hardware command may have; the checker tries each. */
  outcomes?: (command: unknown) => unknown[];
  outcomeEvent?: (command: unknown, outcome: unknown) => E;
}

/** A world as rules see it: every machine's state plus what is pending around them. */
export interface World<S> {
  machines: Record<string, S>;
  timers: { armed: { owner: string; id: string; generation: number }[] };
  channel: { in_flight: { from: string; to: string; message: unknown; mode: "Reliable" | "Unreliable" }[]; dropped: number };
  pending: { pending: { owner: string; command: unknown }[] };
  budgets: Record<string, number>;
}

export interface Rule<S> {
  name: string;
  /** "always": every reachable world. "quiescent": only when nothing more can happen. */
  when?: "always" | "quiescent";
  holds: (world: World<S>) => boolean;
}

export interface TransitionRule<S, E, F> {
  name: string;
  holds: (t: { before: S; event: E; after: S; effects: F[]; ignored: boolean }) => boolean;
}

export const always = <S>(name: string, holds: (world: World<S>) => boolean): Rule<S> => ({ name, when: "always", holds });
export const quiescent = <S>(name: string, holds: (world: World<S>) => boolean): Rule<S> => ({ name, when: "quiescent", holds });
export const transition = <S, E, F>(name: string, holds: TransitionRule<S, E, F>["holds"]): TransitionRule<S, E, F> => ({ name, holds });

/** The single-machine convenience: `machines[0]` state. */
export const the = <S>(world: World<S>): S => Object.values(world.machines)[0] as S;

export interface CheckStep<S, E> {
  label: string;
  machine: string | null;
  event: E | null;
  after: Record<string, S>;
  after_text: Record<string, string>;
}

export interface CheckResult<S, E> {
  model: string;
  worlds_explored: number;
  max_depth: number;
  exhaustive: boolean;
  /** The broken rule, or null when every rule held. */
  invariant: string | null;
  /** The counterexample, shortest there is. Empty when every rule held. */
  steps: CheckStep<S, E>[];
  /** The report as the checker prints it. */
  text: string;
}

export interface CheckConfig<S, E, F> {
  /** Initial state per machine. One entry for a single machine. */
  machines: Record<string, S>;
  environment: Environment<S, E, F>;
  rules?: Rule<S>[];
  transitionRules?: TransitionRule<S, E, F>[];
  options?: { maxDepth?: number; maxWorlds?: number };
  /** How to print a state in traces. Default: JSON. */
  describe?: (state: S) => string;
  name?: string;
}

export async function explore<S, E, F, P>(model: Model<S, E, F, P>, config: CheckConfig<S, E, F>): Promise<CheckResult<S, E>> {
  const engine = await loadEngine();
  const env = config.environment;
  const spec = {
    machines: config.machines,
    step: (state: S, event: E) => model.step(state, event),
    environment: {
      actions: env.actions.map(({ label, event, budget, machine, group }) => ({
        label, event, budget: budget ?? 1, machine: machine ?? null, group: group ?? null,
      })),
      enabled: env.actions.map((a) => a.enabled ?? null),
      classify: env.classify ?? (() => ({ kind: "ignore" })),
      timerEvent: env.timerEvent,
      deliverEvent: env.deliverEvent,
      outcomes: env.outcomes,
      outcomeEvent: env.outcomeEvent,
    },
    rules: (config.rules ?? []).map(({ name, when }) => ({ name, when: when ?? "always" })),
    ruleFns: (config.rules ?? []).map((r) => r.holds),
    transitionRules: (config.transitionRules ?? []).map(({ name }) => ({ name })),
    transitionRuleFns: (config.transitionRules ?? []).map((r) => r.holds),
    options: { max_depth: config.options?.maxDepth ?? 64, max_worlds: config.options?.maxWorlds ?? 500_000 },
  };
  const raw = engine(spec) as CheckResult<S, E>;
  const describe = config.describe ?? ((s: S) => JSON.stringify(s));
  const steps = raw.steps.map((s) => ({
    ...s,
    after_text: Object.fromEntries(Object.entries(s.after).map(([id, st]) => [id, describe(st)])),
  }));
  const result: CheckResult<S, E> = { ...raw, model: config.name ?? "model", steps, text: "" };
  result.text = render(result, config.machines, describe);
  return result;
}

function eventText(event: unknown): string {
  if (typeof event === "string") return event;
  if (event && typeof event === "object" && "type" in event) {
    const { type, ...rest } = event as { type: string } & Record<string, unknown>;
    const args = Object.entries(rest).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ");
    return args ? `${type}(${args})` : type;
  }
  return JSON.stringify(event);
}

/** The same layout the Swift and Rust cores print. */
function render<S, E>(r: CheckResult<S, E>, initial: Record<string, S>, describe: (s: S) => string): string {
  const lines = [`worlds explored: ${r.worlds_explored}, max depth: ${r.max_depth}`];
  if (!r.exhaustive) lines.push("stopped at a limit");
  if (!r.invariant) {
    lines.push("all invariants hold");
    return lines.join("\n");
  }
  lines.push(`VIOLATION: ${r.invariant}`, "initial:");
  for (const [id, s] of Object.entries(initial).sort()) lines.push(`  ${id}: ${describe(s)}`);
  let previous = Object.fromEntries(Object.entries(initial).map(([id, s]) => [id, describe(s)]));
  r.steps.forEach((step, i) => {
    lines.push(`${i + 1}. ${step.label}`);
    if (step.machine && step.event !== null) {
      const after = step.after_text[step.machine];
      const arrow = previous[step.machine] === after ? "stays" : `→ ${after}`;
      lines.push(`     [${step.machine}] ${eventText(step.event)} ${arrow}`);
    }
    previous = step.after_text;
  });
  return lines.join("\n");
}
