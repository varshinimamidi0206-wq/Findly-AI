import { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Eye,
  Flag,
  MapPin,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_MATCHING_WEIGHTS,
  ItemReport,
  MatchRecord,
  MatchStatus,
  VerificationSession,
} from '../types/findly';
import { ItemPhoto } from './ItemPhoto';

interface MatchesViewProps {
  matches: MatchRecord[];
  reports: ItemReport[];
  verifications: VerificationSession[];
  onStartVerification: (match: MatchRecord) => void;
  onRejectMatch: (matchId: string) => void;
  onFlagSuspicious: (matchId: string, reason: string) => void;
}

type MatchFilter = 'all' | 'potential' | 'verification' | 'handover' | 'recovered' | 'flagged';

export function MatchesView({
  matches,
  reports,
  verifications,
  onStartVerification,
  onRejectMatch,
  onFlagSuspicious,
}: MatchesViewProps) {
  const [filter, setFilter] = useState<MatchFilter>('all');
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [flaggingMatchId, setFlaggingMatchId] = useState<string | null>(null);
  const [flagReason, setFlagReason] = useState('');

  const reportById = new Map(reports.map((r) => [r.id, r]));
  const verifByMatchId = new Map(verifications.map((v) => [v.matchId, v]));

  const isArchivedStatus = (status: MatchStatus) =>
    status === 'Recovered' || status === 'Rejected';

  const filteredMatches = matches
    .filter((m) => {
      if (filter === 'all') return true;
      if (filter === 'potential') return m.status === 'Potential Match';
      if (filter === 'verification')
        return m.status === 'Verification Pending' || m.status === 'Manual Review Required';
      if (filter === 'handover')
        return m.status === 'Verified' || m.status === 'Handover Scheduled';
      if (filter === 'recovered') return m.status === 'Recovered';
      if (filter === 'flagged') return m.flaggedSuspicious || m.status === 'Rejected';
      return true;
    })
    .sort((a, b) => {
      const archiveDiff = Number(isArchivedStatus(a.status)) - Number(isArchivedStatus(b.status));
      if (archiveDiff !== 0) return archiveDiff;
      return b.overallScore - a.overallScore;
    });

  const statusTone = (status: MatchStatus) => {
    switch (status) {
      case 'Recovered':
        return 'text-emerald-700';
      case 'Verified':
      case 'Handover Scheduled':
        return 'text-[#1E3A8A]';
      case 'Manual Review Required':
      case 'Verification Pending':
        return 'text-amber-700';
      case 'Rejected':
        return 'text-red-700';
      default:
        return 'text-slate-700';
    }
  };

  const handleConfirmFlag = (matchId: string) => {
    if (flagReason.trim().length < 5) return;
    onFlagSuspicious(matchId, flagReason.trim());
    setFlaggingMatchId(null);
    setFlagReason('');
  };

  return (
    <div className="space-y-6">
      {/* Header & Configurable Weight Explanation */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">AI Matching Engine</h2>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              Candidate matches are ranked transparently using four weighted signals. Scores aid discovery only and never replace ownership verification.
            </p>
          </div>

          <div className="flex flex-wrap xl:flex-nowrap items-center gap-x-2.5 gap-y-1.5 text-xs text-slate-600 font-mono tabular-nums border-t lg:border-t-0 pt-3 lg:pt-0 border-slate-100 shrink-0 whitespace-nowrap">
            <span>Image {Math.round(DEFAULT_MATCHING_WEIGHTS.image * 100)}%</span>
            <span aria-hidden="true">·</span>
            <span>Description {Math.round(DEFAULT_MATCHING_WEIGHTS.description * 100)}%</span>
            <span aria-hidden="true">·</span>
            <span>Location {Math.round(DEFAULT_MATCHING_WEIGHTS.location * 100)}%</span>
            <span aria-hidden="true">·</span>
            <span>Time {Math.round(DEFAULT_MATCHING_WEIGHTS.time * 100)}%</span>
          </div>
        </div>

        {/* Interactive Filter Segmented Control */}
        <div className="mt-5 flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: `All (${matches.length})` },
              { id: 'potential', label: 'Potential' },
              { id: 'verification', label: 'Verification' },
              { id: 'handover', label: 'Handover' },
              { id: 'recovered', label: 'Recovered' },
              { id: 'flagged', label: 'Flagged / Rejected' },
            ] as Array<{ id: MatchFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Matches List */}
      {filteredMatches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto mb-3" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900">No matches in this filter</h3>
          <p className="mt-1 text-xs text-slate-500">
            Try switching to &ldquo;All&rdquo; or submit a new lost or found report to run the matching agents.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredMatches.map((match) => {
            const lost = reportById.get(match.lostReportId);
            const found = reportById.get(match.foundReportId);
            const verif = verifByMatchId.get(match.id);
            const isExpanded = expandedMatchId === match.id;
            const isFlagging = flaggingMatchId === match.id;

            return (
              <article
                key={match.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                {/* Top Summary Row */}
                <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {lost?.itemName || 'Lost Item'}{' '}
                      <span className="font-normal text-slate-400 mx-1">/</span>{' '}
                      {found?.itemName || 'Found Item'}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span>{lost?.category || found?.category || 'Item'}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${statusTone(match.status)}`}>
                        {match.status}
                      </span>
                      {verif && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Verification: {verif.status}</span>
                        </>
                      )}
                      {match.flaggedSuspicious && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-red-700 font-semibold">Flagged for moderation</span>
                        </>
                      )}
                      {match.isDemoData && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-400">Sample match</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <p className="text-xs text-slate-500">Overall Match Score</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-[#1E3A8A]">
                      {match.overallScore}%
                    </p>
                  </div>
                </div>

                {/* Side-by-Side Comparison + 4-Signal Score Breakdown */}
                <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Side-by-side images & metadata (7 cols) */}
                  <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900">Lost Item Report</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {lost?.dateOccurred} · {lost?.timeOccurred}
                        </span>
                      </div>
                      <ItemPhoto
                        src={lost?.imageUrl}
                        alt={`Lost: ${lost?.itemName || 'Item'}`}
                        category={lost?.category}
                        className="w-full h-44 rounded-lg border border-slate-200"
                      />
                      <div className="text-xs text-slate-600 space-y-1">
                        <p className="flex items-center gap-1.5 text-slate-800 font-medium">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          <span className="truncate">{lost?.location || 'Unknown'}</span>
                        </p>
                        <p className="line-clamp-2 text-slate-500">{lost?.description}</p>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900">Found Item Submission</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {found?.dateOccurred} · {found?.timeOccurred}
                        </span>
                      </div>
                      <ItemPhoto
                        src={found?.imageUrl}
                        alt={`Found: ${found?.itemName || 'Item'}`}
                        category={found?.category}
                        className="w-full h-44 rounded-lg border border-slate-200"
                      />
                      <div className="text-xs text-slate-600 space-y-1">
                        <p className="flex items-center gap-1.5 text-slate-800 font-medium">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          <span className="truncate">{found?.location || 'Unknown'}</span>
                        </p>
                        <p className="line-clamp-2 text-slate-500">{found?.description}</p>
                      </div>
                    </div>
                  </div>

                  {/* Weighted Breakdown & Agent Explanation (5 cols) */}
                  <div className="lg:col-span-5 flex flex-col justify-between space-y-4">
                    <div className="space-y-3">
                      <h4 className="text-xs font-semibold text-slate-700">
                        Transparent Signal Breakdown
                      </h4>

                      {(
                        [
                          { label: 'Image Similarity (35%)', value: match.imageScore },
                          { label: 'Description Similarity (30%)', value: match.descriptionScore },
                          { label: 'Location Proximity (20%)', value: match.locationScore },
                          { label: 'Time Proximity (15%)', value: match.timeScore },
                        ] as const
                      ).map((bar) => (
                        <div key={bar.label}>
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="text-slate-600">{bar.label}</span>
                            <span className="font-mono font-semibold tabular-nums text-slate-900">
                              {bar.value}%
                            </span>
                          </div>
                          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#1E3A8A] rounded-full transition-all duration-300"
                              style={{ width: `${bar.value}%` }}
                            />
                          </div>
                        </div>
                      ))}

                      <p className="pt-2 text-xs text-slate-600 leading-relaxed">
                        {match.explanation}
                      </p>

                      {match.cautionFlags.length > 0 && (
                        <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{match.cautionFlags.join(' ')}</span>
                        </div>
                      )}
                    </div>

                    {match.handoverLocation && (
                      <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                        <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-[#1E3A8A]" aria-hidden="true" />
                          <span>Handover Plan</span>
                        </p>
                        <p>Location: {match.handoverLocation}</p>
                        {match.handoverTime && <p>Window: {match.handoverTime}</p>}
                        <p className="text-slate-500">
                          Claimant confirmed: {match.claimantConfirmed ? 'Yes' : 'Pending'} · Finder confirmed:{' '}
                          {match.finderConfirmed ? 'Yes' : 'Pending'}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Expanded Factor Details */}
                {isExpanded && (
                  <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 text-xs text-slate-700 space-y-2">
                    <p className="font-semibold text-slate-900">Agent Reasoning Log</p>
                    <ul className="list-disc pl-5 space-y-1">
                      {match.contributingFactors.map((factor, i) => (
                        <li key={i}>{factor}</li>
                      ))}
                    </ul>
                    {found?.handoverLocation && (
                      <p className="pt-1 text-slate-600">
                        Finder suggested safe desk: <span className="font-medium text-slate-900">{found.handoverLocation}</span>
                      </p>
                    )}
                  </div>
                )}

                {/* Suspicious Flag Form */}
                {isFlagging && (
                  <div className="px-6 py-4 bg-red-50/70 border-t border-red-200 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                    <input
                      type="text"
                      value={flagReason}
                      onChange={(e) => setFlagReason(e.target.value)}
                      placeholder="Describe why this match or submission appears suspicious..."
                      aria-label="Reason for reporting suspicious activity"
                      className="flex-1 px-3 py-2 text-xs bg-white border border-red-300 rounded-lg text-slate-900"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleConfirmFlag(match.id)}
                        disabled={flagReason.trim().length < 5}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        Submit Security Flag
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFlaggingMatchId(null);
                          setFlagReason('');
                        }}
                        className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Action Footer */}
                <div className="px-6 py-3.5 bg-slate-50/50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setExpandedMatchId(isExpanded ? null : match.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isExpanded ? 'Hide Details' : 'View Match'}</span>
                    </button>

                    {match.status !== 'Rejected' && match.status !== 'Recovered' && (
                      <button
                        type="button"
                        onClick={() => onStartVerification(match)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {match.status === 'Verified' || match.status === 'Handover Scheduled'
                            ? 'Coordinate Handover'
                            : verif
                              ? 'Review Ownership Verification'
                              : 'Start Ownership Verification'}
                        </span>
                      </button>
                    )}

                    {match.status === 'Recovered' && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800">
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                        <span>Recovered &amp; Confirmed</span>
                      </span>
                    )}
                  </div>

                  {match.status !== 'Recovered' && match.status !== 'Rejected' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onRejectMatch(match.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reject Match</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setFlaggingMatchId(isFlagging ? null : match.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-amber-800 hover:bg-amber-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Report Suspicious Activity</span>
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
