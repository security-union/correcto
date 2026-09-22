# What CI builds: `nix-build release.nix`.
#
# Swift compilation and tests are not Nix derivations (see default.nix), so CI
# also runs `make test` on a macOS runner with Xcode. This file carries every
# check that can be made hermetic.
let
  correcto = import ./default.nix { };
in
{
  inherit (correcto) lint rust;
}
