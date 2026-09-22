import CorrectoCheck
import Correcto
import XCTest

/// Fails the test with the counterexample trace when the report has a violation.
public func XCTAssertPasses<M: Model, Env>(
    _ report: Report<M, Env>, file: StaticString = #filePath, line: UInt = #line
) {
    if let violation = report.violation {
        XCTFail(
            "Invariant '\(violation.invariant)' violated after \(violation.trace.steps.count) steps\n"
                + violation.trace.description,
            file: file, line: line)
    }
}

/// Fails unless the report has a violation, optionally of a specific invariant.
public func XCTAssertViolates<M: Model, Env>(
    _ report: Report<M, Env>, _ invariant: String? = nil,
    file: StaticString = #filePath, line: UInt = #line
) {
    guard let violation = report.violation else {
        XCTFail("expected a violation, all invariants held", file: file, line: line)
        return
    }
    if let invariant, invariant != violation.invariant {
        XCTFail(
            "expected '\(invariant)' to be violated, got '\(violation.invariant)'",
            file: file, line: line)
    }
}
