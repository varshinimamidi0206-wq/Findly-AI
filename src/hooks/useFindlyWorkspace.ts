import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AgentStepTrace,
  ItemReport,
  MatchRecord,
  NotificationItem,
  RecoveryHistoryEvent,
  SystemIntegrationStatus,
  UserProfile,
  VerificationSession,
} from '../types/findly';
import {
  DEMO_USERS,
  INITIAL_DEMO_MATCHES,
  INITIAL_DEMO_NOTIFICATIONS,
  INITIAL_DEMO_REPORTS,
  INITIAL_DEMO_VERIFICATIONS,
} from '../data/demoSeed';
import {
  auth,
  fetchCampusReportsFromFirestore,
  logoutFirebase,
  mapFirebaseUserToProfile,
  markNotificationReadInFirestore,
  syncUserProfileToFirestore,
} from '../services/firebase';
import {
  fetchSystemStatus,
  setApiAuthUser,
  submitAdminVerificationDecisionApi,
} from '../services/api';
import {
  buildAgentNotification,
  buildHandoverNotifications,
  buildVerificationNotifications,
  deduplicateNotifications,
} from '../agents/recoveryCoordination';

export interface ProcessedReportPayload {
  report: ItemReport;
  matches: MatchRecord[];
  notifications: NotificationItem[];
  trace: AgentStepTrace[];
}

/**
 * Central state & domain workflow hook for the Findly AI workspace.
 * Keeps React view components focused on presentation and accessibility.
 */
