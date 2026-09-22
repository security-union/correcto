# Contributing

Correcto is one framework with three implementations, and every change to a model's
behaviour has to hold in all of them. This page is the build matrix and the rules.

## Layout

```
swift/        rust/        typescript/     one directory per implementation
examples/<name>/<language>/               each example, one directory per language or host
conformance/                              checker results every implementation must reproduce
docs/                                     design, getting started, adoption
```

`Package.swift` and `Cargo.toml` stay at the repository root: SwiftPM resolves a git
dependency only from there, and Cargo needs the example crates under its workspace root.

## Toolchains

| What | Comes from | Why |
|---|---|---|
| Swift | Xcode | nixpkgs' Swift cannot target Apple platforms |
| Rust | rustup, with the Apple and `wasm32-unknown-unknown` targets | cross targets are not in nixpkgs' rustc |
| Everything else (node, python, swiftlint, xcodegen, wasm-pack, jq) | `nix-shell` | pinned in `nix/nixpkgs.nix` |

Never use the system Python or an ad-hoc pip install. Never add a `flake.nix`.

## Checks before a pull request

```bash
swift test                                   # the Swift framework
cargo test                                   # the Rust crates and the example models
make ts-test                                 # the TypeScript core, through both React pages
make lint                                    # swiftlint, strict
nix-build release.nix --no-out-link          # the hermetic subset CI runs
```

A change to a model updates `conformance/` only when the model's behaviour changed on
purpose, and the same JSON has to come out of every implementation that has that model.

## Rules that hold everywhere

- `State`, `Event`, `Effect` and every `Env` are plain data: hashable, serialisable, no
  closures, no references.
- `step` performs no side effects. It returns effects; the runtime performs them.
- Every environment is bounded by budgets, or exploration never ends.
- Machines iterate in sorted order; exploration is deterministic.
- Search is breadth-first, so the first violation has the shortest trace.
- Examples are textbook ones. Versions of a model are named by fact: "buggy", "fixed",
  and "verified" only after a check has passed.
- No one-letter or clever names in code a reader will see.

## Voice

Docs sound like a person talking to a roboticist or a UI developer. Correcto is a
framework for model-first development; the checker is a consequence of the method, not
the pitch.
