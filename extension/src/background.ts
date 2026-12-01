/**
 * Service worker: keeps the pairing, heartbeats and polls Kinetic for tasks, opens (or reuses)
 * one dedicated tab per site, hands each task to that tab's content script and relays its
 * results/progress/completion back to Kinetic. Safety stops pause the site locally too.
 */
import type { PollResponse, Site, TaskPayload, WorkerMessage, Pacing } from '../../server/src/companion/protocol.ts';
import { EXTENSION_SITES } from '../../server/src/companion/protocol.ts';
import { ApiError, kinetic } from './lib/api.ts';
import { activeSitePauses, getCurrent, getLocal, setCurrent, setLocal, type HeartbeatState, type LimitRow } from './lib/storage.ts';
import { anyPageOnSite, pageFor } from './sites/pages.ts';

const TICK = 'kinetic-tick';
const SOON = 'kinetic-soon';
// A task still running after the server's lease (20 min) is given up, so the browser takes new work.
const STALE_MS = 20 * 60_000;
const VERSION = chrome.runtime.getManifest().version;

const SITE_HOSTS: Record<string, string[]> = {
  linkedin: ['www.linkedin.com', 'linkedin.com'],
  instagram: ['www.instagram.com', 'instagram.com'],
  x: ['x.com', 'twitter.com', 'mobile.x.com'],
  facebook: ['www.facebook.com', 'facebook.com', 'web.facebook.com'],
  whatsapp: ['web.whatsapp.com'],
  reddit: ['www.reddit.com'],
};

// ---- lifecycle --------------------------------------------------------------------

async function ensureAlarm() {
  await chrome.alarms.create(TICK, { periodInMinutes: 0.5 });
  await registerBridge();
}

/**
 * A small script on the paired Kinetic page lets a click there (Open & fill) wake this worker at
 * once. Registered for the Kinetic origin only, which the person allowed when pairing.
 */
async function registerBridge() {
  const s = await getLocal();
  if (!s.pairing?.serverUrl) return;
  let origin: string;
  try { origin = new URL(s.pairing.serverUrl).origin; } catch { return; }
  const matches = [`${origin}/*`];
  if (!(await chrome.permissions.contains({ origins: matches }).catch(() => false))) return;
  await chrome.scripting.unregisterContentScripts({ ids: ['kinetic-bridge'] }).catch(() => {});
  await chrome.scripting.registerContentScripts([{ id: 'kinetic-bridge', matches, js: ['bridge.js'], runAt: 'document_idle', persistAcrossSessions: true }]).catch((e: Error) => console.warn('[kinetic] bridge', e.message));
  // Kinetic tabs that are already open get it too.
  for (const t of await chrome.tabs.query({ url: matches })) {
    if (t.id != null) await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['bridge.js'] }).catch(() => {});
  }
}
chrome.runtime.onInstalled.addListener((d) => {
  void ensureAlarm();
  void refreshBadge();
  if (d.reason === 'install') void chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => { void ensureAlarm(); void refreshBadge(); });

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === TICK || a.name === SOON) void tick();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const s = await getLocal();
  const tabs = { ...(s.tabs ?? {}) };
  let changed = false;
  for (const [site, id] of Object.entries(tabs)) if (id === tabId) { delete tabs[site as Site]; changed = true; }
  if (changed) await setLocal({ tabs });
  const cur = await getCurrent();
  // The server's lease expires and the task is retried later.
  if (cur?.tabId === tabId) { await setCurrent(null); void refreshBadge(); }
});

