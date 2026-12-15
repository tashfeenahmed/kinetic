import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { Button, Field, Input, Modal, Select, cx, useUi } from '../../components/ui.tsx';
import { AttachmentPicker, MarkdownEditor, parseEmails, useAttachments } from './shared.tsx';

interface RecipientStatus {
  email: string;
  status: string;
  lead_id: number | null;
  in_leads: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function ComposeModal({ open, onClose, defaultTo }: { open: boolean; onClose: () => void; defaultTo?: string }) {
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const senders = useQuery({ queryKey: ['sender-emails'], queryFn: () => api.get('/api/sender-emails').then((r) => r.data as { id: number; email: string; name: string; status: string }[]), enabled: open });
  const [form, setForm] = useState({ sender: '', to: '', cc: '', bcc: '', subject: '', body: '' });
  const [showCc, setShowCc] = useState(false);
  const [debouncedKey, setDebouncedKey] = useState('');
  const [verifiedInPlace, setVerifiedInPlace] = useState<string[]>([]);
  const att = useAttachments();

  useEffect(() => {
    if (open) { setForm((f) => ({ ...f, to: defaultTo ?? '', cc: '', bcc: '', subject: '', body: '' })); setShowCc(false); setVerifiedInPlace([]); att.clear(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultTo]);
  useEffect(() => {
    if (!form.sender && senders.data?.length) setForm((f) => ({ ...f, sender: String(senders.data!.find((s) => s.status === 'Connected')?.id ?? senders.data![0]!.id) }));
  }, [senders.data, form.sender]);

  const allRecipients = useMemo(
    () => [...new Set([...parseEmails(form.to), ...parseEmails(form.cc), ...parseEmails(form.bcc)].map((e) => e.toLowerCase()).filter((e) => EMAIL_RE.test(e)))],
    [form.to, form.cc, form.bcc],
  );
  const recipientsKey = allRecipients.join(',');

  useEffect(() => {
    if (!open) { setDebouncedKey(''); return; }
    const t = setTimeout(() => setDebouncedKey(recipientsKey), 250);
    return () => clearTimeout(t);
  }, [open, recipientsKey]);

  const debouncedEmails = useMemo(() => (debouncedKey ? debouncedKey.split(',') : []), [debouncedKey]);

  const recipientStatuses = useQuery({
    queryKey: ['compose-verification-status', debouncedKey],
    queryFn: () =>
      api.post('/api/leads/verification-status', { emails: debouncedEmails })
        .then((r) => (r.data.results ?? []) as RecipientStatus[]),
    enabled: open && debouncedEmails.length > 0,
  });

  const verifyNow = useMutation({
    mutationFn: (emails: string[]) =>
      api.post('/api/leads/verify-emails', { emails })
        .then((r) => r.data as { results: { email: string; status: string; verdict: string; reason?: string }[]; warnings?: string[] }),
    onSuccess: ({ results = [], warnings = [] }) => {
      qc.invalidateQueries({ queryKey: ['compose-verification-status'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
      if (warnings.length) toast(warnings[0]!, 'error');
      const verifiedEmails = results.filter((r) => r.verdict === 'valid').map((r) => r.email);
      if (verifiedEmails.length) setVerifiedInPlace((prev) => [...new Set([...prev, ...verifiedEmails])]);
      const valid = verifiedEmails.length;
      const invalid = results.filter((r) => r.verdict === 'invalid').length;
      const risky = results.filter((r) => r.verdict === 'risky' || r.verdict === 'catch_all').length;
      const unknown = results.filter((r) => r.verdict === 'unknown').length;
      if (warnings.length && valid === 0 && invalid === 0 && risky === 0) return;
      const parts = [
        valid && `${valid} verified`,
        invalid && `${invalid} invalid`,
        risky && `${risky} risky`,
        unknown && `${unknown} unconfirmed`,
      ].filter(Boolean).join(', ');
      toast(parts ? `Checked ${results.length}: ${parts}` : `Checked ${results.length} email(s)`, invalid ? 'error' : valid ? 'success' : 'info');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const send = useMutation({
    mutationFn: () => api.post('/api/replies/new', {
      sender_email_id: Number(form.sender), to_emails: parseEmails(form.to), cc_emails: parseEmails(form.cc), bcc_emails: parseEmails(form.bcc),
      subject: form.subject, message: form.body, attachments: att.payload(),
    }),
    onSuccess: () => { toast('Email sent'); qc.invalidateQueries({ queryKey: ['inbox'] }); onClose(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const ready = form.sender && parseEmails(form.to).length && form.subject.trim() && form.body.trim() && att.totalSize <= 15 * 1024 * 1024;

  const statuses = recipientStatuses.data ?? [];
  const bounced = statuses.filter((s) => s.status === 'bounced');
  const unverified = statuses.filter((s) => s.status === 'unverified' || s.status === 'unknown');
  const risky = statuses.filter((s) => s.status === 'risky');
  const flagged = [...bounced, ...unverified, ...risky];
  const justVerified = allRecipients.length > 0 && flagged.length === 0 && statuses.some((s) => s.status === 'verified' && verifiedInPlace.includes(s.email));

  const handleSend = async () => {
    let checkList = statuses;
    if (allRecipients.length > 0 && debouncedKey !== recipientsKey) {
      try {
        checkList = await api.post('/api/leads/verification-status', { emails: allRecipients }).then((r) => (r.data.results ?? []) as RecipientStatus[]);
      } catch { /* proceed with last known */ }
    }
    const toWarn = checkList.filter((s) => s.status !== 'verified' && s.status !== 'unsubscribed');
    if (toWarn.length > 0) {
      const hasBounced = toWarn.some((s) => s.status === 'bounced');
      const list = toWarn.slice(0, 3).map((s) => s.email).join(', ') + (toWarn.length > 3 ? ` (+${toWarn.length - 3} more)` : '');
      const ok = await confirm({
        title: hasBounced ? 'Send to an invalid / bounced email?' : 'Send to unverified email?',
        message: hasBounced
          ? `${list} previously failed verification or bounced. Sending anyway can hurt your mailbox health and domain deliverability.`
          : `${list} ${toWarn.length === 1 ? 'is not verified' : 'are not verified'}. Sending to unverified addresses can cause bounces and impact your sender reputation and deliverability.`,
        confirmLabel: 'Send anyway',
        danger: hasBounced,
      });
      if (!ok) return;
    }
    send.mutate();
  };

  return (
    <Modal open={open} onClose={onClose} title="New email" size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={send.isPending} disabled={!ready} onClick={handleSend}>Send</Button></>}>
      <div className="space-y-3 [--control:var(--canvas)]">
        <Field label="From">
          <Select value={form.sender} onChange={set('sender')}>
            {senders.data?.length === 0 && <option value="">Connect a sender email first</option>}
            {senders.data?.map((s) => <option key={s.id} value={s.id} disabled={s.status !== 'Connected'}>{s.name} &lt;{s.email}&gt;{s.status !== 'Connected' ? ` (${s.status})` : ''}</option>)}
          </Select>
        </Field>
        <Field label={<span className="flex items-center justify-between">To {!showCc && <button type="button" className="text-xs font-normal text-brand-600 hover:underline" onClick={() => setShowCc(true)}>Cc / Bcc</button>}</span>}>
          <Input value={form.to} onChange={set('to')} placeholder="name@company.com, other@company.com" autoFocus />
        </Field>
        {showCc && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Cc"><Input value={form.cc} onChange={set('cc')} /></Field>
            <Field label="Bcc"><Input value={form.bcc} onChange={set('bcc')} /></Field>
          </div>
        )}
        {justVerified && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
            <span>
              <b>Verified</b> — {allRecipients.join(', ')} {allRecipients.length === 1 ? 'is' : 'are'} deliverable and ready to send.
            </span>
          </div>
        )}
        {flagged.length > 0 && (
          <div className={cx(
            'flex flex-col gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between',
            bounced.length > 0 ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900',
          )}>
            <div className="flex items-start gap-2">
              <AlertTriangle className={cx('mt-0.5 size-4 shrink-0', bounced.length > 0 ? 'text-red-600' : 'text-amber-600')} />
              <div className="text-xs leading-relaxed">
                <div className="font-semibold">
                  {bounced.length > 0
                    ? `${bounced.length === 1 ? 'This email is invalid or previously bounced' : `${bounced.length} recipient emails are invalid or bounced`}`
                    : unverified.length > 0
                      ? `${unverified.length === 1 ? 'This email is not verified' : `${unverified.length} recipient emails are not verified`}`
                      : `${risky.length === 1 ? 'This email is marked risky' : `${risky.length} recipient emails are marked risky`}`}
                </div>
                <div>
                  Sending to {bounced.length > 0 ? 'invalid' : unverified.length > 0 ? 'unverified' : 'risky'} addresses ({flagged.slice(0, 2).map((s) => s.email).join(', ')}{flagged.length > 2 ? ` +${flagged.length - 2} more` : ''}) can cause bounces and hurt your sender reputation.
                </div>
              </div>
            </div>
            {(unverified.length > 0 || risky.length > 0) && (
              <Button
                size="sm"
                icon={<ShieldCheck className="size-3.5" />}
                loading={verifyNow.isPending}
                onClick={() => verifyNow.mutate([...unverified, ...risky].map((s) => s.email))}
              >
                Verify now
              </Button>
            )}
          </div>
        )}
        <Field label="Subject"><Input value={form.subject} onChange={set('subject')} /></Field>
        <Field label="Message" hint="Your mailbox signature is added automatically."><MarkdownEditor rows={9} value={form.body} onChange={(v) => setForm((f) => ({ ...f, body: v }))} /></Field>
        <AttachmentPicker att={att} />
      </div>
    </Modal>
  );
}
