import { same, type Hardware, type Model, type Transition } from "./model";

/**
 * The event loop that runs a model for real: a FIFO queue, one event at a
 * time, effects handed to hardware after each step. Hardware that calls
 * `send` synchronously just enqueues; the loop picks it up next.
 *
 * The Zustand middleware is built on this; use it directly for anything
 * that isn't a React store.
 */
export interface Runtime<S, E> {
  readonly send: (event: E) => void;
  readonly getState: () => S;
}

export function createRuntime<S, E, F>(
  model: Model<S, E, F, never>,
  initial: S,
  hardware: Hardware<F, E>,
  options: {
    /** Called after every applied event. */
    onTransition?: (transition: Transition<S, E, F>) => void;
    /** Where the state lives. Defaults to a local variable; the Zustand middleware supplies the store. */
    read?: () => S;
    write?: (next: S, event: E) => void;
  } = {},
): Runtime<S, E> {
  let local = initial;
  const read = options.read ?? (() => local);
  const write = options.write ?? ((next: S) => { local = next; });
  const queue: E[] = [];
  let draining = false;

  const send = (event: E) => {
    queue.push(event);
    if (draining) return;
    draining = true;
    try {
      while (queue.length > 0) {
        const next = queue.shift() as E;
        const before = read();
        const [after, effects] = model.step(before, next);
        write(after, next);
        options.onTransition?.({ before, event: next, after, effects, ignored: effects.length === 0 && same(before, after) });
        for (const effect of effects) hardware(effect, send);
      }
    } finally {
      draining = false;
    }
  };

  return { send, getState: read };
}
