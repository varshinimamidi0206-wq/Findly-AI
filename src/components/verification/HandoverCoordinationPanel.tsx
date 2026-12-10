import React, { useState } from 'react';
import { CheckCircle2, MapPin } from 'lucide-react';
import { SAFE_HANDOVER_LOCATIONS } from '../../agents/locationTimeAgent';
import { confirmHandoverApi, proposeHandoverApi } from '../../services/api';
import { ItemReport, MatchRecord, UserProfile } from '../../types/findly';

interface HandoverCoordinationPanelProps {
  match: MatchRecord;
  foundReport: ItemReport | undefined;
  currentUser: UserProfile;
  onHandoverUpdated: (updatedMatch: MatchRecord, fullyRecovered: boolean) => void;
}

/**
 * Agent 7 UI: Safe campus handover desk scheduling and dual-party confirmation controls.
 */
export function HandoverCoordinationPanel({
  match,
  foundReport,
  currentUser,
  onHandoverUpdated,
}: HandoverCoordinationPanelProps) {
  const [handoverLoc, setHandoverLoc] = useState<string>(
    match.handoverLocation || foundReport?.handoverLocation || SAFE_HANDOVER_LOCATIONS[0]
  );
  const [handoverTime, setHandoverTime] = useState<string>(
    match.handoverTime || 'Tomorrow · 2:00 PM – 3:00 PM'
  );
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleProposeHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setHandoverBusy(true);
    try {
      const { match: updated } = await proposeHandoverApi({
        match: { ...match, status: match.status === 'Potential Match' ? 'Verified' : match.status },
        handoverLocation: handoverLoc,
        handoverTime,
        proposedByUid: currentUser.uid,
      });
      onHandoverUpdated(updated, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not schedule handover.');
    } finally {
      setHandoverBusy(false);
    }
  };

  const handleConfirmHandover = async (role: 'claimant' | 'finder') => {
    setError(null);
    setHandoverBusy(true);
    try {
      const { updatedMatch, fullyRecovered } = await confirmHandoverApi({
        match,
        role,
      });
      onHandoverUpdated(updatedMatch, fullyRecovered);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm handover.');
    } finally {
      setHandoverBusy(false);
    }
  };

  return (
    <div className="space-y-5 border-t border-slate-200 pt-5">
      <div>
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <MapPin className="w-4 h-4 text-[#1E3A8A]" aria-hidden="true" />
          <span>Agent 7: Safe Campus Handover Coordination</span>
        </h3>
        <p className="mt-1 text-xs text-slate-600">
          Propose a staffed campus location for handover. The item transitions to{' '}
          <strong className="font-semibold text-slate-800">Recovered</strong> only after both the claimant and finder confirm completion.
        </p>
      </div>

      {match.status !== 'Recovered' && (
        <form onSubmit={handleProposeHandover} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="handover-loc" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Safe Campus Handover Desk
            </label>
            <select
              id="handover-loc"
              value={handoverLoc}
              onChange={(e) => setHandoverLoc(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              {SAFE_HANDOVER_LOCATIONS.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="handover-time" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Proposed Time Window
            </label>
            <input
              id="handover-time"
              type="text"
              value={handoverTime}
              onChange={(e) => setHandoverTime(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            />
          </div>

          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={handoverBusy}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {handoverBusy ? 'Updating...' : 'Save Safe Handover Plan'}
            </button>
          </div>
        </form>
      )}

      {/* Dual-Party Recovery Confirmation */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
        <p className="text-xs font-semibold text-slate-900">
          Dual-Party Handover Confirmation
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-900">Claimant Receipt</p>
              <p className="text-[11px] text-slate-500">
                {match.claimantConfirmed ? 'Confirmed' : 'Awaiting confirmation'}
              </p>
            </div>
            {!match.claimantConfirmed && match.status !== 'Recovered' && (
              <button
                type="button"
                onClick={() => handleConfirmHandover('claimant')}
                disabled={handoverBusy}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] rounded-md cursor-pointer whitespace-nowrap"
              >
                Confirm Receipt
              </button>
            )}
            {match.claimantConfirmed && (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-900">Finder Handover</p>
              <p className="text-[11px] text-slate-500">
                {match.finderConfirmed ? 'Confirmed' : 'Awaiting confirmation'}
              </p>
            </div>
            {!match.finderConfirmed && match.status !== 'Recovered' && (
              <button
                type="button"
                onClick={() => handleConfirmHandover('finder')}
                disabled={handoverBusy}
                className="px-3 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap"
              >
                Confirm Handover
              </button>
            )}
            {match.finderConfirmed && (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
            )}
          </div>
        </div>

        {match.status === 'Recovered' && (
          <p className="text-xs font-semibold text-emerald-800 pt-1">
            Both parties have confirmed handover. This item is officially marked as Recovered.
          </p>
        )}
      </div>

      {error && (
        <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
          {error}
        </div>
      )}
    </div>
  );
}
