import type { DateKey } from '../rules/calendar';
import type { WaMessage } from './message';
import type { SummaryPart } from './settings';
import { summaryMessage, type SummarySection } from './text';

/**
 * A summary with made-up projects, so the admin sees how one looks without seeing any of COAL's
 * work (docs/whatsapp-messages.md#what-the-admin-sets). The headings and the form are the real ones.
 */
const SAMPLES: Record<SummaryPart, SummarySection> = {
  'my-work': {
    title: 'Needs you',
    lines: [
      '1. Step 7, Implant design · SPN-00-001 · 🔴 2 working days late',
      '2. Sign off step 6, Raw material · SPN-00-001 · due today',
      '3 more due this week',
    ],
    matters: true,
  },
  'team-workload': {
    title: 'Your team',
    lines: ['Dana Example: 1 late of 3 open', 'Everyone else is on time.'],
    matters: true,
  },
  pipeline: {
    title: 'Projects',
    lines: [
      '3 projects: 2 on track, 0 at risk, 1 off track',
      '🔴 *TRM-00-002* Made-up plate: off track, step 13 is 6 working days late.',
    ],
    matters: true,
  },
  'my-projects': {
    title: 'Your projects',
    lines: ['🟢 *SPN-00-001* Made-up cage: on track.'],
    matters: true,
  },
  'delays-risks': {
    title: 'Late or at risk',
    lines: ['🔴 TRM-00-002, step 13, Testing: 6 working days late, with Dana Example'],
    matters: true,
  },
  'upcoming-checkpoints': {
    title: 'Next checkpoints',
    lines: ['SPN-00-001, step 4, Board approval · ready · Board signs'],
    matters: true,
  },
  'coming-up': {
    title: 'Coming up',
    lines: ['SPN-00-001, step 8, Instrument design'],
    matters: false,
  },
  given: {
    title: 'What you gave others',
    lines: ['Dana Example: Measure the sample · due tomorrow'],
    matters: false,
  },
  'how-its-going': {
    title: 'Done on time, last 90 days',
    lines: ['you 90% · your team 85%'],
    matters: false,
  },
};

export const sampleSummary = (name: string, parts: SummaryPart[], today: DateKey): WaMessage =>
  summaryMessage(
    [{ name: name.trim() || 'Summary', sections: parts.map((p) => SAMPLES[p]) }],
    [
      { id: 'a', title: 'Step 7, Implant design', text: 'SPN-00-001 · 2 days late' },
      { id: 'b', title: 'Sign off step 6', text: 'SPN-00-001 · due today' },
    ],
    { level: 'everything', today },
  );
