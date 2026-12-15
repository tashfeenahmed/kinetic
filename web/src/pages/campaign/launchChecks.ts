import { type Campaign, type Schedule, WEEKDAYS } from './types.ts';
import type { LaunchCheckData } from './LaunchVerificationModal.tsx';

export type SetupStepId = 'sequence' | 'sender-emails' | 'leads' | 'schedule' | 'review';

export interface ChecklistItem {
  id: SetupStepId;
  label: string;
  done: boolean;
  problems: string[];
  actionLabel: string;
}

export interface LaunchReadiness {
  items: ChecklistItem[];
  ready: boolean;
  problems: string[];
  settingsProblems: string[];
  otherProblems: string[];
  otherWarnings: string[];
  hasVerificationWarning: boolean;
  nextAction: {
    tab: SetupStepId | 'settings';
    label: string;
    reason?: string;
  };
}

const SHORT_DAYS: Record<string, string> = {
  monday: 'Mon',
  tuesday: 'Tue',
  wednesday: 'Wed',
  thursday: 'Thu',
  friday: 'Fri',
  saturday: 'Sat',
  sunday: 'Sun',
};

function to12h(hm: string) {
  const [h, m] = hm.split(':').map(Number);
  const d = new Date(2000, 0, 1, h, m);
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function describeSchedule(s: Schedule): string {
  const days = WEEKDAYS.filter((d) => s[d]);
  const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
  let dayText: string;
  if (days.length === 7) dayText = 'every day';
  else if (days.length === 5 && weekdays.every((d) => s[d as keyof Schedule])) dayText = 'Monday to Friday';
  else if (!days.length) dayText = 'no days';
  else dayText = days.map((d) => SHORT_DAYS[d]).join(', ');
  const overnight = s.end_time <= s.start_time;
  return `${dayText}, ${to12h(s.start_time)}–${to12h(s.end_time)}${overnight ? ' (next day)' : ''} (${s.timezone.replace(/_/g, ' ')})`;
}

export function isScheduleValid(s: Schedule): boolean {
  return WEEKDAYS.some((d) => s[d]) && s.start_time !== s.end_time;
}

export function buildReturnToUrl(basePath: string, localReturnPath: string, hash?: string): string {
  const encoded = encodeURIComponent(localReturnPath);
  return `${basePath}?returnTo=${encoded}${hash ? `#${hash.replace(/^#/, '')}` : ''}`;
}

const isMailboxProblem = (p: string) => /sender|mailbox/i.test(p);
const isLeadsProblem = (p: string) => /\bleads?\b/i.test(p) && !/step\s+\d+/i.test(p);
const isSettingsProblem = (p: string) => /tracking is off/i.test(p);
const isSequenceProblem = (p: string) =>
  !isMailboxProblem(p) && !isLeadsProblem(p) && !isSettingsProblem(p) && /step|sequence|subject|body|branch|rule|variable|brace|template/i.test(p);

export function evaluateLaunchReadiness(campaign: Campaign, check?: LaunchCheckData | null): LaunchReadiness {
  const rawProblems = check?.problems ?? [];
  const warnings = check?.warnings ?? [];
  const lv = check?.lead_verification;

  const scheduleOk = isScheduleValid(campaign.schedule);
  const scheduleProblems: string[] = [];
  if (!WEEKDAYS.some((d) => campaign.schedule[d])) scheduleProblems.push('Pick at least one sending day in Schedule.');
  else if (campaign.schedule.start_time === campaign.schedule.end_time) scheduleProblems.push('Start and end time cannot be the same in Schedule.');

  const sequenceProblems = rawProblems.filter(isSequenceProblem);
  const mailboxProblems = rawProblems.filter(isMailboxProblem);
  const leadsProblems = rawProblems.filter(isLeadsProblem);
  const settingsProblems = rawProblems.filter(isSettingsProblem);
  const otherProblems = rawProblems.filter(
    (p) => !isSequenceProblem(p) && !isMailboxProblem(p) && !isLeadsProblem(p) && !isSettingsProblem(p),
  );

  const allProblems = [...rawProblems, ...scheduleProblems];
  const ready = !!check && allProblems.length === 0;

  const items: ChecklistItem[] = [
    {
      id: 'sequence',
      label: 'Sequence',
      done: !!check && sequenceProblems.length === 0,
      problems: sequenceProblems,
      actionLabel: sequenceProblems.some((p) => /empty body|needs a subject|at least one sequence/i.test(p)) ? 'Write sequence' : 'Fix sequence',
    },
    {
      id: 'sender-emails',
      label: 'Mailboxes',
      done: !!check && mailboxProblems.length === 0,
      problems: mailboxProblems,
      actionLabel: 'Attach mailboxes',
    },
    {
      id: 'leads',
      label: 'Leads',
      done: !!check && leadsProblems.length === 0,
      problems: leadsProblems,
      actionLabel: 'Add leads',
    },
    {
      id: 'schedule',
      label: 'Schedule',
      done: scheduleOk,
      problems: scheduleProblems,
      actionLabel: 'Set schedule',
    },
    {
      id: 'review',
      label: 'Review',
      done: ready,
      problems: [...settingsProblems, ...otherProblems],
      actionLabel: 'Review & launch',
    },
  ];

  let nextAction: LaunchReadiness['nextAction'];
  if (!items[0]!.done) {
    nextAction = { tab: 'sequence', label: items[0]!.actionLabel, reason: sequenceProblems[0] };
  } else if (!items[1]!.done) {
    nextAction = { tab: 'sender-emails', label: items[1]!.actionLabel, reason: mailboxProblems[0] };
  } else if (!items[2]!.done) {
    nextAction = { tab: 'leads', label: items[2]!.actionLabel, reason: leadsProblems[0] };
  } else if (!items[3]!.done) {
    nextAction = { tab: 'schedule', label: items[3]!.actionLabel, reason: scheduleProblems[0] };
  } else if (settingsProblems.length > 0) {
    nextAction = { tab: 'settings', label: 'Fix settings', reason: settingsProblems[0] };
  } else if (otherProblems.length > 0) {
    nextAction = { tab: 'review', label: 'Review blockers', reason: otherProblems[0] };
  } else {
    nextAction = { tab: 'review', label: 'Review & launch' };
  }

  const hasVerificationWarning = !!lv && (lv.unverified > 0 || lv.risky > 0);
  const otherWarnings = warnings.filter((w) => !/not verified|marked risky/i.test(w));

  return {
    items,
    ready,
    problems: allProblems,
    settingsProblems,
    otherProblems,
    otherWarnings,
    hasVerificationWarning,
    nextAction,
  };
}
