import Correcto
import CorrectoCheck
import CorrectoTesting
import Handshake
import XCTest

final class HandshakeTests: XCTestCase {
    func testCarefulHandshakeHoldsEveryInvariant() {
        let explorer = Explorer<Handshake, HandshakeEnv>(
            environment: handshakeEnvironment(),
            invariants: handshakeInvariants(),
            transitionInvariants: handshakeTransitionInvariants())
        let report = explorer.explore(from: initialWorld(taps: 2))
        XCTAssertPasses(report)
        XCTAssertTrue(report.exhaustive, "\(report)")
        XCTAssertGreaterThan(report.worldsExplored, 20)
    }

    func testBuggyHandshakeLeavesAStaleTimerArmed() {
        let explorer = Explorer<BuggyHandshake, HandshakeEnv>(
            environment: handshakeEnvironment(),
            invariants: handshakeInvariants(),
            transitionInvariants: handshakeTransitionInvariants())
        let report = explorer.explore(from: initialWorld(taps: 1))
        print(report)
        XCTAssertViolates(report, "a remote that is not waiting has no armed timer")
        let trace = report.violation!.trace
        // tap, deliver takePic, capture succeeds, deliver ack: four moves to the bug.
        XCTAssertEqual(trace.steps.count, 4, "\(trace)")
        XCTAssertEqual(trace.final[remote], .remoteIdle(shots: 1, generation: 1))
    }

    func testBuggyHandshakeFiresAStaleTimeoutIntoIdle() {
        // Drop the timer invariants and let the explorer reach the consequence.
        let explorer = Explorer<BuggyHandshake, HandshakeEnv>(
            environment: handshakeEnvironment(),
            transitionInvariants: handshakeTransitionInvariants())
        let report = explorer.explore(from: initialWorld(taps: 1))
        XCTAssertViolates(report, "a stale timeout is a no-op")
        XCTAssertEqual(report.violation?.trace.final[remote], .remoteFailed(shots: 1, generation: 1))
    }

    func testTraceRoundTripsThroughJSON() throws {
        let explorer = Explorer<BuggyHandshake, HandshakeEnv>(
            environment: handshakeEnvironment(), invariants: handshakeInvariants())
        let trace = try XCTUnwrap(explorer.explore(from: initialWorld(taps: 1)).violation?.trace)
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("handshake-\(UUID().uuidString).json")
        try trace.write(to: url)
        let restored = try WorldTrace<BuggyHandshake, HandshakeEnv>.read(from: url)
        XCTAssertEqual(restored, trace)
    }

    func testRuntimeConformsToTheModelAlongATrace() async throws {
        let explorer = Explorer<Handshake, HandshakeEnv>(environment: handshakeEnvironment())
        let report = explorer.explore(from: initialWorld(taps: 1))
        // No invariants, so no violation: build a trace by hand from a known path instead.
        XCTAssertTrue(report.passed)

        let sloppy = Explorer<BuggyHandshake, HandshakeEnv>(
            environment: handshakeEnvironment(), invariants: handshakeInvariants())
        let trace = try XCTUnwrap(sloppy.explore(from: initialWorld(taps: 1)).violation?.trace)

        let runtime = Runtime(
            BuggyHandshake.self, initial: .remoteIdle(shots: 0, generation: 0), handler: NoEffects())
        let mismatch = await trace.replay(machine: remote) { event in
            await runtime.apply(event).after
        }
        XCTAssertNil(mismatch, "\(String(describing: mismatch))")
    }
}
