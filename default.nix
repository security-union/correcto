# Entry point. `nix-build` builds the lint check; `shell.nix` and `release.nix`
# import this file.
#
# The Swift toolchain itself is NOT provided by Nix: nixpkgs' Swift on Darwin
# cannot target iOS, watchOS or Mac Catalyst, so `swift build` and `swift test`
# use the Xcode toolchain (see Makefile). Nix pins everything around it.
{ pkgs ? import ./nix/nixpkgs.nix { } }:

let
  inherit (pkgs) lib;

  generated = [ ".build" ".swiftpm" "DerivedData" "result" "target" "node_modules" "dist"
                "bindings" "CorrectoCoffee.xcframework" ];
  src = lib.cleanSourceWith {
    src = ./.;
    filter = path: type:
      let base = baseNameOf path;
      in !(lib.elem base generated) && !(lib.hasSuffix ".xcodeproj" base);
  };

  # Everything around the two toolchains Nix cannot supply here: Swift comes
  # from Xcode, and Rust comes from rustup because the Apple and wasm32 cross
  # targets are not in nixpkgs' rustc. `release.nix` still builds and tests the
  # Rust crates hermetically for the host with nixpkgs' rustc.
  tools = {
    inherit (pkgs) swiftlint jq xcodegen nodejs python3 wasm-pack;
  };

  rust = pkgs.rustPlatform.buildRustPackage {
    pname = "correcto-rust";
    version = "0.1.0";
    src = src;
    cargoLock.lockFile = ./Cargo.lock;
    # The framework crates and the example models, natively. The engine crate for
    # the TypeScript core needs the wasm32 target (rustup, see Makefile: ts-engine).
    cargoBuildFlags = [ "-p" "correcto-core" "-p" "correcto-ffi" "-p" "coffee-machine" "-p" "coffee-machine-ffi" "-p" "microwave" ];
    cargoTestFlags = [ "-p" "correcto-core" "-p" "correcto-ffi" "-p" "coffee-machine" "-p" "coffee-machine-ffi" "-p" "microwave" ];
    doCheck = true;
  };

  lint = pkgs.runCommand "correcto-lint" {
    nativeBuildInputs = [ tools.swiftlint ];
  } ''
    export HOME=$TMPDIR
    cd ${src}
    swiftlint lint --strict --quiet --no-cache --config swift/.swiftlint.yml
    touch $out
  '';
in
{
  inherit pkgs src tools lint rust;
}
