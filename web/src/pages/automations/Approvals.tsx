import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCheck, ExternalLink, Lock, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { fmtRelative } from '../../lib/format.ts';
import { Alert, Button, EmptyState, Loading, Select, Textarea, useUi } from '../../components/ui.tsx';
import { StatusBadge } from './shared.tsx';

interface Approval {
  id: number; job_id: number | null; job_name: string | null; kind: string;
  target: { postUrl?: string; authorName?: string; authorUrl?: string }; context: string | null; draft: string; status: string; created_at: string;
}

/** AI-drafted comments waiting for a human decision before the extension posts them. */
export function Approvals() {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const [status, setStatus] = useState('pending');
  const list = useQuery({
    queryKey: ['automations', 'approvals', status],
    queryFn: () => api.get<{ data: Approval[] }>('/api/automations/approvals', { status }).then((r) => r.data),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label="Approval status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
          {['pending', 'approved', 'posted', 'rejected', 'failed'].map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <span className="text-[13px] text-slate-500">Nothing is posted until you approve it.</span>
      </div>

      {list.isLoading ? (
        <Loading label="Loading approvals…" />
      ) : list.isError ? (
        <Alert
          tone="red"
          title="Could not load approvals"
          action={<Button size="sm" onClick={() => void list.refetch()}>Retry</Button>}
        >
          {errorMessage(list.error)}
        </Alert>
      ) : !list.data?.length ? (
        <div className="rounded-[23px] bg-white">
          <EmptyState
            icon={<ClipboardCheck className="size-5" />}
            title={status === 'pending' ? 'Nothing waiting for approval' : `No ${status} drafts`}
            description="Requests for a manual review — such as LinkedIn AI Post Responder comment drafts — appear here."
          />
        </div>
      ) : (
        <div className="space-y-4">{list.data.map((a) => <ApprovalCard key={a.id} a={a} isViewer={isViewer} />)}</div>
      )}
    </div>
  );
}

function ApprovalCard({ a, isViewer }: { a: Approval; isViewer: boolean }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const [text, setText] = useState(a.draft);
  const decide = useMutation({
    mutationFn: (d: 'approve' | 'reject') => api.post(`/api/automations/approvals/${a.id}/${d}`, d === 'approve' ? { text } : {}),
    onSuccess: (_r, d) => { toast(d === 'approve' ? 'Approved — the extension will post it' : 'Rejected'); void qc.invalidateQueries({ queryKey: ['automations'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const pending = a.status === 'pending';

  return (
    <div className="rounded-[23px] bg-white p-5 text-[13.5px] sm:p-6">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-900">{a.target.authorName ?? 'Post'}</span>
        {a.target.postUrl && (
          <a href={a.target.postUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-[#354fe7] hover:underline">
            Open post <ExternalLink className="size-3" />
          </a>
        )}
        <span className="text-[12.5px] text-slate-400">· {a.job_name ?? 'AI post responder'} · {fmtRelative(a.created_at)}</span>
        <span className="ml-auto"><StatusBadge status={a.status} /></span>
      </div>

      {a.context && (
        <blockquote className="mb-3.5 line-clamp-4 rounded-[13px] bg-[#f2f3f5] px-4 py-3 text-[13px] leading-relaxed text-slate-600">
          {a.context}
        </blockquote>
      )}

      {pending && !isViewer ? (
        <>
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label="Draft comment" />
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button size="sm" icon={<X className="size-3.5" />} loading={decide.isPending && decide.variables === 'reject'} onClick={() => decide.mutate('reject')}>Reject</Button>
            <Button size="sm" variant="primary" icon={<Check className="size-3.5" />} disabled={!text.trim()} loading={decide.isPending && decide.variables === 'approve'} onClick={() => decide.mutate('approve')}>Approve &amp; post</Button>
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <div className="whitespace-pre-wrap rounded-[13px] bg-[#f2f3f5] px-4 py-3 text-slate-800">{a.draft}</div>
          {pending && isViewer && (
            <div className="inline-flex items-center gap-1.5 text-[12px] text-slate-500">
              <Lock className="size-3.5 text-amber-600" />
              Read-only access — ask an Editor or Admin to approve or reject drafts.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
