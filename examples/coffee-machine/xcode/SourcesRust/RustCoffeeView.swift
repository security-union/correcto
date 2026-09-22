import SwiftUI

struct RustCoffeeView: View {
    @ObservedObject var store: RustCoffeeStore
    @State private var report = ""

    var body: some View {
        let s = store.state
        let idle = s.brewing == nil
        let buggy = store.model == CoffeeModel.buggy
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text(idle ? "Idle" : "Brewing").font(.largeTitle)
                Spacer()
                Text(buggy ? "has a bug" : "fixed")
                    .font(.caption.monospaced())
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(buggy ? Color.red.opacity(0.15) : Color.green.opacity(0.15))
                    .clipShape(Capsule())
            }
            Text(store.description).font(.body.monospaced())
            HStack(spacing: 12) {
                Button("Brew") { store.send(CoffeeEventJSON.pressBrew) }
                    .disabled(!idle || s.lidOpen || s.water == 0)
                Button(s.lidOpen ? "Close lid" : "Open lid") {
                    store.send(s.lidOpen ? CoffeeEventJSON.lidClosed : CoffeeEventJSON.lidOpened)
                }
                Button("Refill") { store.send(CoffeeEventJSON.refilled) }
                    .disabled(!idle || !s.lidOpen)
                Button(buggy ? "Switch to fixed" : "Switch to buggy") {
                    store.switchModel(to: buggy ? CoffeeModel.fixed : CoffeeModel.buggy)
                }
            }
            ScrollView {
                Text(store.log.joined(separator: "\n"))
                    .font(.caption.monospaced())
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 120)
            HStack(spacing: 12) {
                Button("Check the buggy model") { report = store.check(model: CoffeeModel.buggy) }
                Button("Check the fixed model") { report = store.check(model: CoffeeModel.fixed) }
            }
            if !report.isEmpty {
                ScrollView {
                    Text(report)
                        .font(.caption.monospaced())
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(minHeight: 120)
            }
            Text("correcto's generic surface · models: \(store.availableModels.joined(separator: ", "))")
                .font(.caption2)
                .foregroundColor(.secondary)
        }
        .padding()
    }
}
