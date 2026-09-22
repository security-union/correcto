//! Correcto core.
//!
//! One pure function, `Model::step`, is the whole program. A `Runtime` executes it
//! for real and hands effects to a handler. A `Checker` explores every reachable
//! configuration of several machines against an adversarial environment and
//! returns the shortest path to any broken rule. Same shapes as the Swift
//! package; this crate is the canonical one and the bindings wrap it.

pub mod check;
pub mod dynamic;
pub mod model;
pub mod runtime;

pub use check::{
    Channel, Choice, Environment, Explorer, MachineId, Mode, Options, Oracle, Report, Timers,
    TransitionInvariant, Violation, When, World, WorldInvariant, WorldStep, WorldTrace,
};
pub use dynamic::{
    CheckResult, CheckStep, DynModel, DynRuntime, EffectSink, Registered, Registry, TransitionData, TransitionSink,
};
pub use model::{Data, Invariant, Model, Step, Transition};
pub use runtime::{EffectHandler, NoEffects, Runtime};
