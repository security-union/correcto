# One model, every language: the Rust core and its bindings

## Direction, as of 2026-09-21

Users write the model in their own language and never see Rust. Each language gets
a native core: the model contract, the runtime, the rules and environment API, and
a UI binding. What is shared, once, is the checker engine (`rust/correcto-engine-wasm`
for TypeScript; the same idea will back the other cores), invisible behind each
language's `explore`. The `conformance/` fixtures are what every core must reproduce.
The generic "one Rust model, many hosts" surfaces below still exist but are not the
main path.

## Why

The README's thesis is that the checked object and the shipped object are the same
object. That only holds if there is one object. A Swift `step`, a Python `step` and a
JavaScript `step` are three, and they will drift like any three copies. So the model
lives in Rust once, the checker lives in Rust once, and each language gets a thin
binding: a handle it can send events to, observe, and ask for its state. UIs stay
native. Hardware handlers stay native, because a Python script and an iPhone don't
have the same timer.

The Swift package stays. It's the reference design, it's what the Remote Shutter
migration uses, and a Swift-only model is still the right call for a Swift-only app.
The Rust core is for the case this document is about: one model, several front ends.

## Layout

The framework and the examples are separate trees. Nothing in the framework names
the coffee machine.

```
Cargo.toml, Package.swift    at the root, where Cargo and SwiftPM resolve from
swift/                        the Swift framework: Sources/ (Correcto, CorrectoCheck,
                              CorrectoTesting, CorrectoUI) and Tests/
rust/
  correcto-core/              Model, Runtime, Checker, and the models-as-data layer
                              (DynModel, Registry, CheckResult, the models! macro)
  correcto-engine-wasm/       the checker engine for the TypeScript core: step, rules and the
                              environment stay JavaScript callbacks; the search runs here
  correcto-ffi/               generic Swift/Python surface for a Rust model (not the main path)
  uniffi-bindgen/             the bindgen binary, pinned to our uniffi version
typescript/                   the TypeScript core: defineModel, runtime, explore, the Zustand
                              middleware; ships the engine wasm (make ts-engine)
conformance/                  expected checker results every core must reproduce
examples/
  coffee-machine/
    rust/                     the Rust model, its rules, check(), and registered_fixed()/registered_buggy()
    swift/                    the Swift model, `coffee` terminal app, SwiftUI view, tests
    rust-ffi/                 ten lines: correcto-ffi with the coffee models registered → libcorrecto_coffee
    bindings/                 generated: CorrectoCoffee/ (Swift package + xcframework), python/ (module + dylib)
    python/coffee.py          drives the model by name through the generic surface
    react/                    the tutorial page: the model in coffee.ts, a Zustand store, Vitest
                              conformance tests, all on typescript/
    xcode/                    xcodegen project: CoffeeMachine-* (Swift model), CoffeeMachineRust-* (Rust core)
  handshake/                  two machines over a lossy channel: Swift package, README
  microwave/
    rust/                     the textbook microwave oven (Clarke, Grumberg & Peled) in Rust;
                              source of conformance/microwave-*.json
    react/                    THE tutorial page: the same oven in TypeScript, a Zustand store,
                              Vitest conformance tests, on typescript/
```

## The core, in Rust

Same shapes as the Swift package, same names where the language allows:

| Swift | Rust |
|---|---|
| `protocol Model` with associated `State/Event/Effect`, `static func step` | `trait Model` on a unit struct, `fn step(&State, &Event) -> Step` |
| `Runtime` actor, `tell`, `apply`, `handle`, `observe` | `Runtime<M>` with a mutex-guarded inbox; `tell` drains synchronously, one drainer at a time |
| `EffectHandler` protocol | `trait EffectHandler<M>` with `perform(&effect, emit)` |
| `World`, `Environment`, `Choice` | same, `BTreeMap<MachineId, State>` for deterministic order |
| `Channel`, `Timers`, `Oracle` with key paths | same, with a lens closure `Fn(&mut Env) -> &mut Self` |
| `WorldInvariant(.always / .quiescent)`, `TransitionInvariant` | `WorldInvariant::always / ::quiescent`, `TransitionInvariant::new` |
| `Explorer.explore` → `Report`, `WorldTrace` (Codable, printable) | `Explorer::explore` → `Report`, `WorldTrace` (serde, `Display`) |

The trace prints identically in both. That is deliberate: a counterexample found in
CI on the Rust core should read the same as one found in Xcode.

The runtime is synchronous. `tell` pushes and drains; a handler or a timer thread that
calls `tell` mid-drain enqueues and returns, and the draining thread picks it up.
That is the simplest thing that is correct across an FFI boundary where the host may
not have async at all (Python) or has a different one (JavaScript).

## The binding surface

Rust generics do not cross an FFI or wasm boundary, so the surface is the same for
every model: a `Machine` addressed by model name, with state, events and effects as
JSON. `correcto-core::dynamic` provides `DynModel`, `Registry` and `Registered<M>`,
which adapts any typed model with three closures (initial state from params, describe,
check). An app registers its models once:

```rust
pub use correcto_ffi::*;
correcto_core::models! {
    coffee_machine::registered_fixed(),
    coffee_machine::registered_buggy(),
}
```

