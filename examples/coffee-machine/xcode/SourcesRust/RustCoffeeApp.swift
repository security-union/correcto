import SwiftUI

/// The same coffee machine, on the Rust core through the UniFFI binding.
@main
struct RustCoffeeApp: App {
    @StateObject private var store = RustCoffeeStore()

    var body: some Scene {
        WindowGroup {
            RustCoffeeView(store: store)
                .frame(minWidth: 480, minHeight: 420)
        }
    }
}
