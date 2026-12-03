# ADR-013: Exported Zod Schemas Are Public API

## Status
Accepted (0.9.0)

## Context
`@sysmara/core` exports its spec schemas as zod objects (`entitySpecSchema`, `capabilitySpecSchema`, `capabilityOperationSchema`, `capabilityRouteSchema`, `capabilityTransitionSchema`, `policySpecSchema`, `invariantSpecSchema`, `moduleSpecSchema`, `flowSpecSchema`, `safeEditZoneSpecSchema`, `glossaryTermSchema`, the change-plan schemas, and others). Consumers call methods on them (`safeParse`, `extend`, `shape`), so the zod major is part of the type and runtime surface. Upgrading from zod 3 to zod 4 (forced by GHSA-mrhx-c7xc-m3w5) changed both the API of these objects and zod's default error messages, which SysMARA surfaces verbatim in `sysmara validate`, `sysmara build` and config errors.

## Decision
- The exported zod schemas are public API. A zod major upgrade is a breaking change for SysMARA: a minor bump while pre-1.0, a major bump from 1.0. It needs a CHANGELOG `Changed` entry and a migration note.
- User-facing messages do not depend on zod's defaults. Every internal `safeParse` passes `specErrorMap` (`src/spec/zod-messages.ts`, exported), which reproduces SysMARA's established wording. Messages set explicitly on a schema take precedence. Tests pin the messages.
- The long-term path is to export JSON Schema generated from the zod definitions as the language-neutral contract, so non-TypeScript tools and agents can validate specs without depending on a zod major. Until then, zod objects remain the only schema export.

## Consequences
- Security-driven zod upgrades cannot be shipped as patches.
- CLI output and diagnostics stay stable across zod majors.
- Consumers who extend the schemas are told explicitly when to expect breakage.

## Alternatives considered
- **Stop exporting zod schemas and export only TypeScript types.** Removes runtime validation for consumers. Rejected.
- **Wrap the schemas in a SysMARA-owned validator interface.** Decouples from zod, but it is an abstraction with one implementation. Deferred in favour of JSON Schema export.
- **Accept zod's default messages.** Output would change under users on every zod major. Rejected.
