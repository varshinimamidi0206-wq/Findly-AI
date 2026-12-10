import { ArrowRight, Bell, CheckCircle2, FileSearch, ShieldAlert } from 'lucide-react';
import {
  AgentStepTrace,
  ItemReport,
  MatchRecord,
  NotificationItem,
  VerificationSession,
} from '../types/findly';
import { ItemPhoto } from './ItemPhoto';

export type NavTab =
  | 'dashboard'
  | 'report-lost'
  | 'report-found'
  | 'matches'
  | 'my-reports'
  | 'notifications'
  | 'profile'
  | 'admin';

interface DashboardViewProps {
  reports: ItemReport[];
  matches: MatchRecord[];
  verifications: VerificationSession[];
  notifications: NotificationItem[];
  lastAgentTrace: AgentStepTrace[];
  onNavigate: (tab: NavTab) => void;
  onOpenMatchVerification: (matchId: string) => void;
}

export function DashboardView({
  reports,
  matches,
  verifications,
  notifications,
  lastAgentTrace,
  onNavigate,
  onOpenMatchVerification,
}: DashboardViewProps) {
  const totalLost = reports.filter((r) => r.type === 'lost').length;
  const totalFound = reports.filter((r) => r.type === 'found').length;
  const activeMatches = matches.filter(
    (m) => m.status !== 'Rejected' && m.status !== 'Recovered'
  ).length;
  const recoveredCount = matches.filter((m) => m.status === 'Recovered').length;

  const recentReports = [...reports]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);

  const pendingVerifications = verifications.filter(
    (v) => v.status === 'Pending Verification' || v.status === 'Manual Review Required'
  );

  const recentNotifications = notifications.slice(0, 4);
  const reportById = new Map(reports.map((r) => [r.id, r]));

  return (
    <div className="space-y-8">
      {/* KPI Metrics Row */}
      <section aria-label="Platform Overview Metrics">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Total Lost Items</p>
            <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {totalLost}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">Active &amp; historical campus reports</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Total Found Items</p>
            <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-slate-900">
              {totalFound}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">Logged with private finder traits</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Potential Matches</p>
            <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-[#1E3A8A]">
              {activeMatches}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">Ranked by 4-signal weighted engine</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Successfully Recovered</p>
            <p className="mt-2 text-3xl font-bold font-mono tabular-nums text-emerald-700">
              {recoveredCount}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">Dual-confirmed campus handovers</p>
          </div>
        </div>
      </section>

      {/* Main 2-Column Operational Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Recent Reports (2 cols) */}
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Recent Campus Reports</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Latest lost and found submissions analyzed by the multi-agent pipeline
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('my-reports')}
              className="text-xs font-semibold text-[#1E3A8A] hover:underline flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {recentReports.length === 0 ? (
            <div className="p-10 text-center">
              <FileSearch className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-800">No reports logged yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Submit a lost or found item report to activate automated AI matching.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('report-lost')}
                className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] rounded-lg cursor-pointer"
              >
                Report Lost Item
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentReports.map((report) => (
                <li
                  key={report.id}
                  className="px-6 py-4 flex items-center gap-4 hover:bg-slate-50/80 transition-colors"
                >
                  <ItemPhoto
                    src={report.imageUrl}
                    alt={report.itemName}
                    category={report.category}
                    className="w-16 h-12 rounded-lg shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {report.itemName}
                      </p>
                      <span
                        className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                          report.status === 'Recovered'
                            ? 'text-emerald-700'
                            : report.status === 'Potential Match Found' ||
                                report.status === 'Ready for Handover'
                              ? 'text-[#1E3A8A]'
                              : report.status === 'Verification Pending'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                        }`}
                      >
                        {report.status}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        {report.type === 'lost' ? 'Lost' : 'Found'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{report.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{report.location}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{report.dateOccurred}</span>
                      {report.isDemoData && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500">Sample record</span>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Right Rail: Pending Verifications & Notifications */}
        <div className="space-y-6">
          {/* Pending Verifications */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Pending Verification Requests
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {pendingVerifications.length} open
              </span>
            </div>

            {pendingVerifications.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span>All ownership verifications are up to date.</span>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {pendingVerifications.map((verif) => {
                  const lostRep = reportById.get(verif.lostReportId);
                  return (
                    <li key={verif.id} className="px-5 py-4">
                      <p className="text-sm font-semibold text-slate-900">
                        {lostRep?.itemName || 'Matched Campus Item'}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Status:{' '}
                        <span className="font-medium text-amber-700">{verif.status}</span>
                        {typeof verif.consistencyScore === 'number' && (
                          <>
                            {' '}
                            · Alignment{' '}
                            <span className="font-mono tabular-nums">
                              {verif.consistencyScore}%
                            </span>
                          </>
                        )}
                      </p>
                      <button
                        type="button"
                        onClick={() => onOpenMatchVerification(verif.matchId)}
                        className="mt-3 text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
                      >
                        Inspect verification details
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Notifications Feed */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Recent Notifications</h2>
              <button
                type="button"
                onClick={() => onNavigate('notifications')}
                className="text-xs font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
              >
                Open center
              </button>
            </div>

            {recentNotifications.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 flex items-center gap-2">
                <Bell className="w-4 h-4 text-slate-400" aria-hidden="true" />
                <span>No alerts yet.</span>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentNotifications.map((n) => (
                  <li key={n.id} className="px-5 py-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                      {!n.read && (
                        <span className="text-[11px] font-medium text-[#4F46E5] whitespace-nowrap">
                          Unread
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed line-clamp-2">
                      {n.message}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Multi-Agent Workflow Summary & Latest Pipeline Trace */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Coordinated 7-Agent Workflow
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Every submitted report flows through specialized vision, semantic, spatial-temporal, matching, verification, notification, and recovery agents.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="px-3.5 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Inspect AI Matches
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {[
            { num: '01', name: 'Image Intelligence', role: 'Gemini Vision extracts category, color, shape & visible brand without fabricating details.' },
            { num: '02', name: 'Description Analysis', role: 'Canonicalizes synonyms and extracts distinguishing item characteristics.' },
            { num: '03', name: 'Location & Time', role: 'Computes campus zone distance and checks chronological validity.' },
            { num: '04', name: 'Weighted Matching', role: 'Combines 35% image, 30% text, 20% location, 15% time with anti-image-only guard.' },
            { num: '05', name: 'Ownership Verification', role: 'Asks non-leaking questions from private finder traits; escalates doubts to staff.' },
            { num: '06', name: 'Notification Agent', role: 'Alerts owners and finders with read/unread tracking and zero secret leakage.' },
            { num: '07', name: 'Recovery Coordination', role: 'Schedules safe campus desk handovers and requires dual-party confirmation.' },
          ].map((agent) => (
            <div key={agent.num} className="pt-2">
              <p className="text-xs font-mono text-[#1E3A8A] font-semibold">Agent {agent.num}</p>
              <h3 className="mt-0.5 text-sm font-semibold text-slate-900">{agent.name}</h3>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">{agent.role}</p>
            </div>
          ))}
        </div>

        {lastAgentTrace.length > 0 && (
          <div className="mt-6 pt-5 border-t border-slate-200">
            <h3 className="text-xs font-semibold text-slate-700 mb-3 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#1E3A8A]" aria-hidden="true" />
              <span>Most Recent Orchestrator Execution Trace</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
              {lastAgentTrace.map((step) => (
                <div
                  key={`${step.agentNumber}-${step.agentName}`}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-3"
                >
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                    <span>Agent 0{step.agentNumber}</span>
                    <span className="tabular-nums">{step.durationMs}ms</span>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-slate-900">{step.agentName}</p>
                  <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">{step.summary}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
