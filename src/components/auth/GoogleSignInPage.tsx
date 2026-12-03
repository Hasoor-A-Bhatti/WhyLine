import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  X,
} from 'lucide-react';
import {
  clearRuntimeGoogleClientId,
  consumeGoogleOAuthRedirectHash,
  getEffectiveGoogleClientId,
  getEnvGoogleClientId,
  GoogleAuthUser,
  isLikelyGoogleClientId,
  saveRuntimeGoogleClientId,
  startGoogleOAuthRedirect,
  verifyGoogleCredential,
} from '../../services/googleAuth';

interface GoogleSignInPageProps {
  onAuthenticated: (user: GoogleAuthUser) => void;
}

const TRUST_PILLARS = [
  {
    title: 'Dated public sources',
    detail: 'Every brief cites verifiable executive signals with zero hallucinated facts.',
  },
  {
    title: 'Human-approved actions',
    detail: 'Nothing sends to a buyer or syncs to your CRM without your explicit click.',
  },
  {
    title: 'Buyer-confirmed evidence',
    detail: 'Qualification criteria advance only when confirmed directly by the buyer.',
  },
];

export function GoogleSignInPage({ onAuthenticated }: GoogleSignInPageProps) {
  const envClientId = getEnvGoogleClientId();

  const [clientId, setClientId] = useState<string>(() => getEffectiveGoogleClientId());
  const [setupDrawerOpen, setSetupDrawerOpen] = useState<boolean>(false);
  const [draftClientId, setDraftClientId] = useState<string>(() => getEffectiveGoogleClientId());
  const [redirecting, setRedirecting] = useState<boolean>(false);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedOrigin, setCopiedOrigin] = useState<boolean>(false);

  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  const isRuntimeOverride = !envClientId && Boolean(clientId);
  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';

  // Complete standard Google OAuth 2.0 full-page redirect when Google returns `#id_token=...`
  useEffect(() => {
    const hashResult = consumeGoogleOAuthRedirectHash();
    if (!hashResult) return;

    if (hashResult.error) {
      setErrorMessage(hashResult.error);
      return;
    }

    if (!hashResult.idToken) return;

    let cancelled = false;
    setVerifying(true);
    setErrorMessage(null);

    void verifyGoogleCredential(hashResult.idToken, clientId || undefined)
      .then((user) => {
        if (!cancelled) {
          onAuthenticatedRef.current(user);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error ? err.message : 'Unable to verify Google Sign-In. Please try again.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setVerifying(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const handleGoogleSignInClick = () => {
    if (!clientId) return;
    setErrorMessage(null);
    setRedirecting(true);
    try {
      startGoogleOAuthRedirect(clientId);
    } catch (err) {
      setRedirecting(false);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start Google Sign-In. Please try again.'
      );
    }
  };

  const handleSaveRuntimeClientId = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftClientId.trim();
    if (!trimmed) {
      setErrorMessage('Paste your Google OAuth 2.0 Web Client ID before saving.');
      return;
    }
    const saved = saveRuntimeGoogleClientId(trimmed);
    setClientId(saved);
    setSetupDrawerOpen(false);
    setErrorMessage(null);
  };

  const handleClearRuntimeClientId = () => {
    clearRuntimeGoogleClientId();
    setClientId('');
    setDraftClientId('');
    setErrorMessage(null);
    setSetupDrawerOpen(true);
  };

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(currentOrigin);
      setCopiedOrigin(true);
      window.setTimeout(() => setCopiedOrigin(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="parchment-canvas relative flex min-h-[100dvh] w-full flex-col overflow-x-clip overflow-y-auto text-[#111114]">
      {/* Living 4K Golden-Hour Dubai Skyline Backdrop */}
      <div
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden [contain:strict]"
        aria-hidden="true"
      >
        <div className="dubai-skyline-stage">
          <div className="dubai-skyline-backdrop absolute inset-0" />
        </div>
        <div className="dubai-sunbeam-sweep" />
        <div className="dubai-skyline-veil absolute inset-0" />
      </div>

      {/* Subtle Travertine Micro-Grain */}
      <div
        className="pearl-grain pointer-events-none fixed inset-0 z-0 [contain:strict]"
        aria-hidden="true"
      />

      {/* Centered Editorial Concierge Canvas */}
      <main className="relative z-10 mx-auto flex w-full max-w-[980px] flex-1 flex-col items-center justify-center px-4 py-6 sm:px-6 sm:py-10">
        <div className="glass-dock animate-glass-in w-full overflow-hidden rounded-[26px] shadow-[0_32px_84px_-22px_rgba(7,7,9,0.42)]">
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* LEFT PANEL: Piano-Lacquer Obsidian Onyx Brand Showcase */}
            <section className="claret-velvet-hero relative flex flex-col justify-between overflow-hidden rounded-none border-0 border-b border-[#C9A45C]/35 p-6 text-[#FAF8F4] sm:p-8 lg:col-span-5 lg:border-b-0 lg:border-r">
              <div className="hero-orbit-ring pointer-events-none opacity-60" aria-hidden="true" />

              {/* Subtle 18K Starlight Motes */}
              <span
                aria-hidden="true"
                className="luxury-starlight-mote h-1.5 w-1.5"
                style={{ top: '16%', right: '18%', ['--mote-dur' as string]: '7.5s' }}
              />
              <span
                aria-hidden="true"
                className="luxury-starlight-mote h-1 w-1"
                style={{ bottom: '24%', left: '14%', ['--mote-dur' as string]: '9s' }}
              />

              <div>
                {/* WL Monogram Plaque + Wordmark */}
                <div className="flex items-center gap-3">
                  <div className="wl-monogram-plaque flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border border-[#C9A45C]/60 bg-[#0E0E10] text-[#E6CA8A] shadow-[inset_0_1px_0_rgba(246,234,202,0.3),0_8px_20px_-6px_rgba(0,0,0,0.6)]">
                    <span className="font-display text-[14px] font-semibold leading-none tracking-tight">
                      WL
                    </span>
                  </div>
                  <div>
                    <div className="font-display text-[17px] font-semibold uppercase leading-none tracking-[0.18em] text-[#FAF8F4]">
                      WHYLINE
                    </div>
                    <div className="mt-1 text-[10.5px] font-medium uppercase tracking-[0.16em] text-[#E6CA8A]/85">
                      Executive Deal Intelligence
                    </div>
                  </div>
                </div>

                {/* Editorial Statement */}
                <h1 className="mt-6 font-display text-[26px] font-medium leading-[1.15] tracking-tight text-[#FAF8F4] sm:text-[30px] lg:mt-8">
                  Walk into every boardroom{' '}
                  <span className="text-[#E6CA8A]">already prepared.</span>
                </h1>
                <p className="mt-3 text-[13px] leading-relaxed text-[#D8D0C4]/85">
                  Account-first deal briefs, Gulf Arabic &amp; English voice debriefs, and
                  evidence-backed qualification crafted for enterprise revenue teams.
                </p>
              </div>

              {/* Trust Pillars (Compact on mobile, airy on desktop) */}
              <div className="mt-6 space-y-2.5 border-t border-[#C9A45C]/25 pt-5 lg:mt-8">
                {TRUST_PILLARS.map((pillar) => (
                  <div key={pillar.title} className="flex items-start gap-2.5">
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#C9A45C]/50 bg-[#C9A45C]/15 text-[#E6CA8A]">
                      <Check className="h-2.5 w-2.5 stroke-[2.8]" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold leading-tight text-[#FAF8F4]">
                        {pillar.title}
                      </div>
                      <p className="mt-0.5 hidden text-[11.5px] leading-snug text-[#D8D0C4]/75 sm:block">
                        {pillar.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* RIGHT PANEL: Sleek Frosted Travertine Silk Google SSO Console */}
            <section className="flex flex-col justify-center bg-gradient-to-br from-[#FFFFFF]/75 via-[#FCFBF8]/70 to-[#F7F4EE]/65 p-7 sm:p-11 lg:col-span-7">
              <div className="mx-auto w-full max-w-[400px]">
                {/* Setup Status Pill ONLY when Client ID is missing */}
                {!clientId && (
                  <div className="mb-3">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A45C]/50 bg-[#FBF5E8]/95 px-2.5 py-1 text-[11px] font-semibold text-[#7D5E22]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#C9A45C]" />
                      Google SSO setup required
                    </span>
                  </div>
                )}

                {/* Sleek Centered Sign-In Title */}
                <h2 className="text-center font-display text-[26px] font-semibold leading-tight text-[#111114] sm:text-[30px]">
                  Sign in with Google
                </h2>

                {!clientId && (
                  <p className="mt-2 text-center text-[13px] leading-relaxed text-[#5C5750]">
                    Connect your Google OAuth 2.0 Web Client ID to sign in.
                  </p>
                )}

                <hr className="luxury-divider my-6" />

                {/* Error Alert */}
                {errorMessage && (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#8A5634]/35 bg-[#FDF4EE]/95 px-3.5 py-2.5 text-[12px] text-[#6E3B1D]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#8A5634]" />
                    <div className="min-w-0 flex-1 leading-snug">{errorMessage}</div>
                    <button
                      type="button"
                      onClick={() => setErrorMessage(null)}
                      aria-label="Dismiss error"
                      className="shrink-0 rounded p-0.5 text-[#8A5634]/80 hover:text-[#6E3B1D] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* PRIMARY AREA: Standard Google OAuth 2.0 Full-Page Redirect Button (100% iOS Safari & Mobile Reliable) */}
                {clientId ? (
                  <div className="space-y-4">
                    <button
                      type="button"
                      onClick={handleGoogleSignInClick}
                      disabled={verifying || redirecting}
                      className="group relative flex min-h-[54px] w-full items-center justify-center gap-3 rounded-2xl border border-[#D8D0C4] bg-white px-5 py-3.5 text-[14.5px] font-semibold text-[#111114] shadow-[0_12px_32px_-16px_rgba(14,14,16,0.18),inset_0_1px_0_rgba(255,255,255,1)] transition hover:border-[#C9A45C]/75 hover:bg-[#FCFBF8] hover:shadow-[0_16px_36px_-14px_rgba(14,14,16,0.22)] active:scale-[0.99] disabled:opacity-75 cursor-pointer"
                    >
                      {verifying || redirecting ? (
                        <>
                          <Loader2 className="h-4.5 w-4.5 animate-spin text-[#9A742B]" />
                          <span>
                            {verifying ? 'Verifying Google account…' : 'Connecting to Google…'}
                          </span>
                        </>
                      ) : (
                        <>
                          <svg
                            className="h-5 w-5 shrink-0"
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                          >
                            <path
                              fill="#4285F4"
                              d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                            />
                            <path
                              fill="#34A853"
                              d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                            />
                            <path
                              fill="#FBBC05"
                              d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                            />
                            <path
                              fill="#EA4335"
                              d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                            />
                          </svg>
                          <span>Sign in with Google</span>
                        </>
                      )}
                    </button>

                    {/* Runtime Client ID controls (only when configured via localStorage) */}
                    {isRuntimeOverride && (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[#736C63]">
                        <span className="truncate font-mono text-[10.5px]">
                          ID: {clientId.slice(0, 18)}…{clientId.slice(-12)}
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setDraftClientId(clientId);
                              setSetupDrawerOpen((v) => !v);
                            }}
                            className="font-semibold text-[#8F6B29] hover:text-[#111114] cursor-pointer"
                          >
                            Change ID
                          </button>
                          <button
                            type="button"
                            onClick={handleClearRuntimeClientId}
                            className="font-medium text-[#736C63] hover:text-[#111114] cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Optional edit drawer when changing runtime Client ID */}
                    {isRuntimeOverride && setupDrawerOpen && (
                      <form
                        onSubmit={handleSaveRuntimeClientId}
                        className="glass-inset animate-accordion space-y-3 rounded-2xl p-4"
                      >
                        <label
                          htmlFor="whyline-google-client-id-edit"
                          className="block text-[11.5px] font-semibold text-[#111114]"
                        >
                          Update Google OAuth Client ID
                        </label>
                        <input
                          id="whyline-google-client-id-edit"
                          type="text"
                          value={draftClientId}
                          onChange={(e) => setDraftClientId(e.target.value)}
                          placeholder="1234567890-xxxxx.apps.googleusercontent.com"
                          className="w-full rounded-xl border border-[#C9A45C]/35 bg-white/95 px-3 py-2 font-mono text-[12px] text-[#111114] placeholder:text-[#9B9388] outline-none focus:border-[#C9A45C]"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSetupDrawerOpen(false)}
                            className="btn-parchment compact-pill rounded-lg px-3 py-1.5 text-[11.5px] font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="btn-claret compact-pill rounded-lg px-3.5 py-1.5 text-[11.5px] font-semibold cursor-pointer"
                          >
                            Save &amp; Reload Button
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                ) : (
                  /* UNCONFIGURED STATE: Setup Required + Expandable Client ID Input */
                  <div className="space-y-3.5">
                    {/* Expandable Paste Google OAuth Client ID Drawer */}
                    <div className="glass-inset overflow-hidden rounded-2xl">
                      <button
                        type="button"
                        aria-expanded={setupDrawerOpen}
                        onClick={() => setSetupDrawerOpen((v) => !v)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white/60 cursor-pointer"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#C9A45C]/40 bg-[#FBF5E8] text-[#8F6B29]">
                            <KeyRound className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-[#111114]">
                              Paste Google OAuth Client ID
                            </div>
                            <div className="text-[11.5px] text-[#5C5750]">
                              Activate real Google SSO immediately without restarting Vite
                            </div>
                          </div>
                        </div>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-[#5C5750] transition-transform ${
                            setupDrawerOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {setupDrawerOpen && (
                        <form
                          onSubmit={handleSaveRuntimeClientId}
                          className="animate-accordion space-y-3 border-t border-[#C9A45C]/25 bg-white/55 px-4 py-4"
                        >
                          <div>
                            <label
                              htmlFor="whyline-google-client-id"
                              className="block text-[11.5px] font-semibold text-[#111114]"
                            >
                              Google Web Application OAuth Client ID
                            </label>
                            <input
                              id="whyline-google-client-id"
                              type="text"
                              value={draftClientId}
                              onChange={(e) => setDraftClientId(e.target.value)}
                              placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                              className="mt-1.5 w-full rounded-xl border border-[#C9A45C]/35 bg-white px-3 py-2.5 font-mono text-[12px] text-[#111114] placeholder:text-[#9B9388] outline-none focus:border-[#C9A45C] focus:ring-2 focus:ring-[#C9A45C]/20"
                            />
                            {draftClientId.trim() && !isLikelyGoogleClientId(draftClientId) && (
                              <p className="mt-1 text-[11px] text-[#8A5634]">
                                Tip: Google Web Client IDs typically end in{' '}
                                <span className="font-mono">.apps.googleusercontent.com</span>.
                              </p>
                            )}
                          </div>

                          {/* Authorized JS Origin Helper */}
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C9A45C]/25 bg-[#FAF8F4] px-3 py-2 text-[11px]">
                            <div className="min-w-0">
                              <span className="font-semibold text-[#5C5750]">
                                Authorized JS origin:{' '}
                              </span>
                              <span className="font-mono font-semibold text-[#111114]">
                                {currentOrigin}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={handleCopyOrigin}
                              className="compact-pill inline-flex items-center gap-1 rounded-md border border-[#C9A45C]/35 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-[#111114] hover:border-[#C9A45C] cursor-pointer"
                            >
                              {copiedOrigin ? (
                                <>
                                  <Check className="h-3 w-3 text-[#14533C]" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3 text-[#8F6B29]" />
                                  Copy
                                </>
                              )}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <span className="text-[11px] text-[#736C63]">
                              Saved locally · or set <code className="font-mono">VITE_GOOGLE_CLIENT_ID</code>
                            </span>
                            <button
                              type="submit"
                              className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12px] font-semibold cursor-pointer"
                            >
                              Activate Google Sign-In
                              <ArrowRight className="h-3.5 w-3.5 text-[#E6CA8A]" />
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
