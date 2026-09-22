import CoffeeMachineUI
import SwiftUI

/// The whole app. The screen, the store, the model and the simulated hardware
/// all come from the package; this file only opens a window.
@main
struct CoffeeMachineApp: App {
    var body: some Scene {
        WindowGroup {
            CoffeeMachineDemo()
                .frame(minWidth: 360, minHeight: 200)
        }
    }
}
