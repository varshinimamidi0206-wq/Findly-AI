import { useMemo, useState } from 'react';
import { AlertTriangle, Lock, ShieldAlert, Users } from 'lucide-react';
import {
  AdminMatchesRecoveryTable,
  AdminReportsModerationTable,
} from '../components/admin/AdminModerationTables';
import { AdminVerificationQueue } from '../components/admin/AdminVerificationQueue';
import { DEMO_USERS } from '../data/demoSeed';
import {
  ItemReport,
  MatchRecord,
  UserProfile,
  VerificationSession,
} from '../types/findly';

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

  const reportById = useMemo(() => new Map(reports.map((r) => [r.id, r])), [reports]);
  const reviewQueue = useMemo(
    () =>
      verifications.filter(
        (v) => v.status === 'Manual Review Required' || v.status === 'Pending Verification'
      ),
    [verifications]
  );
  const suspiciousReports = useMemo(
    () => reports.filter((r) => r.flaggedSuspicious),
    [reports]
  );
  const suspiciousMatches = useMemo(
    () => matches.filter((m) => m.flaggedSuspicious),
    [matches]
  );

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

  const knownUsers: UserProfile[] = currentUser.isDemoUser ? DEMO_USERS : [currentUser];

  return (
    <div className="space-y-6">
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

      {tab === 'verifications' && (
        <AdminVerificationQueue
          reviewQueue={reviewQueue}
          reportById={reportById}
          onApproveVerification={onApproveVerification}
          onRejectVerification={onRejectVerification}
        />
      )}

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

      {tab === 'reports' && (
        <AdminReportsModerationTable
          reports={reports}
          onModerateReport={onModerateReport}
        />
      )}

      {tab === 'matches' && (
        <AdminMatchesRecoveryTable matches={matches} reportById={reportById} />
      )}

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
