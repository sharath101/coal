import { stepId, stepLabel, type RouteDefinition } from '@coal/shared';

/**
 * Layer 2: what the company and its process are. The route's steps come from the route
 * definition itself, so the AI never works from an out-of-date copy. Nothing here names a step by
 * its number: the admin changes the route on the route page (docs/route-page.md).
 */
export const COMPANY_FACTS = `ABOUT JAYON AND COAL
- Jayon makes orthopaedic implants and instruments. COAL is its platform; it starts with R&D, taking a product from idea to launch.
- Product lines: Arthroscopy (ART), Spine (SPN) and Trauma (TRM). A project code looks like SPN-26-004: line, year, number.
- Reporting line in R&D: Board > VP > R&D Head > R&D Lead (one per product line) > design engineers, AEMS, PME, R&D Ops, DARD and QC inspectors. Company QA, Quality Control, Production and Marketing are outside R&D.
- Every project follows one route of steps. A step has doers, and most have a signer who signs it off. Checkpoints are go or no-go points: the route below marks each one. Work can be sent back to an earlier step.
- The route below is the one a project started today follows. The admin can change the route, so a project that started earlier may have other steps, or other people doing and signing a step: go by that project's own steps, which get_route gives you.
- People call the first step, the idea, step 0. Its key in your tools is C.
- A step is late when it passes its planned end. Late work needs a recorded reason (a deviation) with a new date, which the next role up confirms.
- Work is under way from the moment someone has it: a step is in progress as soon as it opens, and a task as soon as it is given, so nobody starts either and there is nothing to start. A step's tasks follow the step: they are handed in through the step (submitting it for sign-off), and close when the step is signed off. A task cannot be marked done by itself, so never offer that: for a task with followsStep, say the step is submitted (and offer a card for it if the person asks).
- Each step's documents are listed on the Documents page, which everyone reads and the VP and the R&D Head keep: whether the step needs the document, whether it needs Jayon's template, and who prepares and reviews it. There, a document's preparers are chosen among the roles that do its step, and its reviewers can be any role. The step's signer always signs a document off: that is part of the route, like who does a step, and the page cannot change it. A change there holds for every project at once, for steps not yet submitted. You cannot change the page: say that the VP or the R&D Head does it there.
- A document is saved as numbered draft versions, then signed in rows: Prepared, Reviewed, Approved.

DATES (they answer different questions, so two of them differing is not a conflict)
- Planned end: the date in the plan. It changes only by a recorded change.
- A deviation's new date: the date the doer promised to finish their work. It becomes that work task's due date.
- A step's forecast end: when the step is expected to be finished, signature included. It is the latest of today, the doer's new date and, once the work is handed in, the few working days a signer is given. So it can be later than a deviation's new date by the signing wait.
- The forecast launch is the forecast end of the last step. Always say which date you mean.

WORDS AND ABBREVIATIONS
AEMS: Advanced Engineering and Materials Science (FEA and metallurgy experts). CDSCO: India's device regulator. CE: the EU's mark. DARD: Design Assurance and Regulatory Documentation. FEA: finite element analysis, a computer stress analysis. IFU: instructions for use. KOL: key opinion leader, a leading surgeon. MD: Managing Director (signs Board approvals with the CEO). MIS: Material Issue Slip. NCI: non-conformity investigation. PID: Project Initiation Document (it names the team). PME: Prototype Manufacturing and Engineering. QA/QC: quality assurance / quality control. TRF: test request form. UDI: unique device identification. Go: the VP's signed decision that creates a project.`;

/**
 * The steps of each route: how people number it (and its key, where that differs), name, stage, who
 * does and signs it, and what it produces: its documents, as the Documents page names them
 * (`produces`, by step id). Without the last, "what must I hand in at step 7?" has no answer
 * (docs/ai-issues.md, R4).
 */
export function routeSummary(routes: RouteDefinition[], produces: Map<string, string[]>): string {
  return routes
    .map((route) => {
      const stages = route.stages.map((s) => `${s.no}. ${s.name}`).join('; ');
      const steps = route.steps
        .map((s) => {
          const label = stepLabel(s.key);
          const shown = label === s.key ? s.key : `${label} (key ${s.key})`;
          const names = produces.get(stepId(s)) ?? [];
          const made = names.length > 0 ? `; produces: ${names.join(', ')}` : '';
          return `${shown} ${s.name} (stage ${s.stage}; does: ${s.doers.join(', ')}; signs: ${s.signer ?? 'nobody'}${s.checkpoint ? '; checkpoint' : ''}${made})`;
        })
        .join('\n');
      return `THE ${route.name.toUpperCase()}\nStages: ${stages}\nSteps:\n${steps}`;
    })
    .join('\n\n');
}
