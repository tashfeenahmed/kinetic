import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Play, Rocket, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { fmtNumber } from '../../lib/format.ts';
import { Alert, Button, Modal, cx, useUi } from '../../components/ui.tsx';
import type { Campaign } from './types.ts';
import { ReadOnlyNotice, useCampaignPermissions } from './permissions.tsx';

export interface LeadVerificationSummary {
  total: number;
  verified: number;
  unverified: number;
  risky: number;
}

export interface LaunchCheckData {
  problems: string[];
  warnings: string[];
  lead_verification?: LeadVerificationSummary;
}

interface VerifySummary {
  checked: number;
  verified: number;
  invalid: number;
  risky: number;
  unknown: number;
  skipped: number;
  warnings?: string[];
}

export function LaunchVerificationModal({
  campaign,
  mode,
  counts,
  open,
  onClose,
  onProceed,
}: {
  campaign: Campaign;
  mode: 'launch' | 'resume';
  counts: LeadVerificationSummary;
  open: boolean;
  onClose: () => void;
  onProceed: () => Promise<void> | void;
}) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const { isViewer } = useCampaignPermissions();
  const [current, setCurrent] = useState<LeadVerificationSummary>(counts);
  const [verifySummary, setVerifySummary] = useState<VerifySummary | null>(null);
  const [proceeding, setProceeding] = useState(false);

  useEffect(() => {
    if (open) {
      setCurrent(counts);
      setVerifySummary(null);
      setProceeding(false);
    }
  }, [open, counts]);

  const verify = useMutation({
    mutationFn: async () => {
      const res = await api
        .post(`/api/campaigns/${campaign.id}/leads/verify`, { mode: 'unverified' })
        .then((r) => r.data as VerifySummary);
      const refreshed = await api
        .get(`/api/campaigns/${campaign.id}/launch-check`)
        .then((r) => r.data as LaunchCheckData);
      return { res, refreshed };
    },
    onSuccess: ({ res, refreshed }) => {
      setVerifySummary(res);
      if (refreshed.lead_verification) setCurrent(refreshed.lead_verification);
      qc.invalidateQueries({ queryKey: ['campaign', campaign.id] });
      qc.invalidateQueries({ queryKey: ['campaigns'] });
      if (res.warnings?.length) toast(res.warnings[0]!, 'error');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const stillUnverified = current.unverified > 0;
  const stillRisky = current.risky > 0;
  const allClean = !stillUnverified && !stillRisky && current.total > 0;
  const noSendableLeft = current.total === 0;

  const actionVerb = mode === 'launch' ? 'Launch' : campaign.status === 'completed' ? 'Reactivate' : 'Resume';
  const proceedLabel = allClean ? `${actionVerb} campaign` : `${actionVerb} anyway`;

  const handleProceed = async () => {
    setProceeding(true);
    try {
      await onProceed();
      onClose();
    } finally {
      setProceeding(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={allClean ? 'Leads verified — ready to send' : 'Unverified emails in this campaign'}
      description={`Campaign: ${campaign.name}`}
      size="md"
      footer={
        isViewer ? (
          <>
            <ReadOnlyNotice action="verify leads or launch campaigns" className="mr-auto" />
            <Button onClick={onClose}>Close</Button>
          </>
        ) : (
          <>
            <Button onClick={onClose} disabled={verify.isPending || proceeding}>Cancel</Button>
            {stillUnverified && (
              <Button
                variant="primary"
                icon={<ShieldCheck className="size-4" />}
                loading={verify.isPending}
                disabled={proceeding}
                onClick={() => verify.mutate()}
              >
                Verify leads first
              </Button>
            )}
            <Button
              variant={allClean ? 'primary' : 'secondary'}
              icon={mode === 'launch' ? <Rocket className="size-4" /> : <Play className="size-4" />}
              loading={proceeding}
              disabled={verify.isPending || noSendableLeft}
              onClick={handleProceed}
            >
              {proceedLabel}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {noSendableLeft ? (
          <Alert tone="red" title="No sendable leads remaining">
            All pending leads in this campaign were invalid and have been stopped. Add verified leads before launching.
          </Alert>
        ) : allClean ? (
          <Alert tone="green" title="All sendable leads are verified">
            Every active lead in this campaign has been verified and is safe to send.
          </Alert>
        ) : (
          <Alert
            tone="yellow"
            title={
              stillUnverified
                ? `${fmtNumber(current.unverified)} of ${fmtNumber(current.total)} ${current.total === 1 ? 'lead is' : 'leads are'} not verified`
                : `${fmtNumber(current.risky)} ${current.risky === 1 ? 'lead is' : 'leads are'} marked risky`
            }
          >
            <p className="mt-1">
              {stillUnverified
                ? 'Sending to unverified email addresses increases hard bounces and can damage your mailbox health, domain reputation, and inbox placement.'
                : 'Risky addresses (catch-all domains or role-based inboxes like info@) bounce more frequently and can impact your deliverability.'}
            </p>
            {stillUnverified && stillRisky && (
              <p className="mt-1">
                In addition, <b>{fmtNumber(current.risky)}</b> {current.risky === 1 ? 'lead is' : 'leads are'} marked risky.
              </p>
            )}
          </Alert>
        )}

        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <div className="text-xs text-slate-500">Verified</div>
            <div className={cx('mt-0.5 flex items-center gap-1.5 text-lg font-semibold tabular-nums', current.verified > 0 ? 'text-emerald-700' : 'text-slate-700')}>
              {current.verified > 0 && <CheckCircle2 className="size-4 text-emerald-600" />}
              {fmtNumber(current.verified)}
            </div>
          </div>
          <div className={cx('rounded-xl border px-3.5 py-2.5', stillUnverified ? 'border-amber-200 bg-amber-50/70' : 'border-slate-200 bg-slate-50')}>
            <div className="text-xs text-slate-500">Not verified</div>
            <div className={cx('mt-0.5 flex items-center gap-1.5 text-lg font-semibold tabular-nums', stillUnverified ? 'text-amber-800' : 'text-slate-700')}>
              {stillUnverified && <AlertTriangle className="size-4 text-amber-600" />}
              {fmtNumber(current.unverified)}
            </div>
          </div>
          <div className={cx('rounded-xl border px-3.5 py-2.5', stillRisky ? 'border-amber-200 bg-amber-50/70' : 'border-slate-200 bg-slate-50')}>
            <div className="text-xs text-slate-500">Risky</div>
            <div className={cx('mt-0.5 text-lg font-semibold tabular-nums', stillRisky ? 'text-amber-800' : 'text-slate-700')}>
              {fmtNumber(current.risky)}
            </div>
          </div>
        </div>

        {verifySummary && (
          <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-600">
            <span className="font-medium text-slate-800">Verification finished:</span>{' '}
            checked {fmtNumber(verifySummary.checked)} —{' '}
            {[
              verifySummary.verified && `${fmtNumber(verifySummary.verified)} verified`,
              verifySummary.invalid && `${fmtNumber(verifySummary.invalid)} invalid (stopped)`,
              verifySummary.risky && `${fmtNumber(verifySummary.risky)} risky`,
              verifySummary.unknown && `${fmtNumber(verifySummary.unknown)} unconfirmed`,
            ].filter(Boolean).join(', ') || 'no changes'}.
          </div>
        )}

        {!allClean && !noSendableLeft && (
          <p className="text-xs text-slate-500">
            This is a non-blocking warning — Kinetic does not verify leads automatically before sending. Click <b>Verify leads first</b> to check and stop invalid addresses, or choose <b>{proceedLabel}</b> to send as-is.
          </p>
        )}
      </div>
    </Modal>
  );
}