// ---- heartbeat + poll ---------------------------------------------------------------

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const s = await getLocal();
    if (!s.pairing?.token) { await refreshBadge(); return; }
    if (s.attention) await checkSolved(s.attention);
    const hb = await heartbeat();
    if (!hb || hb.error) return;
    if (s.paused || hb.pausedAll || hb.devicePaused) return;
    const cur = await getCurrent();
    if (cur && Date.now() - cur.startedAt < STALE_MS) {
      // Still running? If the tab's content script lost it (reload/crash), free the slot.
      const alive = await chrome.tabs.sendMessage<{ busy?: boolean }>(cur.tabId, { type: 'kinetic:ping' }).catch(() => null);
      // Something a person asked for (Open & fill) doesn't wait behind background reading.
      if (alive?.busy || Date.now() - cur.startedAt < 60_000) { await pollAndRun(USER_STARTED); return; }
    }
    if (cur) {
      // Tell the tab to drop a task that outlived its lease (the server has handed it back already).
      await chrome.tabs.sendMessage(cur.tabId, { type: 'kinetic:abort', taskId: cur.id }).catch(() => {});
      // A fresh page drops whatever the stuck task was waiting on, so the next task isn't refused as "busy".
      if (Date.now() - cur.startedAt >= STALE_MS) await chrome.tabs.reload(cur.tabId).catch(() => {});
      await setCurrent(null);
    }
    await pollAndRun();
  } catch (e) {
    console.warn('[kinetic] tick failed', e);
  } finally {
    ticking = false;
    await refreshBadge();
  }
}

async function heartbeat(): Promise<HeartbeatState | null> {
  const s = await getLocal();
  const cur = await getCurrent();
  try {
    const r = await kinetic<{ attention?: unknown; paused_all: boolean; device_paused: boolean; site_pauses: Record<string, string>; pacing: Pacing; server_time: string; limits: LimitRow[] }>(
      '/api/companion/heartbeat',
      { version: VERSION, paused: !!s.paused, current_task_id: cur?.id ?? null, user_agent: navigator.userAgent, accounts: s.accounts ?? {} },
    );
    const hb: HeartbeatState = { at: new Date().toISOString(), pausedAll: !!r.paused_all, devicePaused: !!r.device_paused, sitePauses: (r.site_pauses ?? {}) as HeartbeatState['sitePauses'], limits: r.limits ?? [] };
    // Kinetic is the source of truth for safety pauses: one cleared there is cleared here too.
    const local = Object.fromEntries(Object.entries(s.sitePauses ?? {}).filter(([site]) => site in (r.site_pauses ?? {})));
    await setLocal({ heartbeat: hb, sitePauses: local });
    // "Continue" was clicked in Kinetic: stop asking here as well.
    if (s.attention && !(r as any).attention) await finishAttention(s.attention.site, false);
    return hb;
  } catch (e) {
    const msg = e instanceof ApiError && e.status === 401 ? 'This browser was unpaired in Kinetic — pair it again in the options.' : (e as Error).message;
    const hb: HeartbeatState = { ...(s.heartbeat ?? { pausedAll: false, devicePaused: false, sitePauses: {}, limits: [] }), at: new Date().toISOString(), error: msg };
    await setLocal({ heartbeat: hb });
    return hb;
  }
}

/** Tasks a person started in Kinetic: they run in their own tab, next to background work. */
const USER_STARTED = ['reddit.fill_reply'];

async function pollAndRun(kinds?: string[]) {
  const s = await getLocal();
  const paused = new Set(activeSitePauses(s));
  const sites = EXTENSION_SITES.filter((x) => !paused.has(x));
  if (!sites.length) return;
  const r = await kinetic<PollResponse>('/api/companion/poll', kinds ? { sites, kinds } : { sites });
  if (!r.task) {
    if (!kinds && r.waitSeconds && r.waitSeconds < 30) await chrome.alarms.create(SOON, { when: Date.now() + Math.max(1, r.waitSeconds) * 1000 });
    return;
  }
  await dispatch(r.task);
}

