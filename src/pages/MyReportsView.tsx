import { useMemo, useState } from 'react';
import { CheckCircle2, Clock, Eye, PlusCircle, Search, ShieldCheck, XCircle } from 'lucide-react';
import {
  ItemReport,
  MatchRecord,
  REPORT_STATUSES,
  ReportStatus,
  UserProfile,
} from '../types/findly';
import { ItemPhoto } from '../components/common/ItemPhoto';
import { PaginationControls } from '../components/common/PaginationControls';
import { NavTab } from '../types/findly';

interface MyReportsViewProps {
  user: UserProfile;
  reports: ItemReport[];
  matches: MatchRecord[];
  onCloseReport: (reportId: string) => void;
  onNavigate: (tab: NavTab) => void;
  onOpenMatch: (matchId: string) => void;
}

export function MyReportsView({
  user,
  reports,
  matches,
  onCloseReport,
  onNavigate,
  onOpenMatch,
}: MyReportsViewProps) {
  const [statusFilter, setStatusFilter] = useState<'All' | ReportStatus>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const PAGE_SIZE = 6;

  const myReports = useMemo(
    () => reports.filter((r) => r.ownerId === user.uid),
    [reports, user.uid]
  );

  const filtered = useMemo(
    () =>
      myReports.filter((r) => {
        if (statusFilter !== 'All' && r.status !== statusFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          return (
            r.itemName.toLowerCase().includes(q) ||
            r.location.toLowerCase().includes(q) ||
            r.category.toLowerCase().includes(q)
          );
        }
        return true;
      }),
    [myReports, statusFilter, searchQuery]
  );

  const paginated = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  const findLinkedMatch = (reportId: string) =>
    matches.find(
      (m) =>
        (m.lostReportId === reportId || m.foundReportId === reportId) &&
        m.status !== 'Rejected'
    );

  const renderStatusIcon = (status: ReportStatus) => {
    if (status === 'Recovered') return <CheckCircle2 className="w-3.5 h-3.5 inline shrink-0" aria-hidden="true" />;
    if (status === 'Closed') return <XCircle className="w-3.5 h-3.5 inline shrink-0" aria-hidden="true" />;
    if (status === 'Verification Pending') return <Clock className="w-3.5 h-3.5 inline shrink-0" aria-hidden="true" />;
    return <ShieldCheck className="w-3.5 h-3.5 inline shrink-0" aria-hidden="true" />;
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">My Reports</h2>
            <p className="mt-1 text-sm text-slate-600">
              Track every lost and found submission through search, AI matching, verification, and handover.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search item or location..."
              aria-label="Search my reports"
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-[#1E3A8A]"
            />
          </div>
        </div>

        {/* Status Filter Bar */}
        <div
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit"
          role="group"
          aria-label="Filter reports by status"
        >
          {(['All', ...REPORT_STATUSES] as Array<'All' | ReportStatus>).map((st) => (
            <button
              key={st}
              type="button"
              aria-pressed={statusFilter === st}
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <p className="text-sm font-semibold text-slate-900">
            {myReports.length === 0
              ? 'You have not submitted any reports yet'
              : 'No reports match the selected filter'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Submit a lost or found report and Findly AI will monitor matches automatically.
          </p>
          <div className="mt-5 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('report-lost')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] rounded-lg cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Report Lost Item</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('report-found')}
              className="px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Report Found Item
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
          {paginated.map((rep) => {
            const linkedMatch = findLinkedMatch(rep.id);
            const isExpanded = expandedId === rep.id;
            const canClose = rep.status !== 'Recovered' && rep.status !== 'Closed';

            return (
              <div key={rep.id} className="p-5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <ItemPhoto
                    src={rep.imageUrl}
                    alt={rep.itemName}
                    category={rep.category}
                    className="w-24 h-18 rounded-lg border border-slate-200 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-slate-900">{rep.itemName}</h3>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap ${
                          rep.status === 'Recovered'
                            ? 'text-emerald-700'
                            : rep.status === 'Closed'
                              ? 'text-slate-500'
                              : rep.status === 'Verification Pending'
                                ? 'text-amber-700'
                                : 'text-[#1E3A8A]'
                        }`}
                      >
                        {renderStatusIcon(rep.status)}
                        <span>{rep.status}</span>
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">
                        {rep.type === 'lost' ? 'Lost Report' : 'Found Submission'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{rep.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{rep.location}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {rep.dateOccurred} {rep.timeOccurred}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-slate-600 line-clamp-2">{rep.description}</p>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedId(isExpanded ? null : rep.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isExpanded ? 'Hide Details' : 'Inspect'}</span>
                    </button>

                    {linkedMatch && (
                      <button
                        type="button"
                        onClick={() => onOpenMatch(linkedMatch.id)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        Open Match ({linkedMatch.overallScore}%)
                      </button>
                    )}

                    {canClose && (
                      <button
                        type="button"
                        onClick={() => onCloseReport(rep.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Close Report</span>
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-600">
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-900">Report Metadata</p>
                      <p>Distinguishing Features: {rep.distinguishingFeatures || 'None listed'}</p>
                      <p>Contact Preference: {rep.contactPreference.replace('_', ' ')}</p>
                      {rep.handoverLocation && <p>Safe Handover Desk: {rep.handoverLocation}</p>}
                    </div>
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-900">AI Extracted Signals</p>
                      <p>
                        Vision Summary:{' '}
                        {rep.aiVision?.summary || 'Pending image inspection'}
                      </p>
                      <p>
                        Keywords:{' '}
                        {rep.aiDescription?.keywords?.length
                          ? rep.aiDescription.keywords.slice(0, 8).join(', ')
                          : 'Indexed from description'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          </div>
          <PaginationControls
            currentPage={page}
            totalItems={filtered.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
            itemLabel="reports"
          />
        </div>
      )}
    </div>
  );
}
