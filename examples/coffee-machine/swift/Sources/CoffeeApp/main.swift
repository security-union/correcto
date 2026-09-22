import CoffeeMachine
import Correcto
import Foundation

// A coffee machine you can drive from the keyboard.
//
// The model is the same `CoffeeMachine.step` the checker verified. The
// handler is `SimulatedCoffeeHardware`. This file is only input and output:
// keys become events, transitions become print statements.

let initial = CoffeeState(water: 2)
let machine = Runtime(
    CoffeeMachine.self,
    initial: initial,
    handler: SimulatedCoffeeHardware(brewSeconds: 3),
    onTransition: { transition in
        let arrow = transition.isNoOp ? "ignored" : "→  \(transition.after)"
        print("  \(transition.event)  \(arrow)")
    })
await machine.start()

print("""
coffee machine
  b  press brew      l  open / close the lid
  r  refill (lid must be open)      q  quit

  \(initial)
""")

while let line = readLine() {
    switch line.trimmingCharacters(in: .whitespaces).lowercased() {
    case "b":
        machine.tell(.pressBrew)
    case "l":
        let lid = await machine.state.lid
        machine.tell(lid == .closed ? .lidOpened : .lidClosed)
    case "r":
        machine.tell(.refilled)
    case "q":
        await machine.stop()
        exit(0)
    default:
        print("  b, l, r or q")
    }
}
