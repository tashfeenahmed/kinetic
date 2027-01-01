import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import { defineRoutes, HttpError, parse, auth, type Auth } from '../http.ts';
import { hashPassword, randomToken, sha256, verifyPassword } from '../lib/crypto.ts';
import { createLoginGuard, networkOf } from '../lib/loginGuard.ts';
import { DEMO_LOGIN, isDemo } from '../demo/mode.ts';
import { internalAuth } from '../agent/internalAuth.ts';

export const SESSION_COOKIE = 'k_session';
const SESSION_DAYS = 30;
const BROWSER_COOKIE = 'k_browser';
const KNOWN_DAYS = 90;
const knownSince = (ctx: Ctx) => new Date(ctx.now().getTime() - KNOWN_DAYS * 86_400_000).toISOString();
/** Background job, so the places of somebody who never comes back go too. */
export function forgetOldPlaces(ctx: Ctx) {
  ctx.db.run('DELETE FROM login_known WHERE seen_at < ?', [knownSince(ctx)]);
}
/** So an email without an account takes as long as a wrong password. */
const NO_PASSWORD = hashPassword(randomToken(16));

/** Resolves the caller from a Bearer token or session cookie. */
export function authenticate(ctx: Ctx, req: FastifyRequest): Auth | null {
  const { db } = ctx;
  const agent = internalAuth(req); // Kinetic Agent's in-process calls (single-use internal token)
  if (agent) return agent;
  const header = req.headers.authorization;
  if (header?.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    const row = db.get('SELECT * FROM api_tokens WHERE token_hash = ?', [sha256(token)]);
    if (!row) throw new HttpError(401, { error: 'invalid_token', message: 'Invalid API token.' });
    db.run('UPDATE api_tokens SET last_used_at = ? WHERE id = ?', [new Date().toISOString(), row.id]);
    const user = db.get('SELECT * FROM users WHERE id = ?', [row.user_id]);
    if (!user) return null;
    // api-user tokens are pinned to their workspace; super-admin tokens follow the user's current workspace.
    const workspaceId = row.type === 'api-user' ? row.workspace_id : user.current_workspace_id;
    const member = db.get('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?', [workspaceId, user.id]);
    if (!member) return null;
    return { userId: user.id, workspaceId, role: member.role, via: 'token' };
  }

  const sid = req.cookies?.[SESSION_COOKIE];
  if (!sid) return null;
  const session = db.get('SELECT * FROM sessions WHERE id = ? AND expires_at > ?', [sha256(sid), new Date().toISOString()]);
  if (!session) return null;
  const user = db.get('SELECT * FROM users WHERE id = ?', [session.user_id]);
  if (!user) return null;
  let member = db.get('SELECT workspace_id, role FROM workspace_members WHERE workspace_id = ? AND user_id = ?', [user.current_workspace_id, user.id]);
  if (!member) {
    member = db.get('SELECT workspace_id, role FROM workspace_members WHERE user_id = ? ORDER BY workspace_id LIMIT 1', [user.id]);
    if (!member) return null;
    db.update('users', user.id, { current_workspace_id: member.workspace_id });
  }
  return { userId: user.id, workspaceId: member.workspace_id, role: member.role, via: 'session' };
}

/** Emails are matched case-insensitively and pasted addresses often carry spaces. */
export const emailField = () => z.string().trim().toLowerCase().pipe(z.email());

function createSession(ctx: Ctx, userId: number): string {
  const sid = randomToken(32);
  ctx.db.insert('sessions', { id: sha256(sid), user_id: userId, expires_at: new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString() });
  return sid;
}

export function userJson(ctx: Ctx, userId: number) {
  const u = ctx.db.get('SELECT id, name, email, current_workspace_id, must_change_password, created_at, updated_at FROM users WHERE id = ?', [userId])!;
  const ws = ctx.db.get('SELECT w.id, w.name, m.role FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id WHERE w.id = ? AND m.user_id = ?', [u.current_workspace_id, userId]);
  return { ...u, must_change_password: !!u.must_change_password, team: ws ?? null, role: ws?.role ?? null };
}

