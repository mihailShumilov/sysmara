---
name: add-spec-concept
description: Checklist for changing SysMARA's spec model — a new field on an existing spec, a new spec type/YAML file, or a new graph node/edge type. Touches types, zod schemas, parser, cross-validator, graph builder, system map, diagnostics, impact, compiler/scaffold, examples, tests and docs in lock-step. Use for any change to what users write in system/*.yaml.
---

# Change the SysMARA spec model

Spec changes ripple through every layer. Skipping one creates silent drift between what is validated, what goes into the graph and what gets generated. Bring in the **architect** agent for new spec types or new node and edge types.

## Lock-step checklist
1. **Type**: `core/src/types/index.ts` (the interface; also `SystemSpecs` for a new spec type).
2. **Schema**: `core/src/spec/schemas.ts` (the zod schema; also `systemSpecsSchema` and the `*FileSchema` wrapper for a new type).
   - Optional fields keep **backward compatibility**. A new required field is a breaking change.
3. **Parser**: `core/src/spec/parser.ts`. A new spec type needs its file name, the YAML root key, and support for both the single-file (`X.yaml`) and directory (`X/*.yaml`) forms.
4. **Cross-validation**: `core/src/spec/validator.ts` (`crossValidate`), for any new references between specs.
5. **Graph**: `core/src/graph/builder.ts`.
   - Node IDs use the form `<type>:<name>`.
   - New node or edge types must also go into the `graphNodeTypeSchema` / `graphEdgeTypeSchema` enums in `schemas.ts` and the TS unions.
   - Keep node and edge order deterministic.
6. **System map**: `core/src/graph/system-map.ts`, if the concept matters for navigation.
7. **Diagnostics**: new failure modes get AX codes (see the `add-diagnostic` skill).
8. **Impact**: `core/src/impact/analyzer.ts` and `formatter.ts`, so the new edges propagate impact correctly.
9. **Compile, scaffold and generators**: does generated code need the new information (routes, metadata JSON, implementations, server entry)?
   - Anything about what a capability *does* (operation kind, HTTP route, state transition) is resolved in exactly one place: `core/src/model/capability-semantics.ts` (`resolveCapability`, `VERB_RULES`). Explicit spec fields (`operation`, `route`, `transition`) win over name inference there. `sysmara start`, `server-entry`, implement-mode scaffolding and `SysmaraORM.capability()` must import it — never re-infer verbs locally.
   - Routes are not graph nodes yet; route collisions are caught by AX701 in `diagnostics/engine.ts`.
10. **CLI**: `sysmara add <type>` (`cli/commands/add.ts`) templates, and `explain` (`cli/commands/explain.ts`).
11. **Examples**: update at least one of `core/examples/{saas-billing,admin-approvals,content-publishing}/system/*.yaml` to use the concept. `tests/integration/examples-validation.test.ts` must pass.
12. **Tests**: add tests for the schema (`tests/spec/schemas.test.ts`), the parser, the validator and the graph builder, plus an impact test if new edges were added.
13. **Docs**:
    - the concept page (`docs-page` skill)
    - `website/public/llms-full.txt` (the spec format section)
    - `core/BOOTSTRAP.md` and `core/docs/ai-agent-guide.md`, if agents need to write the new YAML
    - README and CHANGELOG

## Verify
`npm run typecheck && npm test && npm run build`. Then run `node dist/cli/index.js build` inside an example directory, inspect `.framework/system-graph.json` for the new nodes and edges, and clean up the generated files afterwards.