async function dispatch(task: TaskPayload) {
  let tabId: number;
  try {
    // WhatsApp opens the chat with the message prefilled (?text=), so it is rendered before the page.
    if (task.site === 'whatsapp' && typeof task.params.text !== 'string') {
      const r = await kinetic<{ text: string }>(`/api/companion/tasks/${task.id}/render`, { profile: { fullName: task.target.name ?? '' } });
      task.params = { ...task.params, text: r.text ?? '' };
    }
    tabId = await ensureTab(task);
    await ensureContentScript(tabId, task.site);
  } catch (e) {
    await kinetic(`/api/companion/tasks/${task.id}/complete`, { status: 'failed', error: `Could not start on ${task.site}: ${(e as Error).message}` }).catch(() => {});
    return;
  }
  // A person's own task has its own tab and doesn't take the background slot.
  const side = USER_STARTED.includes(task.kind);
  if (!side) await setCurrent({ id: task.id, kind: task.kind, site: task.site, tabId, startedAt: Date.now(), label: task.kind });
  const ack = await chrome.tabs.sendMessage<{ accepted: boolean; reason?: string }>(tabId, { type: 'kinetic:run', task }).catch((e: Error) => ({ accepted: false, reason: e.message }));
  if (!ack?.accepted) {
    if (!side) await setCurrent(null);
    await kinetic(`/api/companion/tasks/${task.id}/complete`, { status: 'failed', error: `The ${task.site} page did not accept the task (${ack?.reason ?? 'no response'})` }).catch(() => {});
  }
}

// ---- tabs ---------------------------------------------------------------------------

function onSite(url: string | undefined, site: Site): boolean {
  try { return !!url && SITE_HOSTS[site]!.includes(new URL(url).hostname); } catch { return false; }
}

