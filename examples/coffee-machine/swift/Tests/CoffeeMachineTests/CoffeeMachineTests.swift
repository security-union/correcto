import CoffeeMachine
import Correcto
import CorrectoCheck
import CorrectoTesting
import XCTest

final class CoffeeMachineTests: XCTestCase {
    func testFixedMachineHoldsEveryProperty() {
        let checker = Explorer<CoffeeMachine, CoffeeEnv>(
            environment: coffeeEnvironment(),
            invariants: coffeeInvariants(),
            transitionInvariants: coffeeTransitionInvariants())
        let report = checker.explore(from: coffeeWorld())
        print(report)
        XCTAssertPasses(report)
        XCTAssertTrue(report.exhaustive, "\(report)")
    }

    func testBuggyMachineRunsThePumpWithTheLidOpen() {
        let checker = Explorer<BuggyCoffeeMachine, CoffeeEnv>(
            environment: coffeeEnvironment(),
            invariants: coffeeInvariants(),
            transitionInvariants: coffeeTransitionInvariants())
        let report = checker.explore(from: coffeeWorld())
        print(report)
        XCTAssertViolates(report, "the pump never runs with the lid open")
        XCTAssertEqual(report.violation?.trace.steps.count, 2)
    }
}
