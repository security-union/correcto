import type { StateCreator } from "zustand";
import type { Hardware, Model, Transition } from "./model";
import { createRuntime } from "./runtime";

/**
 * Install a model in a Zustand store.
 *
 *   const useCoffee = create(devtools(model(coffee, { water: 2 }, hardware)));
 *   const water = useCoffee((store) => store.water);
 *   useCoffee((store) => store.send)({ type: "pressBrew" });
 *
 * The store's state is the model's state plus `send`. `send` runs `step`,
 * writes the next state (named after the event, so devtools shows it), and
 * hands the effects to `hardware`. Views send events and read state; in
 * development, writing a model field any other way throws.
 */
export type ModelState<S, E> = S & { readonly send: (event: E) => void };

export interface ModelOptions<S, E, F> {
  onTransition?: (transition: Transition<S, E, F>) => void;
  /** Off by default in production builds; on otherwise. */
  guard?: boolean;
}

export function model<S extends object, E, F, P = void>(
  def: Model<S, E, F, P>,
  params: P,
  hardware: Hardware<F, E>,
  options: ModelOptions<S, E, F> = {},
): StateCreator<ModelState<S, E>, [], [], ModelState<S, E>> {
  return (set, get, api) => {
    const initial = def.initial(params);
    const keys = Object.keys(initial) as (keyof S)[];
    const pick = (): S => {
      const whole = get() as unknown as Record<keyof S, unknown>;
      const out = {} as S;
      for (const key of keys) (out as Record<keyof S, unknown>)[key] = whole[key];
      return out;
    };
    let internal = false;

    const runtime = createRuntime<S, E, F>(def as Model<S, E, F, never>, initial, hardware, {
      read: pick,
      write: (next, event) => {
        internal = true;
        try {
          // Third argument names the action for zustand/middleware devtools; plain stores ignore it.
          (set as (partial: Partial<ModelState<S, E>>, replace?: false, name?: string) => void)(
            next as Partial<ModelState<S, E>>, false, eventName(event));
        } finally {
          internal = false;
        }
      },
      onTransition: options.onTransition,
    });

    const guard = options.guard ?? !isProduction();
    if (guard) {
      const original = api.setState;
      api.setState = ((partial: unknown, replace?: boolean) => {
        if (!internal) {
          const patch = typeof partial === "function" ? (partial as (s: unknown) => unknown)(api.getState()) : partial;
          const touched = patch && typeof patch === "object" ? keys.find((k) => k in (patch as object)) : undefined;
          if (touched !== undefined) {
            throw new Error(`correcto: "${String(touched)}" is model state; change it by sending an event, not setState`);
          }
        }
        return (original as (p: unknown, r?: boolean) => void)(partial, replace);
      }) as typeof api.setState;
    }

    return { ...initial, send: runtime.send } as ModelState<S, E>;
  };
}

function eventName(event: unknown): string {
  if (typeof event === "string") return event;
  if (event && typeof event === "object" && "type" in event) return String((event as { type: unknown }).type);
  return "event";
}

function isProduction(): boolean {
  const p = (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process;
  return p?.env?.NODE_ENV === "production";
}
