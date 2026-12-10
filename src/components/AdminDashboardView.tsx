import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  ShieldAlert,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ItemReport,
  MatchRecord,
  UserProfile,
  VerificationSession,
} from '../types/findly';
import { DEMO_USERS } from '../data/demoSeed';
import { ItemPhoto } from './ItemPhoto';
import { PaginationControls } from './PaginationControls';

interface AdminDashboardViewProps {
  currentUser: UserProfile;
  reports: ItemReport[];
  matches: MatchRecord[];
  verifications: VerificationSession[];
  onApproveVerification: (verificationId: string, note: string) => Promise<void> | void;
  onRejectVerification: (verificationId: string, note: string) => Promise<void> | void;
  onModerateReport: (reportId: string, action: 'clear_flag' | 'close' | 'delete') => void;
}

type AdminTab = 'verifications' | 'suspicious' | 'reports' | 'matches' | 'users';

export function AdminDashboardView({
  currentUser,
  reports,
  matches,
  verifications,
  onApproveVerification,
  onRejectVerification,
  onModerateReport,
}: AdminDashboardViewProps) {
  const [tab, setTab] = useState<AdminTab>('verifications');
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [busyVerifId, setBusyVerifId] = useState<string | null>(null);
  const [reportsPage, setReportsPage] = useState(1);
  const REPORTS_PAGE_SIZE = 8;

  const paginatedReports = useMemo(() => {
    const start = (reportsPage - 1) * REPORTS_PAGE_SIZE;
    return reports.slice(start, start + REPORTS_PAGE_SIZE);
  }, [reports, reportsPage]);

  if (!currentUser.isAdmin) {
    return (
      <div className="max-w-xl bg-white border border-slate-200 rounded-xl p-8 text-center mx-auto my-8">
        <Lock className="w-8 h-8 text-slate-400 mx-auto mb-3" aria-hidden="true" />
        <h2 className="text-lg font-bold text-slate-900">Administrator Access Required</h2>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          Moderation, manual ownership verification review, and user governance are strictly restricted to authorized Campus Lost &amp; Found administrators.
        </p>
        <p className="mt-3 text-xs text-slate-500">
          In Demo Workspace Mode, you can switch to the Campus Admin persona from the Profile page to evaluate admin workflows.
        </p>
      </div>
    );
  }

  const reportById = new Map(reports.map((r) => [r.id, r]));
  const reviewQueue = verifications.filter(
    (v) => v.status === 'Manual Review Required' || v.status === 'Pending Verification'
  );
  const suspiciousReports = reports.filter((r) => r.flaggedSuspicious);
  const suspiciousMatches = matches.filter((m) => m.flaggedSuspicious);

  const knownUsers: UserProfile[] = currentUser.isDemoUser
    ? DEMO_USERS
    : [currentUser];

  return (
    <div className="space-y-6">
      {/* Admin Header & Summary Counts */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Campus Admin Operations</h2>
            <p className="mt-1 text-sm text-slate-600">
              Review escalated ownership claims, moderate suspicious submissions, and audit campus recovery outcomes.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-600">
            Authorized: <span className="font-semibold text-slate-900">{currentUser.email}</span>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-4 pt-5 border-t border-slate-100">
          <div>
            <p className="text-xs text-slate-500">Total Reports</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
              {reports.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Verification Review Queue</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700">
              {reviewQueue.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Suspicious Flags</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-700">
              {suspiciousReports.length + suspiciousMatches.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Recovered Items</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
              {matches.filter((m) => m.status === 'Recovered').length}
            </p>
          </div>
        </div>

        {/* Admin Section Tabs */}
        <div
          className="mt-5 flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit"
          role="group"
          aria-label="Administrator dashboard sections"
        >
          {(
            [
              { id: 'verifications', label: `Verification Queue (${reviewQueue.length})` },
              {
                id: 'suspicious',
                label: `Suspicious (${suspiciousReports.length + suspiciousMatches.length})`,
              },
              { id: 'reports', label: `All Reports (${reports.length})` },
              { id: 'matches', label: `Matches & Recovery (${matches.length})` },
              { id: 'users', label: `Users (${knownUsers.length})` },
            ] as Array<{ id: AdminTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === t.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab 1: Verification Queue */}
      {tab === 'verifications' && (
        <section className="space-y-4">
          {reviewQueue.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-slate-900">Verification queue is clear</p>
              <p className="text-xs text-slate-500 mt-1">
                No ownership verifications are awaiting manual administrator review.
              </p>
            </div>
          ) : (
            reviewQueue.map((verif) => {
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
            })
          )}
        </section>
      )}

      {/* Tab 2: Suspicious Submissions & Flagged Matches */}
      {tab === 'suspicious' && (
        <section className="space-y-4">
          {suspiciousReports.length === 0 && suspiciousMatches.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <ShieldAlert className="w-7 h-7 text-slate-300 mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-slate-900">No suspicious flags open</p>
              <p className="text-xs text-slate-500 mt-1">
                Flagged reports or suspicious claim attempts will appear here immediately.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {suspiciousMatches.map((m) => {
                const lost = reportById.get(m.lostReportId);
                return (
                  <div key={m.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-red-700 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Flagged Match · {m.overallScore}% score</span>
                      </p>
                      <p className="mt-1 text-sm font-bold text-slate-900">
                        {lost?.itemName || m.lostReportId}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        Reason: {m.suspiciousReason || 'User-reported suspicious activity'}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-500">{m.status}</span>
                  </div>
                );
              })}

              {suspiciousReports.map((r) => (
                <div key={r.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold text-red-700">Flagged Report ({r.type})</p>
                    <p className="mt-1 text-sm font-bold text-slate-900">{r.itemName}</p>
                    <p className="mt-1 text-xs text-slate-600">{r.suspiciousReason}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onModerateReport(r.id, 'clear_flag')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      Clear Flag
                    </button>
                    <button
                      type="button"
                      onClick={() => onModerateReport(r.id, 'delete')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
                    >
                      Remove Report
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 3: All Reports Moderation Table */}
      {tab === 'reports' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <caption className="sr-only">All campus lost and found reports for moderation</caption>
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th scope="col" className="py-3 px-4">Item</th>
                <th scope="col" className="py-3 px-4">Type</th>
                <th scope="col" className="py-3 px-4">Location</th>
                <th scope="col" className="py-3 px-4">Date</th>
                <th scope="col" className="py-3 px-4">Status</th>
                <th scope="col" className="py-3 px-4 text-right">Moderation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {paginatedReports.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3">
                      <ItemPhoto
                        src={r.imageUrl}
                        alt={r.itemName}
                        category={r.category}
                        className="w-10 h-8 rounded shrink-0"
                      />
                      <div>
                        <p className="font-semibold text-slate-900">{r.itemName}</p>
                        <p className="text-[11px] text-slate-500">
                          {r.category} · {r.ownerName}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-4 capitalize text-slate-700">{r.type}</td>
                  <td className="py-3 px-4 text-slate-600">{r.location}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                    {r.dateOccurred}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-800">{r.status}</td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                    {r.status !== 'Closed' && r.status !== 'Recovered' && (
                      <button
                        type="button"
                        onClick={() => onModerateReport(r.id, 'close')}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Close
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onModerateReport(r.id, 'delete')}
                      aria-label={`Remove report ${r.itemName}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 pb-4">
            <PaginationControls
              currentPage={reportsPage}
              totalItems={reports.length}
              pageSize={REPORTS_PAGE_SIZE}
              onPageChange={setReportsPage}
              itemLabel="reports"
            />
          </div>
        </section>
      )}

      {/* Tab 4: Matches & Recovery Tracking */}
      {tab === 'matches' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <caption className="sr-only">AI matches and dual-party recovery tracking</caption>
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th scope="col" className="py-3 px-4">Matched Pair</th>
                <th scope="col" className="py-3 px-4">Weighted Score</th>
                <th scope="col" className="py-3 px-4">Handover Desk</th>
                <th scope="col" className="py-3 px-4">Confirmations</th>
                <th scope="col" className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {matches.map((m) => {
                const lost = reportById.get(m.lostReportId);
                const found = reportById.get(m.foundReportId);
                return (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{lost?.itemName || m.lostReportId}</p>
                      <p className="text-[11px] text-slate-500">{found?.itemName || m.foundReportId}</p>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums font-semibold text-[#1E3A8A]">
                      {m.overallScore}% (I:{m.imageScore} D:{m.descriptionScore} L:{m.locationScore} T:{m.timeScore})
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {m.handoverLocation || 'Not scheduled'}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      Claimant: {m.claimantConfirmed ? 'Yes' : 'No'} · Finder: {m.finderConfirmed ? 'Yes' : 'No'}
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-800">{m.status}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {/* Tab 5: User Management */}
      {tab === 'users' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Users className="w-4 h-4 text-[#1E3A8A]" aria-hidden="true" />
            <span>Registered Campus Accounts</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {knownUsers.map((u) => (
              <li key={u.uid} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{u.displayName}</p>
                  <p className="text-slate-500">
                    {u.email} · {u.department}
                  </p>
                </div>
                <div className="flex items-center gap-3 font-mono text-slate-600">
                  <span>{u.isAdmin ? 'Administrator' : u.campusRole}</span>
                  <span aria-hidden="true">·</span>
                  <span>{u.emailVerified ? 'Verified' : 'Unverified'}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
