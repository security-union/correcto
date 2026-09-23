# CLAUDE.md

Correcto is a framework for model-first software development (write the model first, prove its
rules, build the app on it), for mobile and web apps: a pure state
machine contract (`Correcto`), an exhaustive explorer over multi-machine worlds
(`CorrectoCheck`), XCTest glue (`CorrectoTesting`), and a SwiftUI store
(`CorrectoUI`). Swift package; consumed by Remote Shutter (`../remote-shutter`) the
same way Stormo is.

Layout: one directory per implementation of the framework: `swift/` (Sources, Tests),
`rust/` (`correcto-core`, `correcto-engine-wasm`, `correcto-ffi`, `uniffi-bindgen`) and
`typescript/`. `Package.swift` and `Cargo.toml` stay at the repository root because SwiftPM
and Cargo resolve from there. The framework never mentions an example. Each example under
`examples/<name>/` has one directory per language or host: `swift/`, `rust/`, `react/`, and
for the coffee machine also `rust-ffi/`, generated `bindings/`, `python/` and an xcodegen
`xcode/` project. Cargo workspace root is the repo
root. Bindings are generic: `Machine` by model name over JSON; an app registers models
with `correcto_core::models!`. The filesystem is case-insensitive.

Headline example (2026-09-21): the textbook microwave oven from Clarke, Grumberg & Peled,
`examples/microwave/` (Rust model = conformance source; React page = the tutorial). The
coffee machine stays as the Swift example. Examples must be textbook ones, never invented.

## Commands

```bash
make check           # everything: nix-build release.nix (rust, engine, typescript, python, lint) + swift test
swift build          # Xcode toolchain, not Nix (nixpkgs Swift cannot target Apple platforms)
swift test           # the framework on its own fixtures (Ping, Toggle, Sink)
make examples-test   # coffee machine + handshake, Swift and Rust
make coffee          # terminal coffee machine: b brew, l lid, r refill, q quit
make rust-test       # cargo test at the workspace root
make coffee-bindings               # regenerate the Swift/Python coffee surface after a model change
make ts-engine                     # the checker engine (Rust → wasm) for typescript/
make coffee-xcode-build            # generate + build all four app schemes
nix-build release.nix -A rust --no-out-link   # one hermetic check; attributes: rust engine typescript python lint
make lint            # swiftlint --strict (nix-shell provides swiftlint)
nix-build release.nix -A lint --no-out-link
```

Classic Nix only: `default.nix`, `release.nix`, `shell.nix`, pin in `nix/nixpkgs.nix`. No flakes.
Swift comes from Xcode and Rust from rustup (Apple/wasm32 cross targets); Nix supplies the rest
and the hermetic Rust build. Python is always Nix's (`make python`), never the system one.

## Rules that must hold

- `State`, `Event`, `Effect` and every `Env` are plain data: Hashable, Codable,
  Sendable, no closures, no object references. Exploration, trace files and a
  later Rust port all depend on it.
- `Model.step` performs no side effects. It returns effects; `Runtime` performs them.
- `Environment.choices` must be bounded (budgets in `Env`) or exploration never ends.
- Iterate machines in sorted order everywhere; exploration must be deterministic.
- Breadth-first search is deliberate: the first violation has the shortest trace. Keep it.

Docs: `README.md` (the pitch, framework-first: the microwave in TypeScript, then a Swift
section holding the coffee machine and all Swift code), `docs/GETTING-STARTED.md` (your own
model in ten steps), `docs/DESIGN.md` (definitions, checker, method), `docs/RUST-CORE.md`
(layout, generic bindings), `examples/handshake/README.md` (two machines), `docs/ADOPTION.md`.
Versions of a model are named by fact: "buggy" / "fixed", "verified" only after a check passes.
Value proposition, in Dario's words: a framework for model-first software development, never
"a checker for the state machine you already write". The checker is a consequence of the method.
Voice: human, direct, general audience (a roboticist, a UI dev). Never written around Remote Shutter.

## Naming

- No one-letter or clever variable names in code a reader will see (examples, docs,
  listings, the framework's public surface). `world`, not `w`; `state`, not `s`. Terse names
  are fine in pure math and rat poison in programming: a reader hits `the(w)` and stops.
  Names say what the thing is.
