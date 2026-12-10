import { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { MatchCard } from '../components/matches/MatchCard';
import { PaginationControls } from '../components/common/PaginationControls';
import {
  DEFAULT_MATCHING_WEIGHTS,
  ItemReport,
  MatchRecord,
  MatchStatus,
  VerificationSession,
} from '../types/findly';

interface MatchesViewProps {
  matches: MatchRecord[];
  reports: ItemReport[];
  verifications: VerificationSession[];
  onStartVerification: (match: MatchRecord) => void;
  onRejectMatch: (matchId: string) => void;
  onFlagSuspicious: (matchId: string, reason: string) => void;
}

type MatchFilter = 'all' | 'potential' | 'verification' | 'handover' | 'recovered' | 'flagged';

const PAGE_SIZE = 6;

const isArchivedStatus = (status: MatchStatus) =>
  status === 'Recovered' || status === 'Rejected';

export function MatchesView({
  matches,
  reports,
  verifications,
  onStartVerification,
  onRejectMatch,
  onFlagSuspicious,
}: MatchesViewProps) {
  const [filter, setFilter] = useState<MatchFilter>('all');
  const [page, setPage] = useState(1);
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [flaggingMatchId, setFlaggingMatchId] = useState<string | null>(null);
  const [flagReason, setFlagReason] = useState('');

  const reportById = useMemo(() => new Map(reports.map((r) => [r.id, r])), [reports]);
  const verifByMatchId = useMemo(
    () => new Map(verifications.map((v) => [v.matchId, v])),
    [verifications]
  );

  const filteredMatches = useMemo(
    () =>
      matches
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
        }),
    [matches, filter]
  );

  const paginatedMatches = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredMatches.slice(start, start + PAGE_SIZE);
  }, [filteredMatches, page]);

  const handleConfirmFlag = (matchId: string) => {
    if (flagReason.trim().length < 5) return;
    onFlagSuspicious(matchId, flagReason.trim());
    setFlaggingMatchId(null);
    setFlagReason('');
  };

  return (
    <div className="space-y-6">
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

        <div
          className="mt-5 flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit"
          role="group"
          aria-label="Filter matches by lifecycle status"
        >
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
              aria-pressed={filter === tab.id}
              onClick={() => {
                setFilter(tab.id);
                setPage(1);
              }}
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
          {paginatedMatches.map((match) => (
            <MatchCard
              key={match.id}
              match={match}
              lost={reportById.get(match.lostReportId)}
              found={reportById.get(match.foundReportId)}
              verification={verifByMatchId.get(match.id)}
              isExpanded={expandedMatchId === match.id}
              isFlagging={flaggingMatchId === match.id}
              flagReason={flagReason}
              onToggleExpand={() =>
                setExpandedMatchId(expandedMatchId === match.id ? null : match.id)
              }
              onToggleFlag={() =>
                setFlaggingMatchId(flaggingMatchId === match.id ? null : match.id)
              }
              onFlagReasonChange={setFlagReason}
              onConfirmFlag={() => handleConfirmFlag(match.id)}
              onCancelFlag={() => {
                setFlaggingMatchId(null);
                setFlagReason('');
              }}
              onStartVerification={() => onStartVerification(match)}
              onRejectMatch={() => onRejectMatch(match.id)}
            />
          ))}
          <PaginationControls
            currentPage={page}
            totalItems={filteredMatches.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
            itemLabel="matches"
          />
        </div>
      )}
    </div>
  );
}
