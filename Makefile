# Swift builds use the Xcode toolchain; Rust comes from rustup (Apple + wasm32
# cross targets); Nix supplies the rest and the hermetic Rust build.
#
# Layout:  swift/  rust/  typescript/   one directory per implementation of the framework
#          examples/<name>/<language>/   each example, one directory per language or host
#          Package.swift and Cargo.toml stay at the root: SwiftPM and Cargo resolve from here.
.PHONY: check build test lint nix-lint rust-test examples-test coffee coffee-check coffee-bindings coffee-python coffee-react coffee-xcode coffee-xcode-build clean

# ---- everything ---------------------------------------------------------------
# Every check on every platform. The hermetic ones run inside Nix (release.nix:
# Rust, the wasm engine, TypeScript, Python, lint); Swift runs with Xcode's
# toolchain because nixpkgs' Swift cannot target Apple platforms.
check:
	nix-build release.nix --no-out-link
	swift test
	$(MAKE) examples-test

# ---- the framework -----------------------------------------------------------
build:
	swift build

test:
	swift test

rust-test:
	cargo test

lint:
	swiftlint lint --strict --quiet --config swift/.swiftlint.yml

nix-lint:
	nix-build release.nix -A lint --no-out-link

# ---- the examples ------------------------------------------------------------
examples-test:
	cd examples/coffee-machine/swift && swift test
	cd examples/handshake/swift && swift test
	cargo test -p coffee-machine -p microwave

# Drive the Swift coffee machine from the keyboard.
coffee:
	cd examples/coffee-machine/swift && swift run coffee

# Watch the checker catch the buggy coffee machine (Swift and Rust).
coffee-check:
	cd examples/coffee-machine/swift && swift test --filter testBuggyMachineRunsThePumpWithTheLidOpen 2>&1 | sed -n '/worlds explored/,/^2\. /p;/^2\. /,/^     \[machine\]/p' | awk '!seen[$$0]++'
	cargo test -q -p coffee-machine buggy -- --nocapture 2>&1 | sed -n '/worlds explored/,/LidOpened/p'

# Correcto's generic Swift/Python surface with the coffee machine registered:
# static libraries for macOS/iOS, the xcframework, and the generated Swift + Python.
# Add the targets once:
#   rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios x86_64-apple-darwin wasm32-unknown-unknown
COFFEE_BINDINGS = examples/coffee-machine/bindings
coffee-bindings:
	for t in aarch64-apple-darwin x86_64-apple-darwin aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do \\
	  cargo build -q -p coffee-machine-ffi --release --target $$t; done
	mkdir -p target/universal-sim target/universal-mac && \\
	  lipo -create target/aarch64-apple-ios-sim/release/libcorrecto_coffee.a target/x86_64-apple-ios/release/libcorrecto_coffee.a -output target/universal-sim/libcorrecto_coffee.a && \\
	  lipo -create target/aarch64-apple-darwin/release/libcorrecto_coffee.a target/x86_64-apple-darwin/release/libcorrecto_coffee.a -output target/universal-mac/libcorrecto_coffee.a
	cargo run -q -p uniffi-bindgen -- generate --library target/aarch64-apple-darwin/release/libcorrecto_coffee.dylib --language swift --out-dir $(COFFEE_BINDINGS)/CorrectoCoffee/generated
	cargo run -q -p uniffi-bindgen -- generate --library target/aarch64-apple-darwin/release/libcorrecto_coffee.dylib --language python --out-dir $(COFFEE_BINDINGS)/python
	cargo build -q -p coffee-machine-ffi && cp target/debug/libcorrecto_coffee.dylib $(COFFEE_BINDINGS)/python/
	cd $(COFFEE_BINDINGS)/CorrectoCoffee && rm -rf CorrectoCoffee.xcframework headers && mkdir -p headers Sources/CorrectoCoffee && \\
	  cp generated/correcto_ffiFFI.h headers/ && cp generated/correcto_ffiFFI.modulemap headers/module.modulemap && \\
	  cp generated/correcto_ffi.swift Sources/CorrectoCoffee/ && \\
	  xcodebuild -create-xcframework \\
	    -library ../../../../target/universal-mac/libcorrecto_coffee.a -headers headers \\
	    -library ../../../../target/aarch64-apple-ios/release/libcorrecto_coffee.a -headers headers \\
	    -library ../../../../target/universal-sim/libcorrecto_coffee.a -headers headers \\
	    -output CorrectoCoffee.xcframework | tail -1

# ---- the TypeScript core ------------------------------------------------------
# The checker engine (Rust → wasm) ships inside typescript/; the model,
# rules, runtime and Zustand middleware are TypeScript.
ts-engine:
	wasm-pack build rust/correcto-engine-wasm --target web --out-dir ../../typescript/engine --out-name correcto_engine

ts-test: ts-engine
	cd examples/microwave/react && npm install --no-audit --no-fund && npx vitest run
	cd examples/coffee-machine/react && npm install --no-audit --no-fund && npx vitest run

# The tutorial page: the textbook microwave oven (Clarke, Grumberg & Peled) on Zustand.
microwave-react: ts-engine
	cd examples/microwave/react && npm install --no-audit --no-fund && npm run dev

microwave-react-build: ts-engine
	cd examples/microwave/react && npm install --no-audit --no-fund && npm run build

# Python drives the Rust model. Python comes from the pinned nixpkgs, never the system.
coffee-python:
	nix-shell -p python3 --run "python3 examples/coffee-machine/python/coffee.py"

coffee-react: ts-engine
	cd examples/coffee-machine/react && npm install --no-audit --no-fund && npm run dev

# Generate examples/coffee-machine/xcode/CoffeeMachine.xcodeproj (xcodegen from the pinned nixpkgs).
coffee-xcode:
	cd examples/coffee-machine/xcode && nix-shell ../../../shell.nix --run "xcodegen generate"

# Build all four app schemes without signing (needs coffee-bindings first).
coffee-xcode-build: coffee-xcode
	for s in CoffeeMachine-macOS CoffeeMachineRust-macOS; do \\
	  xcodebuild -project examples/coffee-machine/xcode/CoffeeMachine.xcodeproj -scheme $$s -destination 'platform=macOS' build CODE_SIGNING_ALLOWED=NO | grep -E "error:|BUILD"; done
	for s in CoffeeMachine-iOS CoffeeMachineRust-iOS; do \\
	  xcodebuild -project examples/coffee-machine/xcode/CoffeeMachine.xcodeproj -scheme $$s -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO | grep -E "error:|BUILD"; done

clean:
	rm -rf .build target examples/*/swift/.build examples/*/react/dist typescript/engine
