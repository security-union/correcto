// swift-tools-version:5.9
import PackageDescription

// Two machines over a lossy channel, in Swift, on the Correcto framework.
let package = Package(
    name: "Handshake",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "Handshake", targets: ["Handshake"]),
    ],
    dependencies: [
        .package(path: "../../.."),
    ],
    targets: [
        .target(name: "Handshake", dependencies: [
            .product(name: "Correcto", package: "correcto"),
            .product(name: "CorrectoCheck", package: "correcto"),
        ]),
        .testTarget(name: "HandshakeTests", dependencies: [
            "Handshake",
            .product(name: "CorrectoTesting", package: "correcto"),
        ]),
    ]
)
