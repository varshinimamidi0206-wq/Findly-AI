import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ItemReport, MatchRecord } from '../../types/findly';
import { ItemPhoto } from '../common/ItemPhoto';
import { PaginationControls } from '../common/PaginationControls';

interface ReportsModerationTableProps {
  reports: ItemReport[];
  onModerateReport: (reportId: string, action: 'clear_flag' | 'close' | 'delete') => void;
}

export function AdminReportsModerationTable({
  reports,
  onModerateReport,
}: ReportsModerationTableProps) {
  const [reportsPage, setReportsPage] = useState(1);
  const PAGE_SIZE = 8;

  const paginatedReports = useMemo(() => {
    const start = (reportsPage - 1) * PAGE_SIZE;
    return reports.slice(start, start + PAGE_SIZE);
  }, [reports, reportsPage]);

  return (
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
          pageSize={PAGE_SIZE}
          onPageChange={setReportsPage}
          itemLabel="reports"
        />
      </div>
    </section>
  );
}

interface AdminMatchesRecoveryTableProps {
  matches: MatchRecord[];
  reportById: Map<string, ItemReport>;
}

export function AdminMatchesRecoveryTable({
  matches,
  reportById,
}: AdminMatchesRecoveryTableProps) {
  return (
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
  );
}
