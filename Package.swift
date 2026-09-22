// swift-tools-version:5.9
import PackageDescription

// The framework. The manifest sits at the repository root because SwiftPM resolves
// a git URL dependency only from there; the code lives in swift/. Examples live in
// examples/<name>/swift as their own packages and depend on this one.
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
        .target(name: "Correcto", path: "swift/Sources/Correcto"),
        .target(name: "CorrectoCheck", dependencies: ["Correcto"], path: "swift/Sources/CorrectoCheck"),
        .target(name: "CorrectoTesting", dependencies: ["Correcto", "CorrectoCheck"], path: "swift/Sources/CorrectoTesting"),
        .target(name: "CorrectoUI", dependencies: ["Correcto"], path: "swift/Sources/CorrectoUI"),
        .testTarget(name: "CorrectoTests", dependencies: ["Correcto", "CorrectoTesting"], path: "swift/Tests/CorrectoTests"),
        .testTarget(name: "CorrectoCheckTests", dependencies: ["CorrectoCheck", "CorrectoTesting"], path: "swift/Tests/CorrectoCheckTests"),
        .testTarget(name: "CorrectoUITests", dependencies: ["CorrectoUI"], path: "swift/Tests/CorrectoUITests"),
    ]
)
