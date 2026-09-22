# Pinned nixpkgs. Same revision Stormo pins, so the two repos share a store.
# Bump by changing `rev` and re-running:
#   nix-prefetch-url --unpack https://github.com/NixOS/nixpkgs/archive/<rev>.tar.gz
let
  rev = "335f0738cb2fa9708f3f428e39d2eae975d1338d";
  sha256 = "15ac9jjvzdqkxwjzldzpj46caibvh2gvc3f83wlgplb8d8bw8wsc";
in
import (fetchTarball {
  url = "https://github.com/NixOS/nixpkgs/archive/${rev}.tar.gz";
  inherit sha256;
})
