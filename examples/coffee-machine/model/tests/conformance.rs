//! Writes this model's checker results as JSON fixtures under `conformance/`
//! when `CORRECTO_WRITE_CONFORMANCE=1`, and otherwise checks that the Rust core
//! still reproduces them. Every other core's tests read the same files and
//! compare counts, the broken rule, the step labels and `after_text`.

use coffee_machine::{check_model, BuggyCoffeeMachine, CoffeeMachine};
use correcto_core::CheckResult;
use std::path::PathBuf;

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../conformance").join(format!("{name}.json"))
}

fn assert_or_write(name: &str, result: CheckResult) {
    let path = fixture(name);
    if std::env::var("CORRECTO_WRITE_CONFORMANCE").is_ok() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, serde_json::to_string_pretty(&result).unwrap() + "\n").unwrap();
        return;
    }
    let expected: CheckResult = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(result.worlds_explored, expected.worlds_explored, "{name}: worlds explored");
    assert_eq!(result.max_depth, expected.max_depth, "{name}: max depth");
    assert_eq!(result.exhaustive, expected.exhaustive, "{name}: exhaustive");
    assert_eq!(result.invariant, expected.invariant, "{name}: invariant");
    let labels = |r: &CheckResult| r.steps.iter().map(|s| (s.label.clone(), s.after_text.clone())).collect::<Vec<_>>();
    assert_eq!(labels(&result), labels(&expected), "{name}: counterexample steps");
}

#[test]
fn coffee_fixed_matches_conformance() {
    let report = check_model::<CoffeeMachine>();
    assert_or_write("coffee-machine-fixed", CheckResult::from_report_described("coffee-machine", &report, |s| s.to_string()));
}

#[test]
fn coffee_buggy_matches_conformance() {
    let report = check_model::<BuggyCoffeeMachine>();
    assert_or_write(
        "coffee-machine-buggy",
        CheckResult::from_report_described("coffee-machine-buggy", &report, |s| s.to_string()),
    );
}
