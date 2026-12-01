/**
 * What Kinetic itself is doing right now for a project (judging, writing, planning), so the
 * Activity panel can say it, next to what the browsers are doing. In memory: it only describes
 * work in progress in this process.
 */
const doing = new Map<number, { what: string; since: string }>();

export function setDoing(projectId: number, what: string) {
  doing.set(projectId, { what, since: new Date().toISOString() });
}

export function clearDoing(projectId: number) {
  doing.delete(projectId);
}

export function currentDoing(projectId: number) {
  return doing.get(projectId) ?? null;
}

/** Runs `fn` while showing `what` as the project's current step. */
export async function showing<T>(projectId: number, what: string, fn: () => Promise<T>): Promise<T> {
  setDoing(projectId, what);
  try { return await fn(); } finally { clearDoing(projectId); }
}
