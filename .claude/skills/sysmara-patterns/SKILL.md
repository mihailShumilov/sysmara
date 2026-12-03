---
name: sysmara-patterns
description: Reference of the design patterns, OOP/functional style rules, and anti-patterns that are RIGHT for the SysMARA codebase — where Strategy/Registry/Builder/Saga/Pipeline/Error-hierarchy apply, when to use a class vs a function, SOLID as applied here, and smells to reject in review. Use when designing, refactoring, reviewing, or asked about "right patterns", "OOP", "clean code", "best practices" for this project.
---

# Patterns for SysMARA

The house style is **functional core, small object shell**. Most of the system consists of pure functions that transform data, `SystemSpecs → SystemGraph → GeneratedFile[] → Diagnostic[]`. Classes are used only where there is long-lived state or a pluggable implementation.

## Class or function?
| Use a **function** when | Use a **class** when |
|---|---|
| It transforms data (parsers, builders, validators, generators, diagnostics, impact) | It holds lifecycle or state: `SysmaraServer`, `FlowExecutor`, `SysmaraORM`, `MigrationEngine`, `OperationLog`, `Logger` |
| There is only one implementation | There are several interchangeable implementations behind an interface: `DatabaseDriver` (Postgres, MySQL, SQLite, InMemory) |
| It could be tested with plain input and output | It has a fluent API: `CapabilityQueryBuilder` |

A class with a single public method and no state is a smell, so make it a function. An interface with only one implementation and no test double is a smell too, so delete the interface.

## Patterns in use (follow them when extending)
| Pattern | Where | Rule when extending |
|---|---|---|
| **Pipeline** | `cli/commands/build.ts` (parse → validate → graph → compile → scaffold → server → diagnostics) | Steps are pure where possible. Each step's output is a file under `.framework/` or `app/`, and steps never mutate earlier artifacts. |
| **Strategy and Registry** | `database/registry.ts` with `adapters/*` (prisma, drizzle, typeorm, sysmara-orm). The benchmark model adapters work the same way. | A new ORM, language target or LLM provider means a new strategy plus registration. Don't add `if (adapter === 'x')` branches anywhere else. |
| **Template Method or shared helpers for generators** | The adapters all emit schema, repositories and migrations | Share the naming and type-mapping helpers in one module. Today they are copied, which is a smell; see `quality-audit`. |
| **Builder** | `sysmara-orm/query-builder.ts` | Keep it immutable or chainable. Every SQL value is parameterised; never interpolate values into SQL. |
| **Saga with compensation** | `flow/executor.ts` | Compensation runs in reverse order of completed steps. Every new `onFailure` mode needs a test for compensation order. |
| **Interpreter** | `flow/condition-evaluator.ts` (tokenizer plus the `ConditionParser` class) | Extend the grammar, not `eval`. Malformed input gives `CONDITION_EVAL_ERROR` and never throws out of the evaluator. |
| **Error hierarchy** | `runtime/errors.ts` (`SysmaraError` → NotFound, Validation, Forbidden, BadRequest) | Map errors to HTTP status in one place. Add `{ cause }`, and never throw strings. |
| **Visitor-like rule tables** | Diagnostics, which should move toward this | Prefer `const rules: Rule[] = [{ code: 'AX301', check }]` over growing hand-written `checkXxx` functions. |

## SOLID as applied here
- **SRP**: the CLI parses arguments and formats output. Library modules decide. `cli/commands/start.ts` currently holds runtime logic that the generated `server-entry` repeats. Move it into a shared library module that both use.
- **OCP**: add a strategy or a rule entry instead of editing switch statements in many files.
- **LSP**: every `DatabaseDriver` must honour the whole interface. If a driver can't support an operation, model that explicitly (capability flags) rather than throwing at runtime.
- **ISP**: keep interfaces small, so a driver doesn't need the migrations API.
- **DIP**: runtime pieces get their dependencies (logger, driver, config) through constructors or parameters. They don't import singletons.

## Rules specific to SysMARA
- **Determinism is a feature.** Iterate over sorted keys when emitting, keep timestamps out of generated content, and don't depend on `Object.keys` order coming from untrusted input.
- **Edit zones.** Generators never overwrite `editable` files. New artifacts must declare their zone in the manifest.
- **Specs are the single source of truth.** If code needs a fact, it gets it from the specs or the graph. Never derive it twice: re-inferring verbs from names in several modules is the current anti-pattern.
- **Contracts.** The `--json` shapes, graph IDs, AX codes and public exports are all contracts. See the **architect** agent before changing any of them.

## Anti-patterns to reject in review
- Copying a helper instead of importing it.
- `as unknown as T` to silence the compiler. Fix the type, or validate with zod at the boundary.
- `!` non-null assertions in `src/`.
- `catch {}` that swallows an error, or `catch (e) { throw new Error(String(e)) }` that loses the cause.
- `process.exit` outside `src/cli/`. Template strings for generated code are an exception.
- `.find` inside a loop over specs. Build a `Map` once.
- Speculative abstraction: base classes, factories or generics that nothing uses twice.
- Boolean parameters that switch behaviour, like `generate(x, true, false)`. Use an options object, or two functions.
