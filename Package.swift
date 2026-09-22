// swift-tools-version:5.9
import PackageDescription

// The framework. Examples live in examples/<name>/swift as their own packages
// and depend on this one; nothing here knows about them.
let package = Package(
    name: "correcto",
    platforms: [
        .iOS(.v15),
        .macOS(.v12),
        .watchOS(.v8),
        .macCatalyst(.v15),
    ],
    products: [
        // Ships in the app: the Model contract and the Runtime interpreter.
        .library(name: "Correcto", targets: ["Correcto"]),
        // Runs in tests: multi-machine worlds, environments, the explorer.
        .library(name: "CorrectoCheck", targets: ["CorrectoCheck"]),
        // XCTest glue: assertions over reports, trace replay, counterexample files.
        .library(name: "CorrectoTesting", targets: ["CorrectoTesting"]),
        // Ships in the app: a main-thread ObservableObject mirroring a Runtime for SwiftUI.
        .library(name: "CorrectoUI", targets: ["CorrectoUI"]),
    ],
    targets: [
        .target(name: "Correcto"),
        .target(name: "CorrectoCheck", dependencies: ["Correcto"]),
        .target(name: "CorrectoTesting", dependencies: ["Correcto", "CorrectoCheck"]),
        .target(name: "CorrectoUI", dependencies: ["Correcto"]),
        .testTarget(name: "CorrectoTests", dependencies: ["Correcto", "CorrectoTesting"]),
        .testTarget(name: "CorrectoCheckTests", dependencies: ["CorrectoCheck", "CorrectoTesting"]),
        .testTarget(name: "CorrectoUITests", dependencies: ["CorrectoUI"]),
    ]
)
