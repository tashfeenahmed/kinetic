/**
 * Mail for the demo: every mailbox lives in this process. Messages between demo mailboxes are
 * delivered in memory and everything else is dropped, so a demo install can never email anyone.
 * It speaks the small part of IMAP the sync and warmup engines use, and hands them raw messages,
 * so the demo runs through the same parsing and routing as a real mailbox.
 */
import nodemailer from 'nodemailer';
import type { ImapFlow } from 'imapflow';
import type { Db, Row } from '../db/db.ts';
import type { MailGateway, OutgoingMessage, SendResult } from '../mail/gateway.ts';

interface Stored { uid: number; source: Buffer }

const bracket = (id: string) => `<${id.replace(/^<|>$/g, '')}>`;
const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });

export class DemoMail implements MailGateway {
  /** address -> folder -> messages, for every mailbox connected in the app. */
  private boxes = new Map<string, Map<string, Stored[]>>();
  // New on every start: the sync engine then drops its cursors for the previous, now empty, mailboxes.
  private readonly validity = Date.now();
  private nextUid = 1;
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  private isMailbox(email: string): boolean {
    return !!this.db.get('SELECT 1 FROM sender_emails WHERE lower(email) = ?', [email.trim().toLowerCase()]);
  }

  private folders(email: string): Map<string, Stored[]> {
    const key = email.trim().toLowerCase();
    let box = this.boxes.get(key);
    if (!box) this.boxes.set(key, (box = new Map([['INBOX', []], ['Junk', []]])));
    return box;
  }

  async send(_sender: Row, msg: OutgoingMessage): Promise<SendResult> {
    const { message } = await composer.sendMail({
      from: { name: msg.from.name, address: msg.from.email }, to: msg.to, cc: msg.cc || undefined,
      subject: msg.subject, text: msg.text, html: msg.html, messageId: bracket(msg.messageId),
      inReplyTo: msg.inReplyTo ? bracket(msg.inReplyTo) : undefined,
      references: msg.references?.length ? msg.references.map(bracket) : undefined,
      headers: msg.headers, attachments: msg.attachments,
    });
    const to = [msg.to, msg.cc, msg.bcc].filter(Boolean).join(',').match(/[^\s<>,;"]+@[^\s<>,;"]+/g) ?? [];
    for (const address of new Set(to)) this.deliver(address, message as Buffer);
    return { accepted: to, rejected: [], response: '250 Demo: kept on this computer' };
  }

  /** Puts a raw message in a demo mailbox; false when no demo mailbox has that address. */
  deliver(address: string, source: Buffer | string, folder: 'INBOX' | 'Junk' = 'INBOX'): boolean {
    if (!this.isMailbox(address)) return false;
    this.folders(address).get(folder)!.push({ uid: this.nextUid++, source: Buffer.from(source as Buffer) });
    return true;
  }

  /** Writes a message as an outside person (a lead answering) and delivers it. */
  async receive(message: Parameters<typeof composer.sendMail>[0] & { to: string }): Promise<boolean> {
    const { message: source } = await composer.sendMail(message);
    return this.deliver(message.to, source as Buffer);
  }

  async withImap<T>(sender: Row, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    return fn(this.client(this.folders(sender.email)) as unknown as ImapFlow);
  }

  async verify() {
    return { smtp: null, imap: null };
  }

  private client(box: Map<string, Stored[]>) {
    let open: Stored[] = [];
    const client = {
      mailbox: { uidValidity: this.validity, uidNext: this.nextUid },
      list: async () => [...box.keys()].map((path) => ({ path, specialUse: path === 'Junk' ? '\\Junk' : undefined })),
      getMailboxLock: async (path: string) => {
        open = box.get(path) ?? [];
        return { release() { /* nothing to unlock */ } };
      },
      search: async (q: { uid?: string }) => {
        const from = q.uid ? Number(q.uid.split(':')[0]) : 0;
        return open.filter((m) => m.uid >= from).map((m) => m.uid);
      },
      async *fetch(uids: number[]) {
        for (const m of open.filter((x) => uids.includes(x.uid))) yield m;
      },
      messageFlagsAdd: async () => true,
      mailboxCreate: async (path: string) => { if (!box.has(path)) box.set(path, []); },
      messageMove: async (uid: string, path: string) => {
        const i = open.findIndex((m) => m.uid === Number(uid));
        if (i < 0) return false;
        if (!box.has(path)) box.set(path, []);
        box.get(path)!.push(...open.splice(i, 1));
        return true;
      },
    };
    return client;
  }
}
