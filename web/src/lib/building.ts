import {
  ApiError,
  partInFront,
  partInSolidWorks,
  partToBuild,
  reportDesignBuild,
  reportDesignRefusal,
  stepsForSolidWorks,
  THREAD_WAYS,
  type BridgeAnswer,
  type BridgeProgress,
  type Design,
  type DesignProposal,
  type EndpointBody,
  type LastPart,
  type OpenPart,
} from '@coal/shared';
import { api, isSignedOut } from './api';
import { useRefreshDesign } from './designs';
import { useReadAhead } from './drawings';
import { useRemembered } from './remembered';
import { askSolidWorks, SolidWorksError, useSolidWorks } from './solidworks';

type BuildReport = EndpointBody<typeof reportDesignBuild>;

/** What came of a proposal in SolidWorks, beside what COAL keeps with it. */
interface Outcome {
  /** It is made, and this is what the designer should know of it. */
  notes?: string[];
  /** A change that was made, and taken back again. */
  undone?: true;
  /** It is made, and COAL couldn't be told: what is still to be sent. */
  untold?: BuildReport;
  /** Why it is not made; or, beside `untold`, why COAL didn't take it. */
  error?: unknown;
}

/** The proposal SolidWorks is at. */
interface AtWork {
  proposal: DesignProposal;
  /** How far it is. An older add-in doesn't say. */
  progress?: BridgeProgress;
  /** SolidWorks is done with it, and COAL holds the part to its own. */
  isChecking?: true;
}

/** What the page knows of a design in SolidWorks. */
interface InSolidWorks {
  at?: AtWork;
  last?: LastPart;
  /** By the number of the proposal. */
  outcomes: Record<number, Outcome>;
}

const useInSolidWorks = (design: Design) =>
  useRemembered<InSolidWorks>(`built ${design.id}`, { outcomes: {} });

/** Which part is in front in SolidWorks, by what COAL built it from, and what this page knows of the one it built. */
export function useWhichPart(design: Design) {
  const [{ last }] = useInSolidWorks(design);
  return (from: OpenPart['builtFrom']) => partInFront(design, from, last);
}

/**
 * COAL can be away for a moment, such as while it is updated. What must not get lost is sent again a few
 * times; what COAL refuses is refused.
 */
async function insist<T>(send: () => Promise<T>): Promise<T> {
  for (const wait of [2_000, 8_000, 20_000]) {
    try {
      return await send();
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return send();
}

/**
 * Builds a proposal in SolidWorks. How that goes is remembered by the design: SolidWorks can be at it for
 * minutes, in which the button that was pressed is gone, or there is a newer part.
 */
export function useBuilding(design: Design, proposal: DesignProposal) {
  const { bridge } = useSolidWorks();
  const refresh = useRefreshDesign(design);
  const readAhead = useReadAhead(design);
  const { number, kind } = proposal;
  const params = { id: design.id, n: number };
  const [{ at, last, outcomes }, remember] = useInSolidWorks(design);
  const outcome = outcomes[number] ?? {};

  /** This proposal is being worked on. What came of it before no longer counts. */
  const goesOn = (how: Omit<AtWork, 'proposal'>, so: Outcome = {}) =>
    remember((was) => ({
      ...was,
      at: { proposal, ...how },
      outcomes: { ...was.outcomes, [number]: so },
    }));
  /** `last`: where a whole part was made, that one. Else the one from before is still there. */
  const ends = (so: Outcome, last?: LastPart) =>
    remember(({ at: _, ...was }) => ({
      ...was,
      ...(last && { last }),
      outcomes: { ...was.outcomes, [number]: so },
    }));

  /** The part is made and open, whatever comes of this. */
  const tell = async (report: BuildReport) => {
    const { notes } = report;
    goesOn({ isChecking: true });
    try {
      const told = await insist(() => api(reportDesignBuild, { params, body: report }));
      void refresh(told);
      ends({ notes }, { number, isWrong: !!told.built?.differences.length });
      // Its drawing is asked for next, as often as not: the part is read for it in the meantime.
      void readAhead();
    } catch (error) {
      const refused = error instanceof ApiError && error.status < 500 ? error : null;
      // Where their session ended while SolidWorks was at it, what is still to be told is there after they signed in again.
      const why = refused && !isSignedOut(refused) ? { error: refused } : {};
      ends({ notes, untold: report, ...why }, { number, isWrong: false });
    }
  };

  const make = async () => {
    if (kind === 'change') {
      const { solid, facts, dimensions } = proposal;
      const steps = stepsForSolidWorks(solid, facts, bridge);
      const isChanged = ({ notes }: BridgeAnswer<'change'>) => ends({ notes });
      const late = (answer: Promise<BridgeAnswer<'change'>>) => void settle(answer.then(isChanged));
      return isChanged(await askSolidWorks('change', { steps, dimensions }, undefined, late));
    }
    const isMade = (made: BridgeAnswer<'build'>) => {
      // A change that was made to the part from before is not on this one.
      remember((was) => ({ ...was, outcomes: {} }));
      return tell({ ...made, bridge });
    };
    const answer = await askSolidWorks(
      'build',
      {
        name: design.name,
        designId: design.id,
        proposal: number,
        progress: true,
        ways: THREAD_WAYS,
        ...partToBuild(proposal, bridge),
      },
      (progress) => goesOn({ progress }),
      (late) => void settle(late.then(isMade)),
    );
    await isMade(answer);
  };

  /** What SolidWorks refused is kept with the proposal, and shown from there. */
  const keepRefusal = (what: string) =>
    api(reportDesignRefusal, { params, body: { what: what.slice(0, 600) } })
      .then(refresh)
      .then(
        () => true,
        () => false,
      );

  /** What came of it is said, whether it is made or not. */
  const settle = async (work: Promise<void>) => {
    try {
      await work;
    } catch (error) {
      const isRefused = error instanceof SolidWorksError && error.reason === 'failed';
      const isKept = isRefused && error.message !== '' && (await keepRefusal(error.message));
      // The designer reads it either way: that it couldn't be kept is no second problem for them.
      ends(isKept ? {} : { error });
    }
  };

  return {
    at,
    outcome,
    ...partInSolidWorks(proposal, {
      // A change goes onto the part that is there: what is said of that one holds meanwhile.
      isBusy: at?.proposal.kind === 'part',
      hasFailed: !!outcome.error || !!outcome.untold,
      last,
    }),
    build: () => {
      goesOn({});
      return settle(make());
    },
    undo: async () => {
      const { notes = [] } = outcome;
      goesOn({}, { notes });
      const settled = (work: Promise<unknown>) =>
        work.then(
          () => ends({ undone: true }),
          (error: unknown) => ends({ notes, error }),
        );
      await settled(askSolidWorks('undo', {}, undefined, (late) => void settled(late)));
    },
    /** Once more, for a part COAL couldn't be told of. */
    tellAgain: async () => {
      if (outcome.untold) await tell(outcome.untold);
    },
  };
}
