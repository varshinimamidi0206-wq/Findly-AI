import { useEffect, useRef } from 'react';
import {
  Bell,
  FileCheck2,
  FilePlus2,
  FolderOpen,
  LayoutDashboard,
  PackageSearch,
  Shield,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { UserProfile } from '../types/findly';
import { NavTab } from './DashboardView';

export interface WorkspaceNavItem {
  id: NavTab;
  label: string;
  icon: typeof LayoutDashboard;
  count?: number;
}

interface WorkspaceSidebarProps {
  currentUser: UserProfile;
  activeTab: NavTab;
  activeMatchesCount: number;
  unreadNotificationsCount: number;
  mobileMenuOpen: boolean;
  onCloseMobileMenu: () => void;
  onSelectTab: (tab: NavTab) => void;
}

function NavButtonList({
  items,
  activeTab,
  onSelectTab,
  compact,
}: {
  items: WorkspaceNavItem[];
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  compact: boolean;
}) {
  return (
    <nav aria-label="Workspace Sections" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            aria-current={active ? 'page' : undefined}
            className={`w-full flex items-center justify-between gap-2.5 px-3 ${
              compact ? 'py-2.5' : 'py-3'
            } text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-300 focus-visible:outline-offset-2 ${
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
              <span className="text-xs font-mono tabular-nums text-slate-300">{item.count}</span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

export function WorkspaceSidebar({
  currentUser,
  activeTab,
  activeMatchesCount,
  unreadNotificationsCount,
  mobileMenuOpen,
  onCloseMobileMenu,
  onSelectTab,
}: WorkspaceSidebarProps) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseMobileMenu();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, [mobileMenuOpen, onCloseMobileMenu]);

  const navItems: WorkspaceNavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'report-lost', label: 'Report Lost Item', icon: FilePlus2 },
    { id: 'report-found', label: 'Report Found Item', icon: FileCheck2 },
    {
      id: 'matches',
      label: 'AI Matches',
      icon: PackageSearch,
      count: activeMatchesCount,
    },
    { id: 'my-reports', label: 'My Reports', icon: FolderOpen },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      count: unreadNotificationsCount > 0 ? unreadNotificationsCount : undefined,
    },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  if (currentUser.isAdmin) {
    navItems.push({ id: 'admin', label: 'Admin Dashboard', icon: Shield });
  }

  return (
    <>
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

        <NavButtonList
          items={navItems}
          activeTab={activeTab}
          onSelectTab={onSelectTab}
          compact={true}
        />

        <div className="p-4 border-t border-slate-800 text-xs">
          <p className="font-semibold text-white truncate">{currentUser.displayName}</p>
          <p className="text-slate-300 truncate mt-0.5">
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
            onClick={onCloseMobileMenu}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0F172A] text-slate-200 flex flex-col z-10">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800">
              <span className="text-base font-bold text-white">Findly AI</span>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={onCloseMobileMenu}
                aria-label="Close navigation menu"
                className="p-2 text-slate-300 hover:text-white rounded-lg focus-visible:outline-2 focus-visible:outline-blue-300"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <NavButtonList
              items={navItems}
              activeTab={activeTab}
              onSelectTab={onSelectTab}
              compact={false}
            />
          </aside>
        </div>
      )}
    </>
  );
}
