import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  evaluateOwnershipVerification,
  startOwnershipVerification,
} from '../../services/api';
import {
  ItemReport,
  MatchRecord,
  RecoveryHistoryEvent,
  UserProfile,
  VerificationQuestion,
  VerificationSession,
} from '../../types/findly';
import { HandoverCoordinationPanel } from './HandoverCoordinationPanel';

interface VerificationModalProps {
  match: MatchRecord;
  lostReport: ItemReport | undefined;
  foundReport: ItemReport | undefined;
  existingVerification: VerificationSession | undefined;
  currentUser: UserProfile;
  onClose: () => void;
  onVerificationComplete: (
    session: VerificationSession,
    updatedMatchStatus: MatchRecord['status'],
    serverHistory?: RecoveryHistoryEvent[]
  ) => void;
  onHandoverUpdated: (updatedMatch: MatchRecord, fullyRecovered: boolean) => void;
}

export function VerificationModal({
  match,
  lostReport,
  foundReport,
  existingVerification,
  currentUser,
  onClose,
  onVerificationComplete,
  onHandoverUpdated,
}: VerificationModalProps) {
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [questions, setQuestions] = useState<VerificationQuestion[]>(
    existingVerification?.questions ?? []
  );
  const [answers, setAnswers] = useState<string[]>(
    existingVerification?.answers?.length ? existingVerification.answers : ['', '', '']
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<VerificationSession | undefined>(existingVerification);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  // Accessibility: Escape key dismissal, Tab focus trapping, and focus restoration
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const dialogEl = dialogRef.current;

    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    dialogEl?.querySelector<HTMLElement>(focusableSelector)?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'Tab' && dialogEl) {
        const focusables = Array.from(dialogEl.querySelectorAll<HTMLElement>(focusableSelector));
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [onClose]);

  const isReadyForHandover =
    match.status === 'Verified' ||
    match.status === 'Handover Scheduled' ||
    match.status === 'Recovered' ||
    session?.status === 'Verification Successful';

  useEffect(() => {
    if (existingVerification || isReadyForHandover || questions.length > 0) return;

    let cancelled = false;
    setLoadingQuestions(true);
    setError(null);

    startOwnershipVerification({
      foundReportId: match.foundReportId,
      itemName: foundReport?.itemName || lostReport?.itemName || 'Campus Item',
      category: foundReport?.category || lostReport?.category || 'Other',
      publicDescription: foundReport?.description || '',
    })
      .then((res) => {
        if (cancelled) return;
        setQuestions(res.questions);
        setAnswers(res.questions.map(() => ''));
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to generate verification questions.');
      })
      .finally(() => {
        if (!cancelled) setLoadingQuestions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [existingVerification, isReadyForHandover, match.foundReportId, foundReport, lostReport, questions.length]);

  const handleSubmitAnswers = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (answers.some((a) => a.trim().length < 2)) {
      setError('Please answer all verification questions as specifically as you can.');
      return;
    }

    setSubmitting(true);
    try {
      const evalResult = await evaluateOwnershipVerification({
        matchId: match.id,
        lostReportId: match.lostReportId,
        foundReportId: match.foundReportId,
        itemName: foundReport?.itemName || lostReport?.itemName || 'Campus Item',
        category: foundReport?.category || lostReport?.category || 'Other',
        questions,
        claimantAnswers: answers.map((a) => a.trim()),
      });

      const now = new Date().toISOString();
      const newSession: VerificationSession = {
        id: existingVerification?.id || `verif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        matchId: match.id,
        lostReportId: match.lostReportId,
        foundReportId: match.foundReportId,
        claimantId: currentUser.uid,
        finderId: match.foundOwnerId,
        status: evalResult.status,
        questions,
        answers: answers.map((a) => a.trim()),
        evaluationSummary: evalResult.evaluationSummary,
        consistencyScore: evalResult.consistencyScore,
        flaggedInconsistency: evalResult.flaggedInconsistency,
        requiresHumanReview: evalResult.requiresHumanReview,
        createdAt: existingVerification?.createdAt || now,
        updatedAt: now,
      };

      const nextMatchStatus: MatchRecord['status'] =
        evalResult.status === 'Verification Successful'
          ? 'Verified'
          : evalResult.status === 'Manual Review Required'
            ? 'Manual Review Required'
            : 'Verification Pending';

      setSession(newSession);
      onVerificationComplete(newSession, nextMatchStatus, evalResult.recoveryHistory);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification evaluation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="verification-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 sticky top-0 bg-white z-10">
          <div>
            <h2 id="verification-dialog-title" className="text-lg font-bold text-slate-900">
              {isReadyForHandover
                ? 'Safe Recovery & Handover Coordination'
                : 'Ownership Verification (Agent 5)'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {lostReport?.itemName || foundReport?.itemName} · Match Score {match.overallScore}%
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close verification dialog"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          <div className="flex items-start gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700">
            <Lock className="w-4 h-4 text-[#1E3A8A] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              Protected finder observations are stored strictly on the server and never exposed to claimants. AI evaluates answer alignment server-side and routes uncertain claims to campus administrators for human review.
            </p>
          </div>

          {session && (
            <div
              role="status"
              className={`rounded-xl p-4 border text-xs space-y-1.5 ${
                session.status === 'Verification Successful'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : session.status === 'Manual Review Required'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : session.status === 'Verification Failed'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold flex items-center gap-1.5 text-sm">
                  {session.status === 'Verification Successful' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                  ) : session.status === 'Manual Review Required' ? (
                    <Clock className="w-4 h-4 text-amber-700" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-red-700" aria-hidden="true" />
                  )}
                  <span>{session.status}</span>
                </p>
                {typeof session.consistencyScore === 'number' && (
                  <span className="font-mono tabular-nums font-semibold">
                    Alignment: {session.consistencyScore}%
                  </span>
                )}
              </div>
              {session.evaluationSummary && (
                <p className="leading-relaxed">{session.evaluationSummary}</p>
              )}
              {session.adminDecisionNote && (
                <p className="pt-1 font-medium">
                  Moderator note: {session.adminDecisionNote}
                </p>
              )}
            </div>
          )}

          {!isReadyForHandover && (
            <div>
              {loadingQuestions ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Agent 5 is generating non-leaking verification questions from protected item traits...
                </div>
              ) : (
                <form onSubmit={handleSubmitAnswers} className="space-y-4">
                  {questions.map((q, idx) => (
                    <div key={q.id}>
                      <label
                        htmlFor={`verif-q-${q.id}`}
                        className="block text-xs font-semibold text-slate-800 mb-1.5"
                      >
                        Question {idx + 1}: {q.prompt}
                      </label>
                      <textarea
                        id={`verif-q-${q.id}`}
                        rows={2}
                        value={answers[idx] ?? ''}
                        onChange={(e) => {
                          const next = [...answers];
                          next[idx] = e.target.value;
                          setAnswers(next);
                        }}
                        disabled={session?.status === 'Manual Review Required'}
                        placeholder="Provide specific details only the rightful owner would know..."
                        className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 disabled:bg-slate-50 focus:border-[#1E3A8A]"
                      />
                    </div>
                  ))}

                  {error && (
                    <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                      {error}
                    </div>
                  )}

                  {session?.status !== 'Manual Review Required' && (
                    <div className="pt-2 flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submitting || questions.length === 0}
                        className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {submitting
                            ? 'Evaluating securely...'
                            : session?.status === 'Verification Failed'
                              ? 'Retry Ownership Verification'
                              : 'Submit Answers for Verification'}
                        </span>
                      </button>
                    </div>
                  )}
                </form>
              )}
            </div>
          )}

          {isReadyForHandover && (
            <HandoverCoordinationPanel
              match={match}
              foundReport={foundReport}
              currentUser={currentUser}
              onHandoverUpdated={onHandoverUpdated}
            />
          )}
        </div>
      </div>
    </div>
  );
}
