// swift-tools-version:5.9
import PackageDescription

// The coffee machine, in Swift, on the Correcto framework two directories up.
let package = Package(
    name: "CoffeeMachine",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "CoffeeMachine", targets: ["CoffeeMachine"]),
        .library(name: "CoffeeMachineUI", targets: ["CoffeeMachineUI"]),
        .executable(name: "coffee", targets: ["CoffeeApp"]),
    ],
    dependencies: [
        .package(path: "../../.."),
    ],
    targets: [
        .target(name: "CoffeeMachine", dependencies: [
            .product(name: "Correcto", package: "correcto"),
            .product(name: "CorrectoCheck", package: "correcto"),
        ]),
        .executableTarget(name: "CoffeeApp", dependencies: [
            "CoffeeMachine",
            .product(name: "Correcto", package: "correcto"),
        ]),
        .target(name: "CoffeeMachineUI", dependencies: [
            "CoffeeMachine",
            .product(name: "CorrectoUI", package: "correcto"),
        ]),
        .testTarget(name: "CoffeeMachineTests", dependencies: [
            "CoffeeMachine",
            .product(name: "CorrectoTesting", package: "correcto"),
            .product(name: "CorrectoUI", package: "correcto"),
        ]),
    ]
)
