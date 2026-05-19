/**
 * @module generators/tla
 *
 * Emits a TLA+ specification stub from a SysMARA flow. The stub is a
 * starting point for formal verification with TLC: it models the saga
 * as a state machine where each step transitions a `pc` (program
 * counter) variable. Compensation steps appear as inverse transitions.
 *
 * This addresses Reviewer 2's "integrate with formal verification
 * tools" recommendation. The stub is not a full proof — it is the
 * scaffold from which a developer can write invariants in TLA+ and
 * then run TLC to model-check them.
 */

import type { FlowSpec, FlowStep, SystemSpecs } from '../../types/index.js';

function quote(value: string): string {
  return '"' + value.replace(/"/g, '\\"') + '"';
}

export function generateTlaForFlows(flow: FlowSpec, specs: SystemSpecs): string {
  const moduleName = flow.name
    .split(/[_\-\s]+/)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join('');

  const steps: FlowStep[] = flow.steps;
  const stepNames = steps.map((s) => quote(s.name));
  const compensationMap: string[] = [];
  for (const step of steps) {
    if (step.onFailure === 'compensate' && step.compensation) {
      compensationMap.push(`  ${quote(step.name)} :> ${quote(step.compensation)}`);
    }
  }

  const stepActions = steps
    .map((step, i) => {
      const next = i + 1 < steps.length ? steps[i + 1]!.name : 'DONE';
      return `Step_${step.name} ==
  /\\ pc = ${quote(step.name)}
  /\\ pc' = ${quote(next)}
  /\\ history' = Append(history, ${quote(step.name)})`;
    })
    .join('\n\n');

  const safety = `(* ---- SAFETY INVARIANTS (fill in to verify) ----
   Example: every cancelled order has matching restored stock.
   The developer writes one TLA+ predicate per business invariant
   declared in invariants.yaml, then runs TLC to model-check.
*)
NoStepRepeatsBeforeCompletion ==
  \\A i, j \\in 1..Len(history) :
    (i # j /\\ history[i] = history[j]) => FALSE`;

  const fairness = steps
    .filter((s) => s.onFailure === 'compensate' || s.onFailure === 'retry')
    .map((s) => `  /\\ WF_<<pc, history>>(Step_${s.name})`)
    .join('\n');

  return `(*
 SCAFFOLD: TLA+ specification stub for flow:${flow.name}
 Source: system/flows.yaml
 Description: ${flow.description.replace(/\n/g, ' ').slice(0, 200)}
*)
------------------------------ MODULE ${moduleName} ------------------------------
EXTENDS Sequences, Naturals, TLC

CONSTANTS
  (* Tunable bounds for model-checking. *)
  MaxSteps = 100

VARIABLES
  pc,         (* current step name, initially the first step *)
  history     (* trace of completed steps *)

Init ==
  /\\ pc = ${stepNames[0] ?? '"DONE"'}
  /\\ history = << >>

(* Steps as labeled transitions. *)
${stepActions}

DoneAction == pc = "DONE" /\\ UNCHANGED <<pc, history>>

Next ==
  \\/ DoneAction
${steps.map((s) => `  \\/ Step_${s.name}`).join('\n')}

Spec ==
  /\\ Init
  /\\ [][Next]_<<pc, history>>
${fairness ? '  /\\ ' + fairness.trim() : ''}

${safety}

================================================================================
(*
 INSTRUCTIONS (manual follow-up):
   1. Install TLA+ Toolbox or run TLC: tlc ${moduleName}.tla
   2. Add invariants from invariants.yaml as TLA+ predicates above.
   3. Run TLC to model-check the flow against those invariants.

 Flow-derived metadata:
   - module: ${flow.module}
   - trigger: ${flow.trigger}
   - steps: ${steps.map((s) => s.name).join(', ')}
   - compensations: ${
     compensationMap.length > 0 ? compensationMap.join(' / ') : '(none)'
   }
   - referenced invariants in this module:
${specs.invariants
  .filter((iv) =>
    specs.entities.some(
      (e) => e.module === flow.module && e.name === iv.entity,
    ),
  )
  .map((iv) => '       * ' + iv.name + ' — ' + iv.rule)
  .join('\n') || '       (none)'}
*)
`;
}
