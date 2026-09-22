# Dev environment: `nix-shell`, then `make test`.
let
  correcto = import ./default.nix { };
  inherit (correcto) pkgs tools;
in
pkgs.mkShell {
  packages = [ tools.swiftlint tools.jq tools.xcodegen tools.nodejs tools.python3 tools.wasm-pack ];

  shellHook = ''
    if ! xcode-select -p >/dev/null 2>&1; then
      echo "correcto: Xcode command line tools not found; swift build/test need them." >&2
    fi
    if ! command -v rustup >/dev/null 2>&1; then
      echo "correcto: rustup not found; the Rust core and its Apple/wasm targets need it (see Makefile: coffee-bindings, ts-engine)." >&2
    fi
  '';
}
