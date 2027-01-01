import { CUTS_FROM, type BridgeAnswer } from './bridge';
import { buildDifferences, partWith, threadsCut } from './compare';
import type { SampleDesign } from './samples';

/** What is wrong with a part of the self-test: its text in `panel.test.faults`, and what stands in it. */
export interface SelfTestFault {
  say: 'said' | 'notMade' | 'notCut' | 'notFollowed' | 'notTried';
  what?: string;
  size?: string;
  to?: number;
}
type Result = BridgeAnswer<'selfTest'>['results'][number];

/**
 * What is wrong with a test part as SolidWorks made it (docs/solidworks.md#working-over-anydesk). A
 * designer's part is right when a thread is only marked in it. Here that is a fault, but for an add-in
 * that is too old to cut any: or a SolidWorks that cuts none would pass.
 */
export function selfTestFaults(
  { facts, changes = [] }: Pick<SampleDesign, 'facts' | 'changes'>,
  result: Result | undefined,
  bridge: number,
): SelfTestFault[] {
  if (!result?.facts) return [result?.error ? { say: 'said', what: result.error } : { say: 'notMade' }]; // prettier-ignore
  const { threads } = result;
  const differences = buildDifferences(partWith(facts, threads), result.facts);
  const said = differences.map((what): SelfTestFault => ({ say: 'said', what }));
  if (bridge < CUTS_FROM) return said;
  const uncut = threadsCut(facts).filter((t) => !threads.includes(t.name));
  if (uncut.length > 0) return [...said, ...uncut.map((t): SelfTestFault => ({ say: 'notCut', what: t.name }))]; // prettier-ignore
  // They are answered in the order they were asked: one size can be changed to more than one value. What is told of
  // another size is no answer for this one.
  const followed = changes.flatMap(({ size, to }, i): SelfTestFault[] => {
    const did = result.changes[i];
    if (did?.size !== size) return [{ say: 'notTried', size, to }];
    return did.wrong ? [{ say: 'notFollowed', size, to, what: did.wrong }] : [];
  });
  return [...said, ...followed];
}

/** What of the self-test its answer is about: all of it, or, where Esc stopped it, what it got to by then. */
export const triedIn = <Tried extends { key: string }>(
  all: readonly Tried[],
  { results, stopped }: Pick<BridgeAnswer<'selfTest'>, 'results' | 'stopped'>,
): Tried[] => all.filter(({ key }) => !stopped || results.some((r) => r.key === key));
