import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  Bell,
  FileCheck2,
  FilePlus2,
  FolderOpen,
  LayoutDashboard,
  Menu,
  PackageSearch,
  Shield,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import {
  AgentStepTrace,
  ItemReport,
  MatchRecord,
  NotificationItem,
  SystemIntegrationStatus,
  UserProfile,
  VerificationSession,
} from './types/findly';
import {
  DEMO_USERS,
  INITIAL_DEMO_MATCHES,
  INITIAL_DEMO_NOTIFICATIONS,
  INITIAL_DEMO_REPORTS,
  INITIAL_DEMO_VERIFICATIONS,
} from './data/demoSeed';
import {
  auth,
  fetchCampusReportsFromFirestore,
  logoutFirebase,
  mapFirebaseUserToProfile,
  markNotificationReadInFirestore,
  syncUserProfileToFirestore,
} from './services/firebase';
import {
  fetchSystemStatus,
  setApiAuthUser,
  submitAdminVerificationDecisionApi,
} from './services/api';
import {
  buildAgentNotification,
  deduplicateNotifications,
} from './agents/matchingEngine';
import { AuthView } from './components/AuthView';
import { DashboardView, NavTab } from './components/DashboardView';

// Lazy-load secondary workspace views to minimize initial JS bundle size
const ReportFormView = lazy(() =>
  import('./components/ReportFormView').then((m) => ({ default: m.ReportFormView }))
);
const MatchesView = lazy(() =>
  import('./components/MatchesView').then((m) => ({ default: m.MatchesView }))
);
const VerificationModal = lazy(() =>
  import('./components/VerificationModal').then((m) => ({ default: m.VerificationModal }))
);
const MyReportsView = lazy(() =>
  import('./components/MyReportsView').then((m) => ({ default: m.MyReportsView }))
);
const NotificationsView = lazy(() =>
  import('./components/NotificationsView').then((m) => ({ default: m.NotificationsView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const AdminDashboardView = lazy(() =>
  import('./components/AdminDashboardView').then((m) => ({ default: m.AdminDashboardView }))
);

const NAV_TITLES: Record<NavTab, string> = {
  dashboard: 'Dashboard',
  'report-lost': 'Report Lost Item',
  'report-found': 'Report Found Item',
  matches: 'AI Matches',
  'my-reports': 'My Reports',
  notifications: 'Notifications',
  profile: 'Profile',
  admin: 'Admin Operations',
};

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemIntegrationStatus | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [reports, setReports] = useState<ItemReport[]>(INITIAL_DEMO_REPORTS);
  const [matches, setMatches] = useState<MatchRecord[]>(INITIAL_DEMO_MATCHES);
  const [verifications, setVerifications] = useState<VerificationSession[]>(
    INITIAL_DEMO_VERIFICATIONS
  );
  const [notifications, setNotifications] = useState<NotificationItem[]>(
    INITIAL_DEMO_NOTIFICATIONS
  );
  const [lastAgentTrace, setLastAgentTrace] = useState<AgentStepTrace[]>([]);
  const [activeVerificationMatchId, setActiveVerificationMatchId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  // Synchronize API auth headers whenever user session or demo persona changes
  useEffect(() => {
    setApiAuthUser(currentUser);
  }, [currentUser]);

  // Allow closing mobile navigation drawer via Escape key
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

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

  const activeVerificationMatch = useMemo(
    () => matches.find((m) => m.id === activeVerificationMatchId) ?? null,
    [matches, activeVerificationMatchId]
  );

  // =========================================================================
  // Application State Handlers
  // =========================================================================

  const handleReportProcessed = (payload: {
    report: ItemReport;
    matches: MatchRecord[];
    notifications: NotificationItem[];
    trace: AgentStepTrace[];
  }) => {
    setReports((prev) => [payload.report, ...prev]);
    if (payload.matches.length > 0) {
      setMatches((prev) => [...payload.matches, ...prev]);
    }
    if (payload.notifications.length > 0) {
      setNotifications((prev) => [...deduplicateNotifications(payload.notifications, prev), ...prev]);
    }
    setLastAgentTrace(payload.trace);
    showToast(
      payload.matches.length > 0
        ? `Report analyzed: ${payload.matches.length} potential match(es) identified.`
        : 'Report submitted and indexed by Findly AI agents.'
    );
  };

  const handleVerificationComplete = (
    session: VerificationSession,
    updatedMatchStatus: MatchRecord['status']
  ) => {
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
              updatedAt: new Date().toISOString(),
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
          ? { ...r, status: targetReportStatus, updatedAt: new Date().toISOString() }
          : r
      )
    );

    const lostRep = reports.find((r) => r.id === session.lostReportId);
    const notifType =
      session.status === 'Verification Successful'
        ? 'ready_for_handover'
        : session.status === 'Manual Review Required'
          ? 'manual_review'
          : 'verification_pending';

    const newNotif = buildAgentNotification({
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: session.claimantId,
      type: notifType,
      itemName: lostRep?.itemName || 'Matched Campus Item',
      relatedMatchId: session.matchId,
      relatedReportId: session.lostReportId,
    });
    setNotifications((prev) => [...deduplicateNotifications([newNotif], prev), ...prev]);
    showToast(`Ownership verification status: ${session.status}`);
  };

  const handleHandoverUpdated = (updatedMatch: MatchRecord, fullyRecovered: boolean) => {
    setMatches((prev) => prev.map((m) => (m.id === updatedMatch.id ? updatedMatch : m)));

    const nextReportStatus = fullyRecovered ? 'Recovered' : 'Ready for Handover';
    setReports((prev) =>
      prev.map((r) =>
        r.id === updatedMatch.lostReportId || r.id === updatedMatch.foundReportId
          ? { ...r, status: nextReportStatus, updatedAt: new Date().toISOString() }
          : r
      )
    );

    const lostRep = reports.find((r) => r.id === updatedMatch.lostReportId);
    const notif = buildAgentNotification({
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      userId: currentUser?.uid || updatedMatch.lostOwnerId,
      type: fullyRecovered ? 'recovered' : 'ready_for_handover',
      itemName: lostRep?.itemName || 'Campus Item',
      relatedMatchId: updatedMatch.id,
      relatedReportId: updatedMatch.lostReportId,
      handoverLocation: updatedMatch.handoverLocation,
    });
    setNotifications((prev) => [...deduplicateNotifications([notif], prev), ...prev]);

    showToast(
      fullyRecovered
        ? 'Both parties confirmed handover. Item marked as Recovered.'
        : 'Safe handover plan updated.'
    );
  };

  const handleRejectMatch = (matchId: string) => {
    setMatches((prev) =>
      prev.map((m) =>
        m.id === matchId ? { ...m, status: 'Rejected', updatedAt: new Date().toISOString() } : m
      )
    );
    showToast('Match marked as incorrect and excluded from active candidates.');
  };

  const handleFlagSuspicious = (matchId: string, reason: string) => {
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
  };

  const handleCloseReport = (reportId: string) => {
    setReports((prev) =>
      prev.map((r) =>
        r.id === reportId ? { ...r, status: 'Closed', updatedAt: new Date().toISOString() } : r
      )
    );
    showToast('Report closed.');
  };

  const handleMarkNotificationRead = (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    if (currentUser && !currentUser.isDemoUser) {
      void markNotificationReadInFirestore(id);
    }
  };

  const handleMarkAllRead = () => {
    const idsToMark = userNotifications.filter((n) => !n.read).map((n) => n.id);
    setNotifications((prev) =>
      prev.map((n) => (idsToMark.includes(n.id) ? { ...n, read: true } : n))
    );
    if (currentUser && !currentUser.isDemoUser) {
      idsToMark.forEach((id) => void markNotificationReadInFirestore(id));
    }
  };

  const handleAdminApproveVerification = async (verificationId: string, note: string) => {
    const target = verifications.find((v) => v.id === verificationId);
    if (!target) return;
    const now = new Date().toISOString();

    try {
      const serverDecision = await submitAdminVerificationDecisionApi({
        verificationId,
        matchId: target.matchId,
        decision: 'approve',
        note,
      });

      setVerifications((prev) =>
        prev.map((v) =>
          v.id === verificationId
            ? {
                ...v,
                status: 'Verification Successful',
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
      setReports((prev) =>
        prev.map((r) =>
          r.id === target.lostReportId || r.id === target.foundReportId
            ? { ...r, status: 'Ready for Handover', updatedAt: now }
            : r
        )
      );
      const lostRep = reports.find((r) => r.id === target.lostReportId);
      const notif = buildAgentNotification({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        userId: target.claimantId,
        type: 'ready_for_handover',
        itemName: lostRep?.itemName || 'Matched Item',
        relatedMatchId: target.matchId,
      });
      setNotifications((prev) => [...deduplicateNotifications([notif], prev), ...prev]);
      showToast('Ownership claim approved via server-verified admin check. Claimant notified.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to approve verification.');
    }
  };

  const handleAdminRejectVerification = async (verificationId: string, note: string) => {
    const target = verifications.find((v) => v.id === verificationId);
    if (!target) return;
    const now = new Date().toISOString();

    try {
      const serverDecision = await submitAdminVerificationDecisionApi({
        verificationId,
        matchId: target.matchId,
        decision: 'reject',
        note,
      });

      setVerifications((prev) =>
        prev.map((v) =>
          v.id === verificationId
            ? {
                ...v,
                status: 'Verification Failed',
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
      showToast('Verification claim denied by moderator.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to deny verification.');
    }
  };

  const handleAdminModerateReport = (
    reportId: string,
    action: 'clear_flag' | 'close' | 'delete'
  ) => {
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
  };

  const handleLogout = async () => {
    if (currentUser && !currentUser.isDemoUser) {
      await logoutFirebase();
    }
    setCurrentUser(null);
    setActiveTab('dashboard');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <p className="text-sm text-slate-600">Loading Findly AI workspace...</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthView
        systemStatus={systemStatus}
        onAuthenticated={(user) => {
          setCurrentUser(user);
          setActiveTab('dashboard');
        }}
        onEnterDemo={(demoUser) => {
          setCurrentUser(demoUser);
          setActiveTab('dashboard');
        }}
      />
    );
  }

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'report-lost', label: 'Report Lost Item', icon: FilePlus2 },
    { id: 'report-found', label: 'Report Found Item', icon: FileCheck2 },
    {
      id: 'matches',
      label: 'AI Matches',
      icon: PackageSearch,
      count: matches.filter((m) => m.status !== 'Rejected' && m.status !== 'Recovered').length,
    },
    { id: 'my-reports', label: 'My Reports', icon: FolderOpen },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      count: unreadCount > 0 ? unreadCount : undefined,
    },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  if (currentUser.isAdmin) {
    navItems.push({ id: 'admin', label: 'Admin Dashboard', icon: Shield });
  }

  const handleNavClick = (tab: NavTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Keyboard Skip Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:bg-[#1E3A8A] focus:text-white focus:text-xs focus:font-semibold focus:rounded-lg focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Desktop Sidebar */}
      <aside
        aria-label="Primary Workspace Navigation"
        className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#0F172A] text-slate-200 border-r border-slate-800"
      >
        <div className="h-16 px-6 flex items-center gap-3 border-b border-slate-800">
          <div className="w-8 h-8 rounded-lg bg-[#1E3A8A] border border-blue-400/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-blue-200" aria-hidden="true" />
          </div>
          <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
            Findly AI
          </span>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#1E3A8A] text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span className="text-xs font-mono tabular-nums text-slate-300">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs">
          <p className="font-semibold text-white truncate">{currentUser.displayName}</p>
          <p className="text-slate-400 truncate mt-0.5">
            {currentUser.isDemoUser ? 'Demo Workspace' : 'Firebase Verified'} ·{' '}
            {currentUser.isAdmin ? 'Admin' : currentUser.campusRole}
          </p>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile workspace navigation"
        >
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0F172A] text-slate-200 flex flex-col z-10">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800">
              <span className="text-base font-bold text-white">Findly AI</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 text-slate-300 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => handleNavClick(item.id)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-3 text-sm font-medium rounded-lg ${
                      active ? 'bg-[#1E3A8A] text-white' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && (
                      <span className="text-xs font-mono tabular-nums">{item.count}</span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Left — Contextual Action Right */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline">Findly AI</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="text-base font-bold text-slate-900 truncate">
                {NAV_TITLES[activeTab]}
              </h1>
              {currentUser.isDemoUser && (
                <>
                  <span className="text-slate-300 hidden md:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs text-slate-500 hidden md:inline whitespace-nowrap">
                    Demo Mode ({currentUser.displayName})
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() =>
                handleNavClick(activeTab === 'report-lost' ? 'report-found' : 'report-lost')
              }
              className="px-4 py-2 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeTab === 'report-lost' ? 'Report Found Item' : 'Report Lost Item'}
            </button>
          </div>
        </header>

        {/* Live Feedback Banner */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="mx-4 sm:mx-8 mt-4 px-4 py-3 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg flex items-center justify-between gap-3"
          >
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification message"
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Active Screen */}
        <main id="main-content" tabIndex={-1} className="flex-1 p-4 sm:p-8 max-w-[1280px] w-full focus:outline-none">
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-500" role="status">
                Loading workspace module...
              </div>
            }
          >
            {activeTab === 'dashboard' && (
              <DashboardView
                reports={reports}
                matches={matches}
                verifications={verifications}
                notifications={userNotifications}
                lastAgentTrace={lastAgentTrace}
                onNavigate={handleNavClick}
                onOpenMatchVerification={(matchId) => {
                  setActiveVerificationMatchId(matchId);
                }}
              />
            )}

            {activeTab === 'report-lost' && (
              <ReportFormView
                mode="lost"
                user={currentUser}
                existingReports={reports}
                existingMatches={matches}
                onReportProcessed={handleReportProcessed}
              />
            )}

            {activeTab === 'report-found' && (
              <ReportFormView
                mode="found"
                user={currentUser}
                existingReports={reports}
                existingMatches={matches}
                onReportProcessed={handleReportProcessed}
              />
            )}

            {activeTab === 'matches' && (
              <MatchesView
                matches={matches}
                reports={reports}
                verifications={verifications}
                onStartVerification={(match) => setActiveVerificationMatchId(match.id)}
                onRejectMatch={handleRejectMatch}
                onFlagSuspicious={handleFlagSuspicious}
              />
            )}

            {activeTab === 'my-reports' && (
              <MyReportsView
                user={currentUser}
                reports={reports}
                matches={matches}
                onCloseReport={handleCloseReport}
                onNavigate={handleNavClick}
                onOpenMatch={(matchId) => {
                  setActiveTab('matches');
                  setActiveVerificationMatchId(matchId);
                }}
              />
            )}

            {activeTab === 'notifications' && (
              <NotificationsView
                notifications={userNotifications}
                onMarkRead={handleMarkNotificationRead}
                onMarkAllRead={handleMarkAllRead}
                onOpenRelatedMatch={(matchId) => {
                  setActiveTab('matches');
                  setActiveVerificationMatchId(matchId);
                }}
              />
            )}

            {activeTab === 'profile' && (
              <ProfileView
                user={currentUser}
                systemStatus={systemStatus}
                onUpdateProfile={(updated) => {
                  setCurrentUser(updated);
                  if (!updated.isDemoUser) void syncUserProfileToFirestore(updated);
                }}
                onSwitchDemoRole={(demoUser) => {
                  setCurrentUser(demoUser);
                  showToast(`Switched demo persona to ${demoUser.displayName}.`);
                }}
                onLogout={handleLogout}
              />
            )}

            {activeTab === 'admin' && (
              <AdminDashboardView
                currentUser={currentUser}
                reports={reports}
                matches={matches}
                verifications={verifications}
                onApproveVerification={handleAdminApproveVerification}
                onRejectVerification={handleAdminRejectVerification}
                onModerateReport={handleAdminModerateReport}
              />
            )}
          </Suspense>
        </main>
      </div>

      {/* Ownership Verification & Handover Coordination Modal */}
      {activeVerificationMatch && (
        <Suspense fallback={null}>
          <VerificationModal
            match={activeVerificationMatch}
            lostReport={reports.find((r) => r.id === activeVerificationMatch.lostReportId)}
            foundReport={reports.find((r) => r.id === activeVerificationMatch.foundReportId)}
            existingVerification={verifications.find(
              (v) => v.matchId === activeVerificationMatch.id
            )}
            currentUser={currentUser}
            onClose={() => setActiveVerificationMatchId(null)}
            onVerificationComplete={handleVerificationComplete}
            onHandoverUpdated={handleHandoverUpdated}
          />
        </Suspense>
      )}
    </div>
  );
}
