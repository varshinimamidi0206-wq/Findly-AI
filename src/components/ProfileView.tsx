import React, { useEffect, useState } from 'react';
import { CheckCircle2, LogOut, ShieldCheck } from 'lucide-react';
import { ContactPreference, SystemIntegrationStatus, UserProfile } from '../types/findly';
import { DEMO_USERS } from '../data/demoSeed';

interface ProfileViewProps {
  user: UserProfile;
  systemStatus: SystemIntegrationStatus | null;
  onUpdateProfile: (updated: UserProfile) => void;
  onSwitchDemoRole: (demoUser: UserProfile) => void;
  onLogout: () => void;
}

export function ProfileView({
  user,
  systemStatus,
  onUpdateProfile,
  onSwitchDemoRole,
  onLogout,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [department, setDepartment] = useState(user.department);
  const [phone, setPhone] = useState(user.phone || '');
  const [contactPreference, setContactPreference] = useState<ContactPreference>(
    user.contactPreference
  );
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDisplayName(user.displayName);
    setDepartment(user.department);
    setPhone(user.phone || '');
    setContactPreference(user.contactPreference);
    setSavedNotice(false);
  }, [user.uid, user.displayName, user.department, user.phone, user.contactPreference]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateProfile({
      ...user,
      displayName: displayName.trim() || user.displayName,
      department: department.trim() || user.department,
      phone: phone.trim(),
      contactPreference,
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 3000);
  };

  return (
    <div className="max-w-4xl space-y-6">
      {/* Account Settings */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-xl font-bold text-slate-900">User Profile &amp; Privacy</h2>
            <p className="mt-1 text-sm text-slate-600">
              Manage your campus identity and how Findly AI notifies you once ownership is verified.
            </p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label htmlFor="profile-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Full Name
              </label>
              <input
                id="profile-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="profile-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Email Address (Isolated PII)
              </label>
              <input
                id="profile-email"
                type="email"
                value={user.email}
                disabled
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-500"
              />
            </div>

            <div>
              <label htmlFor="profile-dept" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Department / Affiliation
              </label>
              <input
                id="profile-dept"
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="profile-phone" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Optional Phone (Private)
              </label>
              <input
                id="profile-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 (555) 000-0000"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>
          </div>

          <div>
            <label htmlFor="profile-contact-pref" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Default Contact Preference
            </label>
            <select
              id="profile-contact-pref"
              value={contactPreference}
              onChange={(e) => setContactPreference(e.target.value as ContactPreference)}
              className="w-full sm:w-80 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="in_app">In-App Notifications Only</option>
              <option value="campus_desk">Campus Security Desk Mediation</option>
              <option value="email">Campus Email After Verification</option>
            </select>
          </div>

          <div className="flex items-center justify-between pt-2">
            <div className="text-xs text-slate-500">
              Role: <span className="font-semibold text-slate-800">{user.isAdmin ? 'Campus Administrator' : user.campusRole}</span>
              {' · '}
              Session: <span className="font-semibold text-slate-800">{user.isDemoUser ? 'Demo Workspace' : 'Live Firebase Auth'}</span>
            </div>
            <button
              type="submit"
              className="px-5 py-2.5 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] rounded-lg cursor-pointer"
            >
              Save Profile
            </button>
          </div>

          {savedNotice && (
            <p role="status" className="text-xs text-emerald-700 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>Profile preferences saved.</span>
            </p>
          )}
        </form>
      </section>

      {/* Demo Role Switcher (shown only in Demo Workspace Mode) */}
      {user.isDemoUser && (
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-bold text-slate-900">Switch Demo Persona</h3>
          <p className="mt-1 text-xs text-slate-600">
            You are currently in clearly labelled Demo Workspace Mode. Switch personas to test claimant, finder, and campus administrator permissions end-to-end.
          </p>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {DEMO_USERS.map((demo) => {
              const active = demo.uid === user.uid;
              return (
                <button
                  key={demo.uid}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSwitchDemoRole(demo)}
                  className={`p-3.5 text-left rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'border-[#1E3A8A] bg-blue-50/40'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <p className="text-xs font-bold text-slate-900">{demo.displayName}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {demo.isAdmin ? 'Campus Admin' : demo.uid.includes('finder') ? 'Finder' : 'Student Claimant'}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Honest Google Services Integration Status */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#1E3A8A]" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-900">
            Google Cloud &amp; Firebase Integration Status
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-600">
          Real-time server configuration readout. Unconfigured services transparently fall back to deterministic or local validation modes.
        </p>

        <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="border border-slate-200 rounded-lg p-3.5">
            <dt className="text-slate-500">Gemini API (Server-Side)</dt>
            <dd className="mt-1 font-semibold text-slate-900 font-mono">
              {systemStatus?.geminiConfigured
                ? `Connected · ${systemStatus.geminiModel}`
                : 'Not configured (Deterministic fallback)'}
            </dd>
          </div>

          <div className="border border-slate-200 rounded-lg p-3.5">
            <dt className="text-slate-500">Firebase Authentication</dt>
            <dd className="mt-1 font-semibold text-slate-900 font-mono">
              {systemStatus?.firebaseConfigured
                ? `Connected · ${systemStatus.firebaseProjectId}`
                : 'Not configured'}
            </dd>
          </div>

          <div className="border border-slate-200 rounded-lg p-3.5">
            <dt className="text-slate-500">Cloud Firestore Database</dt>
            <dd className="mt-1 font-semibold text-slate-900 font-mono truncate">
              {systemStatus?.firestoreDatabaseId || 'Not configured'}
            </dd>
          </div>

          <div className="border border-slate-200 rounded-lg p-3.5">
            <dt className="text-slate-500">Cloud Storage Bucket</dt>
            <dd className="mt-1 font-semibold text-slate-900 font-mono truncate">
              {systemStatus?.storageBucket || 'Local validated uploads active'}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