That macro defines the one symbol the generic crates link against. The old design,
a hand-written binding crate per model with mirrored types, is gone.

```rust
// rust/correcto-ffi (UniFFI)
#[uniffi::export(with_foreign)]
pub trait EffectHandler: Send + Sync { fn perform(&self, effect_json: String); }
#[uniffi::export(with_foreign)]
pub trait Observer: Send + Sync {
    fn on_transition(&self, event_json: String, after_json: String, effects_json: String, ignored: bool);
}

#[uniffi::export] impl Machine {
    #[uniffi::constructor]
    pub fn new(model: String, params_json: String, handler: Arc<dyn EffectHandler>, observer: Arc<dyn Observer>)
        -> Result<Arc<Self>, CorrectoError>;
    pub fn send(&self, event_json: String) -> Result<(), CorrectoError>;
    pub fn state_json(&self) -> String;
    pub fn describe(&self) -> String;
}
#[uniffi::export] pub fn models() -> Vec<String>;
#[uniffi::export] pub fn check(model: String) -> Result<String, CorrectoError>;      // CheckResult as JSON
#[uniffi::export] pub fn check_text(model: String) -> Result<String, CorrectoError>; // the printed report
```

Hardware results come back the same way in every language: the host calls `send`.
A timer is "arm on `ArmBrewTimer`, later call `send(BrewTimer { generation })`".
The Rust side never owns a timer, so the same core works under GCD, `threading.Timer`
and `setTimeout` without knowing which.

- **Swift and Python** come from UniFFI over `correcto-ffi`, generated from the app's
  library (`make coffee-bindings`). Swift gets an xcframework; Python a `.py` plus a
  dylib loaded with ctypes. The module is `correcto_ffi` in both.
- **JavaScript** does not go through this surface. The browser runs the TypeScript core
  (`typescript/`); only the checker's search engine is Rust, compiled to wasm
  by `make ts-engine`.

## The three front ends

All three render the same string and offer the same four actions. That is the demo:
same model, same traces, three languages, three kinds of timer.

- **Xcode app.** `examples/coffee-machine/xcode`: `CoffeeMachine-*` schemes use the Swift
  model through `CorrectoUI.Store`; `CoffeeMachineRust-*` schemes drive Correcto's
  generic `Machine` by name and decode the JSON state in a small `ObservableObject`.
- **Python.** `examples/coffee-machine/python/coffee.py`: `EffectHandler` with
  `threading.Timer`, an `Observer` that prints, the same four keys as `make coffee`.
  `--buggy` picks the other model, `--check` prints the checker's trace. Python is
  provided by Nix, never the system one.
- **React.** `examples/coffee-machine/react`: Vite, React 19, TypeScript, Mantine, on the
  TypeScript core. The model is `coffee.ts`, the store is Zustand with the `model`
  middleware, and Vitest runs the checker against the conformance fixtures. The page is
  a tutorial in seven chapters: the bug you can't reproduce, why tests miss it, model
  first, "Find the bug" (the checker runs in the browser and replays the trace on the
  diagram), the fix and the proof, the store before and after, and what it costs. The
  two versions are called "has a bug" and "fixed"; "verified" appears only after the
  checker has passed on the fixed one. The headline page is `examples/microwave/react`.

## Where it stands

1. Core crate and coffee crate, tests green, traces identical to Swift. *(done)*
2. `correcto-ffi` (generic) with UniFFI; Python binding; `examples/coffee-machine/python/coffee.py` runs, timer
   included, and `--check` prints the same trace. *(done)*
3. Swift binding; xcframework with macOS universal, iOS device and universal simulator
   slices; `CoffeeMachineRust-macOS` and `-iOS` schemes build. *(done)*
4. The TypeScript core with the Rust search engine as wasm (`correcto-engine-wasm`);
   both React pages run on it and match the conformance fixtures. The earlier generic
   browser surface (`correcto-wasm`) is gone. *(done)*
5. Nix: `shell.nix` provides xcodegen, node, python, wasm-pack, swiftlint, jq. Rust itself
   comes from rustup because the Apple and wasm32 cross targets are not in nixpkgs'
   rustc. `release.nix` builds and tests the three native crates hermetically with
   nixpkgs' rustc. *(done)*
6. Next: a `Model` foreign trait so a Swift or Python `step` can be checked by the Rust
   explorer with the state as bytes. That makes the Rust checker the only checker and
   retires the Swift one. Not before this all sits for a while.

## Rebuilding after a change to the model

```bash
make rust-test           # the framework crates and the model
make coffee-bindings     # Swift + Python surface with the coffee models, from release builds
make ts-engine           # the checker engine for the TypeScript core
make coffee-xcode-build  # all four app schemes (needs coffee-bindings first)
```

The generated files are gitignored. A fresh clone runs `make coffee-bindings ts-engine` once.

## What stays true

- State, Event, Effect are plain data on both sides of every boundary.
- The host owns time and hardware. The core owns state and logic.
- One trace format. If Python and Xcode print different traces for the same bug,
  something is wrong and the test suite should say so.
