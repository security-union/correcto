# Entry point. `nix-build release.nix` runs every check that can be hermetic;
# `shell.nix` and `release.nix` import this file.
#
# The Swift toolchain itself is NOT provided by Nix: nixpkgs' Swift on Darwin
# cannot target iOS, watchOS or Mac Catalyst, so `swift build` and `swift test`
# use the Xcode toolchain (see Makefile: check). Nix pins everything around it.
{ pkgs ? import ./nix/nixpkgs.nix { } }:

let
  inherit (pkgs) lib;

  # Derived files never enter the source the derivations see, and neither do
  # these Nix files, so editing a check does not rebuild every check.
  generated = [ ".git" ".build" ".swiftpm" "DerivedData" "result" "target" "node_modules" "dist"
                "engine" "bindings" "CorrectoCoffee.xcframework"
                "default.nix" "release.nix" "shell.nix" "nix" ];
  src = lib.cleanSourceWith {
    src = ./.;
    filter = path: type:
      let base = baseNameOf path;
      in !(lib.elem base generated) && !(lib.hasSuffix ".xcodeproj" base);
  };

  # Everything around the two toolchains Nix cannot supply here: Swift comes
  # from Xcode, and Rust comes from rustup because the Apple cross targets are
  # not in nixpkgs' rustc. `release.nix` still builds and tests the Rust crates
  # hermetically for the host, and the checker engine for wasm32, with
  # nixpkgs' rustc.
  tools = {
    inherit (pkgs) swiftlint jq xcodegen nodejs python3 wasm-pack;
  };

  # ---- Rust: the framework crates, the example models, the Swift/Python surface ----
  # Tests run natively. The output carries the coffee cdylib and, under python/,
  # the UniFFI binding generated from it. The binding is generated here rather
  # than in the python check because uniffi's library mode runs `cargo metadata`,
  # which only resolves where the crates are vendored.
  rustCrates = [ "correcto-core" "correcto-ffi" "uniffi-bindgen" "coffee-machine" "coffee-machine-ffi" "microwave" ];
  rust = pkgs.rustPlatform.buildRustPackage {
    pname = "correcto-rust";
    version = "0.1.0";
    inherit src;
    cargoLock.lockFile = ./Cargo.lock;
    cargoBuildFlags = lib.concatMap (crate: [ "-p" crate ]) rustCrates;
    cargoTestFlags = lib.concatMap (crate: [ "-p" crate ]) rustCrates;
    doCheck = true;
    postInstall = ''
      echo "generating the Python binding"
      lib=$(find $out/lib -type f \( -name 'libcorrecto_coffee.dylib' -o -name 'libcorrecto_coffee.so' \))
      echo "library: $lib"
      CARGO_NET_OFFLINE=true $out/bin/uniffi-bindgen generate --library "$lib" --language python --out-dir $out/python 2>&1 \
        || { echo "uniffi-bindgen failed with status $?"; exit 1; }
      cp "$lib" $out/python/
      ls $out/python
    '';
  };

  # ---- The checker engine for the TypeScript core: Rust → wasm32 → wasm-bindgen ----
  # Same output `make ts-engine` produces with wasm-pack, built hermetically. The
  # wasm-bindgen crate is pinned to the CLI version nixpkgs ships (see
  # rust/correcto-engine-wasm/Cargo.toml); the two must match exactly.
  engine = pkgs.rustPlatform.buildRustPackage {
    pname = "correcto-engine";
    version = "0.1.0";
    inherit src;
    cargoLock.lockFile = ./Cargo.lock;
    nativeBuildInputs = [ pkgs.lld pkgs.wasm-bindgen-cli_0_2_126 ];
    buildPhase = ''
      runHook preBuild
      cargo build --release --frozen --target wasm32-unknown-unknown -p correcto-engine-wasm
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      wasm-bindgen --target web --out-dir $out --out-name correcto_engine \
        target/wasm32-unknown-unknown/release/correcto_engine.wasm
      runHook postInstall
    '';
    doCheck = false;
  };

  # ---- TypeScript: the core, through both React pages ----
  # npm dependencies come from each page's package-lock.json, one fixed-output
  # fetch per tarball, so no hash to maintain here. The lockfiles link `correcto`
  # to ../../../typescript; here the package is copied into node_modules instead,
  # with the engine built above beside its source, so `zustand` resolves from the
  # page's node_modules the way it does for any installed package.
  reactPages = [ "examples/microwave/react" "examples/coffee-machine/react" ];
  nodeModulesFor = page: pkgs.importNpmLock.buildNodeModules {
    npmRoot = ./. + "/${page}";
    nodejs = pkgs.nodejs;
  };
  typescript = pkgs.runCommand "correcto-typescript" {
    nativeBuildInputs = [ pkgs.nodejs ];
  } ''
    export HOME=$TMPDIR
    cp -r ${src} repo && chmod -R u+w repo && cd repo
    cp -r ${engine} typescript/engine
    ${lib.concatMapStringsSep "\n" (page: ''
      echo "== ${page}"
      ( cd ${page}
        cp -r ${nodeModulesFor page}/node_modules node_modules && chmod -R u+w node_modules
        rm -rf node_modules/correcto && cp -r ../../../typescript node_modules/correcto
        node_modules/.bin/tsc --noEmit
        node_modules/.bin/vitest run
      )
    '') reactPages}
    touch $out
  '';

  # ---- Python: the generic surface, generated from the Rust build, driving the model ----
  # The same trace the Rust and Swift checkers print, through UniFFI and ctypes.
  python = pkgs.runCommand "correcto-python" {
    nativeBuildInputs = [ pkgs.python3 ];
  } ''
    export HOME=$TMPDIR
    cp -r ${src} repo && chmod -R u+w repo && cd repo
    mkdir -p examples/coffee-machine/bindings
    cp -r ${rust}/python examples/coffee-machine/bindings/python
    python3 examples/coffee-machine/python/coffee.py --check | tee check.txt
    grep -q "worlds explored: 15" check.txt
    grep -q "VIOLATION: the pump never runs with the lid open" check.txt
    grep -q "^2\. lid opens" check.txt
    cp check.txt $out
  '';

  # ---- Lint ----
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
  inherit pkgs src tools lint rust engine typescript python;
}