export function useFindlyWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemIntegrationStatus | null>(null);

  const [reports, setReports] = useState<ItemReport[]>(INITIAL_DEMO_REPORTS);
  const [matches, setMatches] = useState<MatchRecord[]>(INITIAL_DEMO_MATCHES);
  const [verifications, setVerifications] = useState<VerificationSession[]>(
    INITIAL_DEMO_VERIFICATIONS
  );
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    INITIAL_DEMO_NOTIFICATIONS
  );
  const [lastAgentTrace, setLastAgentTrace] = useState<AgentStepTrace[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Synchronize API auth headers whenever user session or demo persona changes
  useEffect(() => {
    setApiAuthUser(currentUser);
  }, [currentUser]);

  // Load real server-side integration status
  useEffect(() => {
    fetchSystemStatus()
      .then(setSystemStatus)
      .catch(() => setSystemStatus(null));
  }, []);

  // Subscribe to Firebase Auth & handle ?autostart=1 for immediate demo inspection
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    if (!auth) {
      if (autostart) setCurrentUser(DEMO_USERS[0]);
      setAuthReady(true);
      return;
    }

    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser) {
        const profile = mapFirebaseUserToProfile(fbUser);
        setCurrentUser(profile);
        void syncUserProfileToFirestore(profile);
        fetchCampusReportsFromFirestore()
          .then((liveReports) => {
            if (liveReports.length > 0) {
              setReports((prev) => {
                const liveIds = new Set(liveReports.map((r) => r.id));
                return [...liveReports, ...prev.filter((p) => !liveIds.has(p.id))];
              });
            }
          })
          .catch(() => {
            // Live collection may be empty on first run; handled gracefully
          });
      } else if (autostart) {
        setCurrentUser((prev) => prev ?? DEMO_USERS[0]);
      }
      setAuthReady(true);
    });

    return unsub;
  }, []);

  const userNotifications = useMemo(() => {
    if (!currentUser) return [];
    if (currentUser.isAdmin) return notifications;
    return notifications.filter((n) => n.userId === currentUser.uid);
  }, [notifications, currentUser]);

  const unreadCount = useMemo(
    () => userNotifications.filter((n) => !n.read).length,
    [userNotifications]
  );

  const handleReportProcessed = useCallback(
    (payload: ProcessedReportPayload) => {
      setReports((prev) => [payload.report, ...prev]);
      if (payload.matches.length > 0) {
        setMatches((prev) => [...payload.matches, ...prev]);
      }
      if (payload.notifications.length > 0) {
        setNotifications((prev) => [
          ...deduplicateNotifications(payload.notifications, prev),
          ...prev,
        ]);
      }
      setLastAgentTrace(payload.trace);
      showToast(
        payload.matches.length > 0
          ? `Report analyzed: ${payload.matches.length} potential match(es) identified.`
          : 'Report submitted and indexed by Findly AI agents.'
      );
    },
    [showToast]
  );

  const handleVerificationComplete = useCallback(
    (
      session: VerificationSession,
      updatedMatchStatus: MatchRecord['status'],
      serverHistory?: RecoveryHistoryEvent[]
    ) => {
      const now = new Date().toISOString();
      setVerifications((prev) => {
        const exists = prev.some((v) => v.id === session.id);
        return exists ? prev.map((v) => (v.id === session.id ? session : v)) : [session, ...prev];
      });

      setMatches((prev) =>
        prev.map((m) =>
          m.id === session.matchId
            ? {
                ...m,
                verificationId: session.id,
                status: updatedMatchStatus,
                recoveryHistory:
                  serverHistory && serverHistory.length > 0
                    ? serverHistory
                    : [
                        ...(m.recoveryHistory ?? []),
                        {
                          timestamp: now,
                          stage:
                            session.status === 'Verification Successful'
                              ? 'verified'
                              : 'verification_submitted',
                          actor: session.claimantId,
                          note: `Ownership verification completed (${session.status}).`,
                        },
                      ],
                updatedAt: now,
              }
            : m
        )
      );

      const targetReportStatus =
        session.status === 'Verification Successful'
          ? 'Ready for Handover'
          : 'Verification Pending';

      setReports((prev) =>
        prev.map((r) =>
          r.id === session.lostReportId || r.id === session.foundReportId
            ? { ...r, status: targetReportStatus, updatedAt: now }
            : r
        )
      );

      const lostRep = reports.find((r) => r.id === session.lostReportId);
      const foundRep = reports.find((r) => r.id === session.foundReportId);
      const nextNotifications = buildVerificationNotifications({
        matchId: session.matchId,
        lostReportId: session.lostReportId,
        foundReportId: session.foundReportId,
        claimantId: session.claimantId,
        finderId: session.finderId,
        status: session.status,
        itemName: lostRep?.itemName || foundRep?.itemName || 'Matched Campus Item',
        handoverLocation: foundRep?.handoverLocation,
      });
      setNotifications((prev) => [...deduplicateNotifications(nextNotifications, prev), ...prev]);
      showToast(`Ownership verification status: ${session.status}`);
    },
    [reports, showToast]
  );

  const handleHandoverUpdated = useCallback(
    (updatedMatch: MatchRecord, fullyRecovered: boolean) => {
      const now = new Date().toISOString();
      setMatches((prev) => prev.map((m) => (m.id === updatedMatch.id ? updatedMatch : m)));

      const nextReportStatus = fullyRecovered ? 'Recovered' : 'Ready for Handover';
      setReports((prev) =>
        prev.map((r) =>
          r.id === updatedMatch.lostReportId || r.id === updatedMatch.foundReportId
            ? { ...r, status: nextReportStatus, updatedAt: now }
            : r
        )
      );

      const lostRep = reports.find((r) => r.id === updatedMatch.lostReportId);
      const nextNotifications = buildHandoverNotifications({
        match: updatedMatch,
        itemName: lostRep?.itemName || 'Campus Item',
        fullyRecovered,
      });
      setNotifications((prev) => [...deduplicateNotifications(nextNotifications, prev), ...prev]);

      showToast(
        fullyRecovered
          ? 'Both parties confirmed handover. Item marked as Recovered.'
          : 'Safe handover plan updated and participants notified.'
      );
    },
    [reports, showToast]
  );

  const handleRejectMatch = useCallback(
    (matchId: string) => {
      setMatches((prev) =>
        prev.map((m) =>
          m.id === matchId ? { ...m, status: 'Rejected', updatedAt: new Date().toISOString() } : m
        )
      );
      showToast('Match marked as incorrect and excluded from active candidates.');
    },
    [showToast]
  );

  const handleFlagSuspicious = useCallback(
    (matchId: string, reason: string) => {
      const targetMatch = matches.find((m) => m.id === matchId);
      setMatches((prev) =>
        prev.map((m) =>
          m.id === matchId
            ? {
                ...m,
                flaggedSuspicious: true,
                suspiciousReason: reason,
                status: 'Manual Review Required',
                updatedAt: new Date().toISOString(),
              }
            : m
        )
      );
      if (targetMatch) {
        const lostRep = reports.find((r) => r.id === targetMatch.lostReportId);
        const alertNotif = buildAgentNotification({
          id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userId: currentUser?.uid || targetMatch.lostOwnerId,
          type: 'security_alert',
          itemName: lostRep?.itemName || 'Matched Item',
          relatedMatchId: matchId,
        });
        setNotifications((prev) => [alertNotif, ...prev]);
      }
      showToast('Suspicious activity reported to Campus Security administrators.');
    },
    [currentUser?.uid, matches, reports, showToast]
  );

  const handleCloseReport = useCallback(
    (reportId: string) => {
      setReports((prev) =>
        prev.map((r) =>
          r.id === reportId ? { ...r, status: 'Closed', updatedAt: new Date().toISOString() } : r
        )
      );
      showToast('Report closed.');
    },
    [showToast]
  );

  const handleMarkNotificationRead = useCallback(
    (id: string) => {
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      if (currentUser && !currentUser.isDemoUser) {
        void markNotificationReadInFirestore(id);
      }
    },
    [currentUser]
  );

  const handleMarkAllRead = useCallback(() => {
    const idsToMark = userNotifications.filter((n) => !n.read).map((n) => n.id);
    setNotifications((prev) =>
      prev.map((n) => (idsToMark.includes(n.id) ? { ...n, read: true } : n))
    );
    if (currentUser && !currentUser.isDemoUser) {
      idsToMark.forEach((id) => void markNotificationReadInFirestore(id));
    }
  }, [currentUser, userNotifications]);

  const handleAdminDecision = useCallback(
    async (verificationId: string, decision: 'approve' | 'reject', note: string) => {
      const target = verifications.find((v) => v.id === verificationId);
      if (!target) return;
      const now = new Date().toISOString();

      try {
        const serverDecision = await submitAdminVerificationDecisionApi({
          verificationId,
          matchId: target.matchId,
          decision,
          note,
        });

        const approved = decision === 'approve';
        setVerifications((prev) =>
          prev.map((v) =>
            v.id === verificationId
              ? {
                  ...v,
                  status: approved ? 'Verification Successful' : 'Verification Failed',
                  requiresHumanReview: false,
                  adminDecisionNote: serverDecision.note,
                  reviewedBy: serverDecision.reviewedBy,
                  updatedAt: now,
                }
              : v
          )
        );
        setMatches((prev) =>
          prev.map((m) =>
            m.id === target.matchId
              ? {
                  ...m,
                  status: serverDecision.matchStatus,
                  recoveryHistory:
                    serverDecision.recoveryHistory.length > 0
                      ? serverDecision.recoveryHistory
                      : m.recoveryHistory,
                  updatedAt: now,
                }
              : m
          )
        );

        if (approved) {
          setReports((prev) =>
            prev.map((r) =>
              r.id === target.lostReportId || r.id === target.foundReportId
                ? { ...r, status: 'Ready for Handover', updatedAt: now }
                : r
            )
          );
          const lostRep = reports.find((r) => r.id === target.lostReportId);
          const foundRep = reports.find((r) => r.id === target.foundReportId);
          const nextNotifs = buildVerificationNotifications({
            matchId: target.matchId,
            lostReportId: target.lostReportId,
            foundReportId: target.foundReportId,
            claimantId: target.claimantId,
            finderId: target.finderId,
            status: 'Verification Successful',
            itemName: lostRep?.itemName || foundRep?.itemName || 'Matched Item',
            handoverLocation: foundRep?.handoverLocation,
          });
          setNotifications((prev) => [...deduplicateNotifications(nextNotifs, prev), ...prev]);
          showToast('Ownership claim approved via server-verified admin check. Participants notified.');
        } else {
          showToast('Verification claim denied by moderator.');
        }
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : decision === 'approve'
              ? 'Unable to approve verification.'
              : 'Unable to deny verification.'
        );
      }
    },
    [reports, showToast, verifications]
  );

  const handleAdminApproveVerification = useCallback(
    (verificationId: string, note: string) => handleAdminDecision(verificationId, 'approve', note),
    [handleAdminDecision]
  );

  const handleAdminRejectVerification = useCallback(
    (verificationId: string, note: string) => handleAdminDecision(verificationId, 'reject', note),
    [handleAdminDecision]
  );

  const handleAdminModerateReport = useCallback(
    (reportId: string, action: 'clear_flag' | 'close' | 'delete') => {
      if (action === 'delete') {
        setReports((prev) => prev.filter((r) => r.id !== reportId));
        setMatches((prev) =>
          prev.filter((m) => m.lostReportId !== reportId && m.foundReportId !== reportId)
        );
        showToast('Report removed by administrator.');
        return;
      }
      setReports((prev) =>
        prev.map((r) => {
          if (r.id !== reportId) return r;
          if (action === 'clear_flag') {
            return { ...r, flaggedSuspicious: false, suspiciousReason: undefined };
          }
          return { ...r, status: 'Closed', updatedAt: new Date().toISOString() };
        })
      );
      showToast(action === 'clear_flag' ? 'Security flag cleared.' : 'Report closed by moderator.');
    },
    [showToast]
  );

  const handleUpdateProfile = useCallback((updated: UserProfile) => {
    setCurrentUser(updated);
    if (!updated.isDemoUser) void syncUserProfileToFirestore(updated);
  }, []);

  const handleSwitchDemoRole = useCallback(
    (demoUser: UserProfile) => {
      setCurrentUser(demoUser);
      showToast(`Switched demo persona to ${demoUser.displayName}.`);
    },
    [showToast]
  );

  const handleLogout = useCallback(async () => {
    if (currentUser && !currentUser.isDemoUser) {
      await logoutFirebase();
    }
    setCurrentUser(null);
  }, [currentUser]);

  return {
    authReady,
    currentUser,
    setCurrentUser,
    systemStatus,
    reports,
    matches,
    verifications,
    userNotifications,
    unreadCount,
    lastAgentTrace,
    toast,
    setToast,
    handleReportProcessed,
    handleVerificationComplete,
    handleHandoverUpdated,
    handleRejectMatch,
    handleFlagSuspicious,
    handleCloseReport,
    handleMarkNotificationRead,
    handleMarkAllRead,
    handleAdminApproveVerification,
    handleAdminRejectVerification,
    handleAdminModerateReport,
    handleUpdateProfile,
    handleSwitchDemoRole,
    handleLogout,
  };
}
