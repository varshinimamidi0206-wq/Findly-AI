import { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { ItemReport, VerificationSession } from '../../types/findly';

interface AdminVerificationQueueProps {
  reviewQueue: VerificationSession[];
  reportById: Map<string, ItemReport>;
  onApproveVerification: (verificationId: string, note: string) => Promise<void> | void;
  onRejectVerification: (verificationId: string, note: string) => Promise<void> | void;
}

/**
 * Escalated ownership claim review queue for authorized campus administrators.
 */
export function AdminVerificationQueue({
  reviewQueue,
  reportById,
  onApproveVerification,
  onRejectVerification,
}: AdminVerificationQueueProps) {
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [busyVerifId, setBusyVerifId] = useState<string | null>(null);

  if (reviewQueue.length === 0) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto mb-2" aria-hidden="true" />
        <p className="text-sm font-semibold text-slate-900">Verification queue is clear</p>
        <p className="text-xs text-slate-500 mt-1">
          No ownership verifications are awaiting manual administrator review.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      {reviewQueue.map((verif) => {
        const lost = reportById.get(verif.lostReportId);
        const found = reportById.get(verif.foundReportId);
        const noteValue = adminNotes[verif.id] ?? '';

        return (
          <article key={verif.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {lost?.itemName || found?.itemName || 'Matched Item'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Status: <span className="font-semibold text-amber-700">{verif.status}</span>
                  {typeof verif.consistencyScore === 'number' && (
                    <> · Agent 5 Alignment: <span className="font-mono">{verif.consistencyScore}%</span></>
                  )}
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">ID: {verif.id}</span>
            </div>

            {verif.evaluationSummary && (
              <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <strong className="font-semibold text-slate-900">Agent 5 Summary:</strong>{' '}
                {verif.evaluationSummary}
              </p>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-800">Claimant Submitted Answers</p>
              <ul className="space-y-2">
                {verif.questions.map((q, i) => (
                  <li key={q.id} className="text-xs bg-slate-50 rounded-lg p-3">
                    <p className="font-medium text-slate-700">Q{i + 1}: {q.prompt}</p>
                    <p className="mt-1 text-slate-900">
                      Answer: {verif.answers[i] || '(No response)'}
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <input
                type="text"
                value={noteValue}
                onChange={(e) =>
                  setAdminNotes((prev) => ({ ...prev, [verif.id]: e.target.value }))
                }
                placeholder="Add administrator verification note (optional)..."
                aria-label={`Moderator note for ${verif.id}`}
                className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyVerifId === verif.id}
                  onClick={async () => {
                    setBusyVerifId(verif.id);
                    try {
                      await onApproveVerification(
                        verif.id,
                        noteValue.trim() || 'Approved by campus administrator after review.'
                      );
                    } finally {
                      setBusyVerifId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{busyVerifId === verif.id ? 'Saving...' : 'Approve Ownership'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyVerifId === verif.id}
                  onClick={async () => {
                    setBusyVerifId(verif.id);
                    try {
                      await onRejectVerification(
                        verif.id,
                        noteValue.trim() || 'Rejected by campus administrator due to insufficient proof.'
                      );
                    } finally {
                      setBusyVerifId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Deny Claim</span>
                </button>
              </div>
            </div>
          </article>
        );
      })}
    </section>
  );
}
