/**
 * Email assets: images people place in an email body and files they attach to sequence steps.
 * Images are served publicly (unguessable URL) because the recipient's mail client loads them;
 * attachments are private and only read when a message is sent.
 */
import type { FastifyInstance } from 'fastify';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import type { Row } from '../db/db.ts';
import { auth, canWrite, defineRoutes, HttpError, idParam, notFound, parse } from '../http.ts';
import { randomToken } from '../lib/crypto.ts';

const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export interface AssetRef { id: number; filename: string; size: number; content_type: string }

export const assetJson = (ctx: Ctx, a: Row) => ({
  id: a.id as number, kind: a.kind as string, filename: a.filename as string, size: a.size as number, content_type: a.content_type as string,
  url: a.kind === 'image' ? imageUrl(ctx, a) : null,
});

export const imageUrl = (ctx: Ctx, a: Row) => `${ctx.config.publicUrl}/img/${a.token}.${IMAGE_TYPES[a.content_type] ?? 'bin'}`;

/** Resolves attachment refs to the workspace's stored files, in the given order (unknown ids are dropped). */
export function resolveAttachments(ctx: Ctx, workspaceId: number, refs: { id: number }[]): AssetRef[] {
  if (!refs.length) return [];
  const rows = ctx.db.all(`SELECT * FROM email_assets WHERE workspace_id = ? AND kind = 'attachment' AND id IN (${refs.map(() => '?').join(',')})`, [workspaceId, ...refs.map((r) => r.id)]);
  const byId = new Map(rows.map((r) => [r.id as number, r]));
  return [...new Set(refs.map((r) => r.id))].map((id) => byId.get(id)).filter(Boolean)
    .map((r) => ({ id: r!.id, filename: r!.filename, size: r!.size, content_type: r!.content_type }));
}

/** A step's attachments as files ready to send, plus what to record on the sent row. */
export function stepFiles(ctx: Ctx, attachmentsJson: unknown) {
  let refs: AssetRef[] = [];
  try { refs = JSON.parse(String(attachmentsJson || '[]')); } catch { /* none */ }
  if (!refs.length) return [];
  const rows = ctx.db.all(`SELECT * FROM email_assets WHERE kind = 'attachment' AND id IN (${refs.map(() => '?').join(',')})`, refs.map((r) => r.id));
  return rows.filter((r) => existsSync(r.path)).map((r) => ({ filename: r.filename as string, content_type: r.content_type as string, size: r.size as number, path: r.path as string }));
}

export function assetRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;
  const r = defineRoutes(app, 'Email Assets');
  const dir = join(ctx.config.dataDir, 'email-assets');

  const uploadBody = z.object({
    kind: z.enum(['image', 'attachment']),
    filename: z.string().min(1).max(200),
    content_base64: z.string().min(1),
    content_type: z.string().max(200).optional(),
  });
  r.post('/api/email-assets', 'Upload an email image (returns a public URL to place in a body as ![alt](url)) or a file to attach to sequence steps (returns an id)', (req) => {
    const a = canWrite(req);
    const b = parse(uploadBody, req.body);
    const content = Buffer.from(b.content_base64, 'base64');
    const type = (b.content_type || 'application/octet-stream').toLowerCase().split(';')[0]!.trim();
    if (b.kind === 'image') {
      if (!IMAGE_TYPES[type] || !looksLikeImage(content, type)) throw new HttpError(422, { error: 'validation_error', message: 'Images must be PNG, JPEG, GIF or WebP.' });
      if (content.length > MAX_IMAGE_BYTES) throw new HttpError(422, { error: 'validation_error', message: 'Images are limited to 5 MB.' });
    } else if (content.length > MAX_ATTACHMENT_BYTES) {
      throw new HttpError(422, { error: 'validation_error', message: 'Attachments are limited to 10 MB each.' });
    }
    if (!content.length) throw new HttpError(422, { error: 'validation_error', message: 'The file is empty.' });
    mkdirSync(dir, { recursive: true });
    const token = randomToken(18).replace(/[^A-Za-z0-9_-]/g, '');
    const path = join(dir, `${token}${b.kind === 'image' ? `.${IMAGE_TYPES[type]}` : ''}`);
    writeFileSync(path, content);
    const id = db.insert('email_assets', { workspace_id: a.workspaceId, kind: b.kind, token, filename: b.filename, content_type: type, size: content.length, path });
    return { data: assetJson(ctx, db.get('SELECT * FROM email_assets WHERE id = ?', [id])!) };
  }, { body: uploadBody });

  r.get('/api/email-assets/:id/download', 'Download an uploaded email asset', (req, reply) => {
    const a = auth(req);
    const row = db.get('SELECT * FROM email_assets WHERE id = ? AND workspace_id = ?', [idParam(req), a.workspaceId]);
    if (!row || !existsSync(row.path)) throw notFound('file');
    const name = String(row.filename).replace(/[\r\n"\\]/g, '');
    reply.header('content-type', 'application/octet-stream');
    reply.header('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    reply.header('x-content-type-options', 'nosniff');
    return reply.send(createReadStream(row.path));
  });

  // Public: recipients' mail clients (and image proxies like Gmail's) load these.
  app.get('/img/:file', { config: { public: true } }, (req, reply) => {
    const m = /^([A-Za-z0-9_-]{8,64})\.(png|jpg|gif|webp)$/.exec((req.params as any).file ?? '');
    const row = m ? db.get(`SELECT * FROM email_assets WHERE token = ? AND kind = 'image'`, [m[1]]) : null;
    if (!row || !existsSync(row.path)) return reply.code(404).send({ error: 'not_found', message: 'Image not found' });
    reply.header('content-type', row.content_type);
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('content-security-policy', "default-src 'none'; sandbox");
    reply.header('cross-origin-resource-policy', 'cross-origin');
    return reply.send(createReadStream(row.path));
  });
}

/** Checks the file's magic bytes match the declared image type. */
function looksLikeImage(b: Buffer, type: string): boolean {
  if (type === 'image/png') return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (type === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8;
  if (type === 'image/gif') return b.subarray(0, 4).toString('latin1') === 'GIF8';
  if (type === 'image/webp') return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}
