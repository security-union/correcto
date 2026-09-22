# What CI builds: `nix-build release.nix --no-out-link` builds every attribute
# here, each one a check that fails the build when it fails.
#
#   rust        cargo test: the framework crates, the example models, the Swift/Python surface
#   engine      the checker engine for the TypeScript core, Rust → wasm32 → wasm-bindgen
#   typescript  tsc and Vitest on both React pages, on the engine above
#   python      the UniFFI Python surface, generated from the Rust build, running the checker
#   lint        swiftlint --strict over the Swift framework and examples
#
# Swift compilation and tests are not Nix derivations (see default.nix), so
# `make check` runs this file and then `swift test` with Xcode's toolchain.
let
  correcto = import ./default.nix { };
in
{
  inherit (correcto) rust engine typescript python lint;
}
