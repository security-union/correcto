/**
 * A model is a pure step function over plain data.
 *
 * `step(state, event)` returns the next state and the effects to perform, as
 * data. It never performs them: the store's runtime does, through the
 * `Hardware` you give it, and the checker never performs them at all. That is
 * what lets one function be both the app's reducer and the thing the checker
 * proves rules about.
 */

/** Next state plus the effects to perform. */
export type Step<S, F> = readonly [S, readonly F[]];

export interface Model<S, E, F, P = void> {
  /** Build the initial state. `params` is whatever your app needs to pass in. */
  readonly initial: (params: P) => S;
  /** Total: every state handles every event. Return `ignore(state)` for "not for me". */
  readonly step: (state: S, event: E) => Step<S, F>;
}

export function defineModel<S, E, F, P = void>(model: Model<S, E, F, P>): Model<S, E, F, P> {
  return model;
}

/** The event is ignored in this state: no change, no effects. */
export function ignore<S, F>(state: S): Step<S, F> {
  return [state, []];
}

/** A transition, as observers see it. */
export interface Transition<S, E, F> {
  readonly before: S;
  readonly event: E;
  readonly after: S;
  readonly effects: readonly F[];
  /** True when the event changed nothing and asked for nothing. */
  readonly ignored: boolean;
}

/**
 * Performs effects. The only code in a Correcto app that touches hardware,
 * the network, timers or the clock. Results come back through `send`.
 */
export type Hardware<F, E> = (effect: F, send: (event: E) => void) => void;

/** Deep structural equality for plain data. */
export function same(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/** Canonical JSON: keys sorted, so equal data prints equal. */
export function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as object).sort()) out[key] = sortKeys((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}
