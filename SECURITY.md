# Security

## Reporting a vulnerability

Email **dario@securityunion.dev** with the details. Please do not open a public issue
for a vulnerability. You should get an acknowledgement within a few days, and a fix or
an explanation of why it is not one before any public disclosure.

## What counts

Correcto is a library and a checker, not a service, so the interesting surface is
narrow. Things worth reporting:

- Memory unsafety or a panic reachable from ordinary input in the Rust core, including
  the WebAssembly engine and the UniFFI surface.
- A way to make the checker report `all invariants hold` for a model and environment
  where a reachable state breaks a rule. A false pass is the most serious bug this
  project can have, security or not.
- Deserialisation of a trace or conformance file leading to code execution.

## What does not count

- The checker exploring fewer states than you expected because a budget bounds it.
  That is the documented design; read the line saying whether the run finished or
  stopped at a limit.
- A model whose rules do not say what its author meant. The checker proves the rules
  you wrote.
- Long-running searches on a large state space. Bound them with budgets.

## Supported versions

Pre-1.0. Fixes land on `main` and in the next release; there are no backports yet.