function waitForLoad(tabId: number, timeoutMs = 45_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(listener); reject(new Error('page load timed out')); }, timeoutMs);
    const listener = (id: number, change: { status?: string }) => {
      if (id !== tabId || change.status !== 'complete') return;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

/** One background tab per site, owned by the extension (never the user's own tabs). */
async function ensureTab(task: TaskPayload): Promise<number> {
  // "Open & fill" is for the person at this browser: a new tab in front, never the background one.
  if (task.kind === 'reddit.fill_reply') {
    const tab = await chrome.tabs.create({ url: pageFor(task), active: true });
    // In the Kinetic group too (open, since you are looking at it).
    await groupTab(tab.id!, 'quiet');
    if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    await waitForLoad(tab.id!);
    return tab.id!;
  }
  const s = await getLocal();
  const url = pageFor(task);
  const anyPage = anyPageOnSite(task);
  const known = s.tabs?.[task.site];
  let tab = known != null ? await chrome.tabs.get(known).catch(() => null) : null;
  if (tab && !onSite(tab.url ?? tab.pendingUrl, task.site)) tab = null;
  if (tab?.discarded) { await chrome.tabs.reload(tab.id!); await waitForLoad(tab.id!); }
  // Tabs from older versions were pinned (pinned tabs can't join a group).
  // Everything Kinetic does stays in its "Kinetic" tab group (tabs from older versions were pinned, which can't be grouped).
  if (tab && (tab.pinned || tab.groupId == null || tab.groupId < 0)) { await chrome.tabs.update(tab.id!, { pinned: false }).catch(() => {}); await groupTab(tab.id!, 'quiet'); }
  if (!tab) {
    // A background tab in a collapsed "Kinetic" tab group: easy to find, never takes focus,
    // and Chrome's Memory Saver must not discard it mid-task.
    tab = await chrome.tabs.create({ url, active: false });
    await chrome.tabs.update(tab.id!, { autoDiscardable: false }).catch(() => {});
    await groupTab(tab.id!, 'quiet');
    await setLocal({ tabs: { ...(s.tabs ?? {}), [task.site]: tab.id! } });
    await waitForLoad(tab.id!);
  } else if (!(anyPage && onSite(tab.url, task.site))) {
    // Exact pages are always (re)loaded so the page's own API calls are captured fresh.
    await chrome.tabs.update(tab.id!, { url });
    await waitForLoad(tab.id!);
  }
  await new Promise((r) => setTimeout(r, 1200 + Math.random() * 1500));
  return tab.id!;
}

async function ensureContentScript(tabId: number, site: Site) {
  for (let i = 0; i < 3; i++) {
    const pong = await chrome.tabs.sendMessage<{ ok?: boolean; site?: string }>(tabId, { type: 'kinetic:ping' }).catch(() => null);
    if (pong?.ok) return;
    if (i === 0) {
      // Tabs opened before the extension was installed/updated have no content script yet.
      await chrome.scripting.executeScript({ target: { tabId }, files: ['capture.js'], world: 'MAIN' }).catch(() => {});
      await chrome.scripting.executeScript({ target: { tabId }, files: [`sites/${site}.js`] }).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error('content script not responding');
}

// ---- messages from content scripts, popup and options --------------------------------

type UiMessage = { type: 'kinetic:sleep'; ms: number } | { type: 'kinetic:tick' } | { type: 'kinetic:pause'; paused: boolean } | { type: 'kinetic:status' } | { type: 'kinetic:paired' } | { type: 'kinetic:solved'; site?: Site };

chrome.runtime.onMessage.addListener((msg: WorkerMessage | UiMessage, sender, sendResponse) => {
  handle(msg, sender).then((data) => sendResponse({ ok: true, data }), (e: Error) => sendResponse({ ok: false, error: e.message }));
  return true;
});

async function handle(msg: WorkerMessage | UiMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case 'kinetic:results':
      return kinetic(`/api/companion/tasks/${msg.taskId}/results`, msg.batch);
    case 'kinetic:progress': {
      const cur = await getCurrent();
      if (cur?.id === msg.taskId) await setCurrent({ ...cur, message: msg.message, done: msg.done, total: msg.total });
      return kinetic(`/api/companion/tasks/${msg.taskId}/progress`, { message: msg.message, done: msg.done, total: msg.total, cursor: msg.cursor });
    }
    case 'kinetic:render':
      return kinetic(`/api/companion/tasks/${msg.taskId}/render`, msg.body);
    case 'kinetic:complete': {
      const r = await kinetic(`/api/companion/tasks/${msg.taskId}/complete`, msg.body);
      const cur = await getCurrent();
      const site = cur?.site;
      if (cur?.id === msg.taskId) await setCurrent(null);
      const s = await getLocal();
      await setLocal({
        lastTask: { id: msg.taskId, kind: cur?.kind ?? '', status: msg.body.status, at: new Date().toISOString(), error: msg.body.error },
        ...(site && msg.body.status !== 'failed' ? { accounts: { ...(s.accounts ?? {}), [site]: true } } : {}),
      });
      // Next task soon (the server spaces actions out with waitSeconds).
      setTimeout(() => void tick(), 2500);
      return r;
    }
    case 'kinetic:safety': {
      if (msg.body.kind === 'challenge') {
        const cur0 = await getCurrent();
        const site0 = (cur0?.id === msg.taskId ? cur0.site : siteOf(sender.tab?.url)) ?? 'linkedin';
        if (sender.tab?.id != null) await askForHelp(site0, sender.tab.id, msg.body.url ?? sender.tab.url ?? '', msg.body.message);
      }
      const cur = await getCurrent();
      const site = (cur?.id === msg.taskId ? cur.site : siteOf(sender.tab?.url)) ?? 'linkedin';
      let until = new Date(Date.now() + 6 * 3_600_000).toISOString();
      try {
        const r = await kinetic<{ paused_until?: string }>(`/api/companion/tasks/${msg.taskId}/error`, msg.body);
        if (r?.paused_until) until = r.paused_until;
      } catch { /* still pause locally */ }
      const s = await getLocal();
      await setLocal({
        sitePauses: { ...(s.sitePauses ?? {}), [site]: until },
        lastTask: { id: msg.taskId, kind: cur?.kind ?? '', status: 'stopped', at: new Date().toISOString(), error: msg.body.message },
        ...(msg.body.kind === 'logged_out' ? { accounts: { ...(s.accounts ?? {}), [site]: false } } : {}),
      });
      if (cur?.id === msg.taskId) await setCurrent(null);
      if (msg.body.kind !== 'challenge') await chrome.notifications.create(`kinetic-safety-${Date.now()}`, {
        type: 'basic', iconUrl: 'icons/128.png', priority: 2,
        title: `Kinetic paused ${site}`,
        message: `${msg.body.message ?? msg.body.kind} Automations on ${site} are paused until ${new Date(until).toLocaleString()}.`,
      }).catch(() => '');
      await refreshBadge();
      return { paused_until: until };
    }
    case 'kinetic:captured':
      return null;
    case 'kinetic:sleep':
      // Pacing waits for content scripts in hidden tabs (their own timers are throttled to ~1/min).
      await new Promise((r) => setTimeout(r, Math.max(0, Math.min(Number(msg.ms) || 0, 60_000))));
      return null;
    case 'kinetic:tick':
      void tick();
      return null;
    case 'kinetic:solved': {
      // The person says the check is done (banner or popup button): carry on.
      const st = await getLocal();
      const site = msg.site ?? st.attention?.site;
      if (site) await finishAttention(site, true);
      void tick();
      return null;
    }
    case 'kinetic:paired':
      await ensureAlarm();
      void tick();
      return null;
    case 'kinetic:pause': {
      await setLocal({ paused: msg.paused });
      if (msg.paused) {
        const cur = await getCurrent();
        if (cur) await chrome.tabs.sendMessage(cur.tabId, { type: 'kinetic:abort', taskId: cur.id }).catch(() => {});
      } else {
        // Resuming clears local safety stops; server-side pauses still apply.
        await setLocal({ sitePauses: {} });
        void tick();
      }
      await refreshBadge();
      return null;
    }
    case 'kinetic:status':
      return { local: await getLocal(), current: await getCurrent() };
  }
}

function siteOf(url: string | undefined): Site | null {
  for (const site of EXTENSION_SITES) if (onSite(url, site)) return site;
  return null;
}

async function refreshBadge() {
  const s = await getLocal();
  const cur = await getCurrent();
  let text = '';
  let color = '#71717a';
  let title = 'Kinetic Companion';
  if (!s.pairing?.token) { text = 'off'; title += ' — not paired'; }
  else if (s.heartbeat?.error) { text = '!'; color = '#dc2626'; title += ` — ${s.heartbeat.error}`; }
  else if (s.paused || s.heartbeat?.pausedAll || s.heartbeat?.devicePaused) { text = '||'; title += ' — paused'; }
  else if (activeSitePauses(s).length) { text = '!'; color = '#d97706'; title += ` — paused on ${activeSitePauses(s).join(', ')}`; }
  else if (cur) { text = '•'; color = '#16a34a'; title += ` — running ${cur.kind}`; }
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setTitle({ title });
}

// ---- captcha / security check: ask the person, then carry on by itself ----------------

const SITE_NAMES: Record<string, string> = { linkedin: 'LinkedIn', instagram: 'Instagram', x: 'X', facebook: 'Facebook', whatsapp: 'WhatsApp', reddit: 'Reddit' };
const helpId = (site: string) => `kinetic-attention-${site}`;

/** Shows the blocked page in the Companion's tab and asks the person to solve the check there. */
async function askForHelp(site: Site, tabId: number, url: string, message?: string) {
  const name = SITE_NAMES[site] ?? site;
  await setLocal({ attention: { site, tabId, url, since: Date.now(), message } });
  await groupTab(tabId, 'attention', name);
  // Reddit answers our reads with the check, so open that page for the person to solve it on.
  if (url && /^https:\/\//.test(url)) { await chrome.tabs.update(tabId, { url }).catch(() => {}); await waitForLoad(tabId).catch(() => {}); }
  await ensureContentScript(tabId, site).catch(() => {});
  await chrome.tabs.sendMessage(tabId, { type: 'kinetic:attention', message: `${name} wants to check this browser is used by a person. If you see a check on this page, solve it. Kinetic carries on by itself once it is done, or click the button.` }).catch(() => {});
  await chrome.notifications.create(helpId(site), {
    type: 'basic', iconUrl: 'icons/128.png', priority: 2, requireInteraction: true,
    title: `${name} needs you for a moment`,
    message: `${name} is asking for a quick human check. Click here to open the tab, solve it, and Kinetic will carry on.`,
  }).catch(() => '');
}

chrome.notifications.onClicked.addListener(async (id) => {
  if (!id.startsWith('kinetic-attention-')) return;
  const s = await getLocal();
  if (!s.attention) return;
  const tab = await chrome.tabs.get(s.attention.tabId).catch(() => null);
  if (!tab?.id) return;
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
});

/** While a check is open, look every tick whether it is solved; then lift the pause here and in Kinetic. */
async function checkSolved(att: NonNullable<Awaited<ReturnType<typeof getLocal>>['attention']>) {
  const tab = await chrome.tabs.get(att.tabId).catch(() => null);
  let blocked = true;
  if (tab?.id) {
    await ensureContentScript(tab.id, att.site).catch(() => {});
    const r = await chrome.tabs.sendMessage<{ blocked?: boolean }>(tab.id, { type: 'kinetic:check', url: att.url }).catch(() => null);
    blocked = r?.blocked !== false;
  }
  if (blocked) return;
  await finishAttention(att.site, true);
}

/** Clears the prompt for a site: tells Kinetic (unless Kinetic already knows), lifts the local pause, quiets the tab group. */
async function finishAttention(site: Site, tellKinetic: boolean) {
  if (tellKinetic) await kinetic('/api/companion/solved', { site }).catch(() => {});
  const s = await getLocal();
  const { [site]: _gone, ...rest } = s.sitePauses ?? {};
  const tabId = s.attention?.tabId;
  // chrome.storage ignores undefined values, so the prompt must be removed explicitly.
  await chrome.storage.local.remove('attention');
  await setLocal({ sitePauses: rest });
  await chrome.notifications.clear(helpId(site)).catch(() => false);
  if (tabId != null) await groupTab(tabId, 'quiet').catch(() => {});
  await chrome.notifications.create(`kinetic-solved-${Date.now()}`, { type: 'basic', iconUrl: 'icons/128.png', title: 'Thanks, Kinetic is back on it', message: `${SITE_NAMES[site] ?? site} is working again. The Kinetic tab group can stay closed.` }).catch(() => '');
  await refreshBadge();
}

/** Keeps the Companion's tab in a "Kinetic" tab group: collapsed and grey normally, open and red when it needs the person. */
async function groupTab(tabId: number, state: 'quiet' | 'attention', siteName?: string) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.id) return;
  let groupId = tab.groupId != null && tab.groupId >= 0 ? tab.groupId : -1;
  if (groupId < 0) {
    const existing = (await chrome.tabGroups.query({ windowId: tab.windowId }).catch(() => [])).find((g) => (g.title ?? '').startsWith('Kinetic'));
    groupId = await chrome.tabs.group(existing ? { tabIds: [tab.id], groupId: existing.id } : { tabIds: [tab.id] }).catch(() => -1);
  }
  if (groupId < 0) return;
  await chrome.tabGroups.update(groupId, state === 'attention'
    ? { title: `Kinetic: ${siteName ?? 'a site'} needs you`, color: 'red', collapsed: false }
    : { title: 'Kinetic', color: 'grey', collapsed: !tab.active }).catch(() => {});
}
