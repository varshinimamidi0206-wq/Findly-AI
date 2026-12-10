import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useFindlyWorkspace } from './hooks/useFindlyWorkspace';
import { AuthView } from './pages/AuthView';
import { DashboardView } from './pages/DashboardView';
import { WorkspaceSidebar } from './components/layout/WorkspaceSidebar';
import { NavTab } from './types/findly';

// Lazy-load secondary workspace views to minimize initial JS bundle size
const ReportFormView = lazy(() =>
  import('./components/forms/ReportFormView').then((m) => ({ default: m.ReportFormView }))
);
const MatchesView = lazy(() =>
  import('./pages/MatchesView').then((m) => ({ default: m.MatchesView }))
);
const VerificationModal = lazy(() =>
  import('./components/verification/VerificationModal').then((m) => ({
    default: m.VerificationModal,
  }))
);
const MyReportsView = lazy(() =>
  import('./pages/MyReportsView').then((m) => ({ default: m.MyReportsView }))
);
const NotificationsView = lazy(() =>
  import('./pages/NotificationsView').then((m) => ({ default: m.NotificationsView }))
);
const ProfileView = lazy(() =>
  import('./pages/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const AdminDashboardView = lazy(() =>
  import('./pages/AdminDashboardView').then((m) => ({ default: m.AdminDashboardView }))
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
  const workspace = useFindlyWorkspace();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeVerificationMatchId, setActiveVerificationMatchId] = useState<string | null>(null);

  const activeVerificationMatch = useMemo(
    () => workspace.matches.find((m) => m.id === activeVerificationMatchId) ?? null,
    [workspace.matches, activeVerificationMatchId]
  );

  const activeMatchesCount = useMemo(
    () => workspace.matches.filter((m) => m.status !== 'Rejected' && m.status !== 'Recovered').length,
    [workspace.matches]
  );

  const handleNavClick = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }, []);

  const handleLogout = useCallback(async () => {
    await workspace.handleLogout();
    setActiveTab('dashboard');
  }, [workspace]);

  if (!workspace.authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <p className="text-sm text-slate-600" role="status">
          Loading Findly AI workspace...
        </p>
      </div>
    );
  }

  if (!workspace.currentUser) {
    return (
      <AuthView
        systemStatus={workspace.systemStatus}
        onAuthenticated={(user) => {
          workspace.setCurrentUser(user);
          setActiveTab('dashboard');
        }}
        onEnterDemo={(demoUser) => {
          workspace.setCurrentUser(demoUser);
          setActiveTab('dashboard');
        }}
      />
    );
  }

  const currentUser = workspace.currentUser;

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Keyboard Skip Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:bg-[#1E3A8A] focus:text-white focus:text-xs focus:font-semibold focus:rounded-lg focus:shadow-lg"
      >
        Skip to main content
      </a>

      <WorkspaceSidebar
        currentUser={currentUser}
        activeTab={activeTab}
        activeMatchesCount={activeMatchesCount}
        unreadNotificationsCount={workspace.unreadCount}
        mobileMenuOpen={mobileMenuOpen}
        onCloseMobileMenu={() => setMobileMenuOpen(false)}
        onSelectTab={handleNavClick}
      />

      {/* Main Viewport */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline">Findly AI</span>
              <span className="text-slate-400 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="text-base font-bold text-slate-900 truncate">
                {NAV_TITLES[activeTab]}
              </h1>
              {currentUser.isDemoUser && (
                <>
                  <span className="text-slate-400 hidden md:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs text-slate-600 hidden md:inline whitespace-nowrap">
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
        {workspace.toast && (
          <div
            role="status"
            aria-live="polite"
            className="mx-4 sm:mx-8 mt-4 px-4 py-3 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg flex items-center justify-between gap-3"
          >
            <span>{workspace.toast}</span>
            <button
              type="button"
              onClick={() => workspace.setToast(null)}
              aria-label="Dismiss notification message"
              className="text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Active Screen */}
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 p-4 sm:p-8 max-w-[1280px] w-full focus:outline-none"
        >
          <Suspense
            fallback={
              <div className="py-12 text-center text-sm text-slate-600" role="status">
                Loading workspace module...
              </div>
            }
          >
            {activeTab === 'dashboard' && (
              <DashboardView
                reports={workspace.reports}
                matches={workspace.matches}
                verifications={workspace.verifications}
                notifications={workspace.userNotifications}
                lastAgentTrace={workspace.lastAgentTrace}
                onNavigate={handleNavClick}
                onOpenMatchVerification={(matchId) => setActiveVerificationMatchId(matchId)}
              />
            )}

            {activeTab === 'report-lost' && (
              <ReportFormView
                mode="lost"
                user={currentUser}
                existingReports={workspace.reports}
                existingMatches={workspace.matches}
                onReportProcessed={workspace.handleReportProcessed}
              />
            )}

            {activeTab === 'report-found' && (
              <ReportFormView
                mode="found"
                user={currentUser}
                existingReports={workspace.reports}
                existingMatches={workspace.matches}
                onReportProcessed={workspace.handleReportProcessed}
              />
            )}

            {activeTab === 'matches' && (
              <MatchesView
                matches={workspace.matches}
                reports={workspace.reports}
                verifications={workspace.verifications}
                onStartVerification={(match) => setActiveVerificationMatchId(match.id)}
                onRejectMatch={workspace.handleRejectMatch}
                onFlagSuspicious={workspace.handleFlagSuspicious}
              />
            )}

            {activeTab === 'my-reports' && (
              <MyReportsView
                user={currentUser}
                reports={workspace.reports}
                matches={workspace.matches}
                onCloseReport={workspace.handleCloseReport}
                onNavigate={handleNavClick}
                onOpenMatch={(matchId) => {
                  setActiveTab('matches');
                  setActiveVerificationMatchId(matchId);
                }}
              />
            )}

            {activeTab === 'notifications' && (
              <NotificationsView
                notifications={workspace.userNotifications}
                onMarkRead={workspace.handleMarkNotificationRead}
                onMarkAllRead={workspace.handleMarkAllRead}
                onOpenRelatedMatch={(matchId) => {
                  setActiveTab('matches');
                  setActiveVerificationMatchId(matchId);
                }}
              />
            )}

            {activeTab === 'profile' && (
              <ProfileView
                user={currentUser}
                systemStatus={workspace.systemStatus}
                onUpdateProfile={workspace.handleUpdateProfile}
                onSwitchDemoRole={workspace.handleSwitchDemoRole}
                onLogout={handleLogout}
              />
            )}

            {activeTab === 'admin' && (
              <AdminDashboardView
                currentUser={currentUser}
                reports={workspace.reports}
                matches={workspace.matches}
                verifications={workspace.verifications}
                onApproveVerification={workspace.handleAdminApproveVerification}
                onRejectVerification={workspace.handleAdminRejectVerification}
                onModerateReport={workspace.handleAdminModerateReport}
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
            lostReport={workspace.reports.find((r) => r.id === activeVerificationMatch.lostReportId)}
            foundReport={workspace.reports.find((r) => r.id === activeVerificationMatch.foundReportId)}
            existingVerification={workspace.verifications.find(
              (v) => v.matchId === activeVerificationMatch.id
            )}
            currentUser={currentUser}
            onClose={() => setActiveVerificationMatchId(null)}
            onVerificationComplete={workspace.handleVerificationComplete}
            onHandoverUpdated={workspace.handleHandoverUpdated}
          />
        </Suspense>
      )}
    </div>
  );
}
