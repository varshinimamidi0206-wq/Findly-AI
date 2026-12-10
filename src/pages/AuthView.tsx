import React, { useState } from 'react';
import { ArrowRight, Lock, Mail, ShieldCheck, UserCheck } from 'lucide-react';
import {
  isFirebaseReady,
  sendResetPassword,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
} from '../services/firebase';
import { SystemIntegrationStatus, UserProfile } from '../types/findly';
import { DEMO_USERS } from '../data/demoSeed';

interface AuthViewProps {
  systemStatus: SystemIntegrationStatus | null;
  onAuthenticated: (user: UserProfile) => void;
  onEnterDemo: (demoUser: UserProfile) => void;
}

type AuthMode = 'login' | 'signup' | 'forgot';

export function AuthView({ systemStatus, onAuthenticated, onEnterDemo }: AuthViewProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const profile = await signInWithGoogle();
      onAuthenticated(profile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In could not be completed.';
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!email.trim() || !email.includes('@')) {
      setError('Please enter a valid campus or personal email address.');
      return;
    }

    if (mode === 'forgot') {
      setBusy(true);
      try {
        await sendResetPassword(email.trim());
        setNotice('Password reset instructions have been sent to your email address.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send reset email.';
        setError(
          msg.includes('operation-not-allowed')
            ? 'Email/Password sign-in is not yet enabled in the Firebase Console. Use Google Sign-In or Demo Workspace Mode below.'
            : msg
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    if (mode === 'signup' && displayName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }

    setBusy(true);
    try {
      const profile =
        mode === 'signup'
          ? await signUpWithEmail(displayName.trim(), email.trim(), password)
          : await signInWithEmail(email.trim(), password);
      onAuthenticated(profile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      setError(
        msg.includes('operation-not-allowed') || msg.includes('configuration-not-found')
          ? 'Email/Password provider is not yet enabled in Firebase Console (only Google Sign-In is pre-provisioned). Sign in with Google or launch Demo Workspace Mode.'
          : msg
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Left Institutional Brand Column */}
      <section
        aria-label="Findly AI platform overview"
        className="lg:w-[46%] bg-[#0F172A] text-white p-8 lg:p-14 flex flex-col justify-between"
      >
        <div>
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#1E3A8A] border border-blue-400/30 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-blue-200" aria-hidden="true" />
            </div>
            <span className="text-lg font-bold tracking-tight whitespace-nowrap">Findly AI</span>
          </div>

          <h1 className="mt-12 text-3xl lg:text-4xl font-bold tracking-tight text-white leading-tight max-w-md">
            Intelligent Campus Lost &amp; Found Recovery
          </h1>
          <p className="mt-4 text-sm lg:text-base text-slate-300 leading-relaxed max-w-md">
            Connect lost belongings with found submissions through seven coordinated AI agents covering visual inspection, semantic matching, location-time proximity, and private ownership verification.
          </p>

          <dl className="mt-10 grid grid-cols-2 gap-6 border-t border-slate-800 pt-8 max-w-md">
            <div>
              <dt className="text-xs text-slate-400">Weighted AI Matching</dt>
              <dd className="mt-1 text-lg font-semibold font-mono tabular-nums text-white">
                35 / 30 / 20 / 15%
              </dd>
              <p className="mt-0.5 text-xs text-slate-400">Image, text, location &amp; time</p>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Ownership Safeguard</dt>
              <dd className="mt-1 text-lg font-semibold text-white">Zero Secret Leakage</dd>
              <p className="mt-0.5 text-xs text-slate-400">Server-isolated finder traits</p>
            </div>
          </dl>
        </div>

        <div className="mt-12 border-t border-slate-800 pt-6 text-xs text-slate-400 space-y-1.5">
          <p className="font-medium text-slate-300">Connected Infrastructure</p>
          <p>
            Firebase Auth &amp; Firestore:{' '}
            <span className="text-slate-200 font-mono">
              {isFirebaseReady
                ? systemStatus?.firebaseProjectId || 'Configured'
                : 'Not configured (Demo Mode available)'}
            </span>
          </p>
          <p>
            Gemini Vision &amp; Reasoning:{' '}
            <span className="text-slate-200 font-mono">
              {systemStatus?.geminiConfigured
                ? `Active (${systemStatus.geminiModel})`
                : 'Server key not set (Deterministic fallback active)'}
            </span>
          </p>
        </div>
      </section>

      {/* Right Authentication & Demo Workspace Column */}
      <main className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-7">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  {mode === 'login'
                    ? 'Sign in to Findly AI'
                    : mode === 'signup'
                      ? 'Create Campus Account'
                      : 'Reset Your Password'}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {mode === 'forgot'
                    ? 'Enter your account email to receive reset instructions.'
                    : 'Use your Google account or campus credentials.'}
                </p>
              </div>
            </div>

            {isFirebaseReady && mode !== 'forgot' && (
              <div className="mt-6">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={busy}
                  className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold text-white bg-[#1E3A8A] hover:bg-[#172E6E] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  <UserCheck className="w-4 h-4" aria-hidden="true" />
                  <span>{busy ? 'Connecting...' : 'Continue with Google (Firebase Auth)'}</span>
                </button>
                <div className="my-5 flex items-center gap-3 text-xs text-slate-500">
                  <div className="flex-1 h-px bg-slate-200" />
                  <span>or email credentials</span>
                  <div className="flex-1 h-px bg-slate-200" />
                </div>
              </div>
            )}

            <form onSubmit={handleEmailSubmit} className="space-y-4" noValidate>
              {mode === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Maya Chen"
                    required
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'auth-form-error' : undefined}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500 focus:border-[#1E3A8A]"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@campus.edu"
                    required
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'auth-form-error' : undefined}
                    className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500 focus:border-[#1E3A8A]"
                  />
                </div>
              </div>

              {mode !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
                      Password
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setError(null);
                          setNotice(null);
                        }}
                        className="text-xs font-medium text-[#1E3A8A] hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                    <input
                      id="auth-password"
                      type="password"
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      required
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? 'auth-form-error' : undefined}
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500 focus:border-[#1E3A8A]"
                    />
                  </div>
                </div>
              )}

              {error && (
                <div
                  id="auth-form-error"
                  role="alert"
                  className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3"
                >
                  {error}
                </div>
              )}

              {notice && (
                <div role="status" className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                  {notice}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
              >
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'signup'
                      ? 'Create Account'
                      : 'Send Reset Link'}
              </button>
            </form>

            <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
              {mode === 'login' ? (
                <>
                  <span>New to Findly AI?</span>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setError(null);
                      setNotice(null);
                    }}
                    className="font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  <span>Already have an account?</span>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setNotice(null);
                    }}
                    className="font-semibold text-[#1E3A8A] hover:underline cursor-pointer"
                  >
                    Back to Sign In
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Clearly Labelled Demo Workspace Option */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Interactive Demo Workspace
                </h3>
                <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                  Explore all 7 AI agents, weighted matching, ownership verification, handover coordination, and admin moderation using sample campus records (clearly separated from live Firestore data).
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onEnterDemo(DEMO_USERS[0])}
                className="flex items-center justify-between px-3.5 py-2.5 text-left border border-slate-200 hover:border-[#1E3A8A] hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                <div>
                  <span className="block text-xs font-semibold text-slate-900">Student View</span>
                  <span className="block text-[11px] text-slate-500">Maya Chen · Claimant</span>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => onEnterDemo(DEMO_USERS[2])}
                className="flex items-center justify-between px-3.5 py-2.5 text-left border border-slate-200 hover:border-[#1E3A8A] hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                <div>
                  <span className="block text-xs font-semibold text-slate-900">Campus Admin View</span>
                  <span className="block text-[11px] text-slate-500">Elena Brooks · Moderator</span>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
