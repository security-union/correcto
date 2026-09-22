import Correcto
import CorrectoCheck
import XCTest

enum Sink: Model {
    struct State: Hashable, Codable, Sendable { var received: [String] = [] }
    enum Event: Hashable, Codable, Sendable { case got(String) }
    typealias Effect = Never
    static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        var next = state
        if case let .got(s) = event { next.received.append(s) }
        return Step(next)
    }
}

struct Env: Hashable, Codable, Sendable {
    var channel = Channel<String>()
    var timers = Timers<String>()
    var oracle = Oracle<String>()
}

final class ComponentTests: XCTestCase {
    let a: MachineID = "a"
    let b: MachineID = "b"

    func testReliableMessagesDeliverInOrderPerPair() {
        var env = Env()
        env.channel.send("1", from: a, to: b)
        env.channel.send("2", from: a, to: b)
        env.channel.send("x", from: b, to: a)
        let choices: [Choice<Sink, Env>] = env.channel.choices(in: env, at: \.channel) { .got($0.message) }
        XCTAssertEqual(choices.map(\.event), [.got("1"), .got("x")])
        XCTAssertEqual(choices.first?.env.channel.inFlight.map(\.message), ["2", "x"])
    }

    func testUnreliableMessagesMayReorderOrDrop() {
        var env = Env()
        env.channel.send("1", from: a, to: b, mode: .unreliable)
        env.channel.send("2", from: a, to: b, mode: .unreliable)
        let choices: [Choice<Sink, Env>] = env.channel.choices(in: env, at: \.channel) { .got($0.message) }
        XCTAssertEqual(choices.count, 4)
        XCTAssertEqual(choices.filter { $0.event == nil }.count, 2)
        XCTAssertEqual(choices.last?.env.channel.dropped, 1)
    }

    func testLossyChannelMayDropReliableMessages() {
        var env = Env()
        env = Env(channel: Channel(lossy: true))
        env.channel.send("1", from: a, to: b)
        let choices: [Choice<Sink, Env>] = env.channel.choices(in: env, at: \.channel) { .got($0.message) }
        XCTAssertEqual(choices.map(\.label), ["deliver 1 a→b", "drop 1 a→b"])
    }

    func testTimersFireOnceAndCancelByID() {
        var env = Env()
        env.timers.arm("t", generation: 1, owner: a)
        env.timers.arm("t", generation: 2, owner: a)
        env.timers.arm("u", generation: 1, owner: b)
        let fires: [Choice<Sink, Env>] = env.timers.choices(in: env, at: \.timers) {
            .got("\($0.id)#\($0.generation)")
        }
        XCTAssertEqual(fires.map(\.event), [.got("t#1"), .got("t#2"), .got("u#1")])
        XCTAssertEqual(fires[0].env.timers.armed.count, 2)
        env.timers.cancel("t", owner: a)
        XCTAssertEqual(env.timers.armed.map(\.id), ["u"])
    }

    func testOracleAnswersWithEveryDeclaredOutcome() {
        var env = Env()
        env.oracle.request("capture", from: a)
        let answers: [Choice<Sink, Env>] = env.oracle.choices(
            in: env, at: \.oracle,
            outcomes: { _ in ["ok", "fail", "wedged"] },
            event: { _, outcome in .got(outcome) })
        XCTAssertEqual(answers.map(\.event), [.got("ok"), .got("fail"), .got("wedged")])
        XCTAssertTrue(answers.allSatisfy { $0.env.oracle.isEmpty })
    }
}
