// swift-tools-version:5.9
import PackageDescription

// Correcto's generic Swift surface (rust/correcto-ffi) with the coffee machine
// registered in it. `Sources/CorrectoCoffee/correcto_ffi.swift` and the
// xcframework are generated: `make coffee-bindings` at the repo root.
let package = Package(
    name: "CorrectoCoffee",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "CorrectoCoffee", targets: ["CorrectoCoffee"]),
    ],
    targets: [
        .binaryTarget(name: "correcto_ffiFFI", path: "CorrectoCoffee.xcframework"),
        .target(name: "CorrectoCoffee", dependencies: ["correcto_ffiFFI"], path: "Sources/CorrectoCoffee"),
    ]
)