export function authRoutes(app: FastifyInstance, ctx: Ctx) {
  const r = defineRoutes(app, 'Account Management');
  // Secure cookies only over https: the same install is often opened over plain http on the LAN.
  const cookieOpts = (req: FastifyRequest) => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: req.protocol === 'https', maxAge: SESSION_DAYS * 86_400 });

  const browserOf = (req: FastifyRequest) => {
    const token = req.cookies?.[BROWSER_COOKIE];
    return token && /^[\w-]{43}$/.test(token) ? token : null;
  };
  const placeIds = (req: FastifyRequest, userId: number) => {
    const browser = browserOf(req);
    return { network: sha256(`${userId}|net|${networkOf(req.ip)}`), browser: browser && sha256(`${userId}|browser|${browser}`) };
  };
  /** The user is signed in here: this network and browser are known from now on. Only hashes are stored. */
  const remember = (req: FastifyRequest, reply: FastifyReply, userId: number) => {
    const token = browserOf(req) ?? randomToken(32);
    const now = ctx.now();
    for (const id of [placeIds(req, userId).network, sha256(`${userId}|browser|${token}`)]) {
      ctx.db.run('INSERT INTO login_known (id, seen_at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET seen_at = excluded.seen_at', [id, now.toISOString()]);
    }
    reply.setCookie(BROWSER_COOKIE, token, { ...cookieOpts(req), maxAge: KNOWN_DAYS * 86_400 });
  };
  const isKnown = (id: string | null) => !!id && !!ctx.db.get('SELECT 1 FROM login_known WHERE id = ? AND seen_at > ?',
    [id, knownSince(ctx)]);

  r.get('/api/auth/status', 'Whether the app needs first-run setup', (req, reply) => {
    if (req.auth?.via === 'session') remember(req, reply, req.auth.userId);
    return { data: { needs_setup: !ctx.db.get('SELECT 1 FROM users LIMIT 1'), authenticated: !!req.auth, demo: isDemo(ctx.db) ? DEMO_LOGIN : null } };
  }, { public: true });

  const setupBody = z.object({ name: z.string().trim().min(1), email: emailField(), password: z.string().min(8), workspace_name: z.string().min(1).default('Main Workspace') });
  r.post('/api/auth/setup', 'Create the first admin account', (req, reply) => {
    if (ctx.db.get('SELECT 1 FROM users LIMIT 1')) throw new HttpError(409, { error: 'already_setup', message: 'Setup has already been completed.' });
    const b = parse(setupBody, req.body);
    const userId = ctx.db.tx(() => {
      const wsId = ctx.db.insert('workspaces', { name: b.workspace_name });
      const uid = ctx.db.insert('users', { name: b.name, email: b.email, password_hash: hashPassword(b.password), current_workspace_id: wsId });
      ctx.db.insert('workspace_members', { workspace_id: wsId, user_id: uid, role: 'admin' });
      seedWorkspaceDefaults(ctx, wsId);
      return uid;
    });
    reply.setCookie(SESSION_COOKIE, createSession(ctx, userId), cookieOpts(req));
    remember(req, reply, userId);
    return { data: userJson(ctx, userId) };
  }, { body: setupBody, public: true });

  const loginBody = z.object({ email: emailField(), password: z.string().min(1) });
  // One place: five wrong passwords in 15 minutes. One account: ten in an hour from all places it does not know.
  const placeGuard = createLoginGuard();
  const accountGuard = createLoginGuard({ maxFailures: 10, windowMs: 60 * 60_000 });
  r.post('/api/auth/login', 'Log in with email and password', (req, reply) => {
    const b = parse(loginBody, req.body);
    const now = ctx.now().getTime();
    const user = ctx.db.get('SELECT * FROM users WHERE email = ?', [b.email]);
    const ids = placeIds(req, user?.id ?? 0);
    const knownBrowser = isKnown(ids.browser);
    const knownNetwork = isKnown(ids.network);
    // A known browser has its own count, so somebody else on the same network cannot use it up.
    const place = knownBrowser ? `browser:${ids.browser}` : knownNetwork ? `net:${ids.network}` : `ip:${networkOf(req.ip)}`;
    const account = knownBrowser || knownNetwork ? null : `acct:${b.email}`;
    const wait = Math.max(placeGuard.check(place, now), account ? accountGuard.check(account, now) : 0);
    if (wait > 0) {
      reply.header('retry-after', String(wait));
      throw new HttpError(429, { error: 'too_many_attempts', message: `Too many failed sign-ins. Try again in ${Math.ceil(wait / 60)} minute(s).` });
    }
    if (!verifyPassword(b.password, user?.password_hash ?? NO_PASSWORD) || !user) {
      placeGuard.failure(place, now);
      if (account) accountGuard.failure(account, now);
      throw new HttpError(422, { error: 'validation_error', message: 'These credentials do not match our records.', fields: { email: ['These credentials do not match our records.'] } });
    }
    placeGuard.clear(place);
    // Removed from every workspace: a session would only lead to an empty, broken app.
    if (!ctx.db.get('SELECT 1 FROM workspace_members WHERE user_id = ?', [user.id])) {
      throw new HttpError(403, { error: 'no_workspace', message: 'Your account is no longer part of any workspace. Ask an admin to add you again.' });
    }
    reply.setCookie(SESSION_COOKIE, createSession(ctx, user.id), cookieOpts(req));
    remember(req, reply, user.id);
    return { data: userJson(ctx, user.id) };
  }, { body: loginBody, public: true });

  r.post('/api/auth/logout', 'Log out', (req, reply) => {
    const sid = req.cookies?.[SESSION_COOKIE];
    if (sid) ctx.db.run('DELETE FROM sessions WHERE id = ?', [sha256(sid)]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { data: { success: true } };
  }, { public: true });

  r.get('/api/users', 'Account details', (req) => ({ data: userJson(ctx, auth(req).userId) }));

  const profileBody = z.object({ name: z.string().trim().min(1).optional(), email: emailField().optional() });
  r.put('/api/users/profile', 'Update profile', (req) => {
    const a = auth(req);
    const b = parse(profileBody, req.body);
    if (b.email && ctx.db.get('SELECT 1 FROM users WHERE email = ? AND id != ?', [b.email, a.userId])) {
      throw new HttpError(422, { error: 'validation_error', message: 'Another account already uses this email.', fields: { email: ['Another account already uses this email.'] } });
    }
    ctx.db.update('users', a.userId, { ...b, updated_at: new Date().toISOString() });
    return { data: userJson(ctx, a.userId) };
  }, { body: profileBody });

  const pwBody = z.object({ current_password: z.string().default(''), password: z.string().min(8), password_confirmation: z.string() })
    .refine((v) => v.password === v.password_confirmation, { path: ['password_confirmation'], message: 'Passwords do not match.' });
  r.put('/api/users/password', 'Update password', (req) => {
    const a = auth(req);
    const b = parse(pwBody, req.body);
    const user = ctx.db.get('SELECT * FROM users WHERE id = ?', [a.userId])!;
    // Choosing a password right after signing in with a temporary one doesn't ask for it again.
    if (!(user.must_change_password && a.via === 'session') && !verifyPassword(b.current_password, user.password_hash)) {
      throw new HttpError(422, { error: 'validation_error', message: 'Current password is incorrect.', fields: { current_password: ['Current password is incorrect.'] } });
    }
    if (verifyPassword(b.password, user.password_hash)) {
      throw new HttpError(422, { error: 'validation_error', message: 'Choose a password different from the current one.', fields: { password: ['Choose a password different from the current one.'] } });
    }
    ctx.db.update('users', a.userId, { password_hash: hashPassword(b.password), must_change_password: 0, updated_at: new Date().toISOString() });
    // Sign out other devices; this one stays signed in.
    const sid = req.cookies?.[SESSION_COOKIE];
    ctx.db.run('DELETE FROM sessions WHERE user_id = ? AND id != ?', [a.userId, sid ? sha256(sid) : '']);
    return { data: { success: true } };
  }, { body: pwBody });
}

/** Default tags and schedule template every new workspace starts with. */
export function seedWorkspaceDefaults(ctx: Ctx, workspaceId: number) {
  // Bounce spikes and blocklist hits warn by default; pausing the mailbox is opt-in.
  ctx.db.run('UPDATE workspaces SET auto_pause_senders = 0 WHERE id = ?', [workspaceId]);
  for (const name of ['Google', 'Microsoft', 'Custom']) {
    ctx.db.run('INSERT OR IGNORE INTO tags (workspace_id, name, is_default) VALUES (?, ?, 1)', [workspaceId, name]);
  }
  ctx.db.insert('schedule_templates', {
    workspace_id: workspaceId, name: 'Weekdays 9–5',
    days: JSON.stringify({ monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: false, sunday: false }),
    start_time: '09:00', end_time: '17:00', timezone: 'America/New_York',
  });
}
