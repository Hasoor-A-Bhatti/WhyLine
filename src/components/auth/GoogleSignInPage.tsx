import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  clearRuntimeGoogleClientId,
  createDemoAuthUser,
  getEffectiveGoogleClientId,
  getEnvGoogleClientId,
  GoogleAuthUser,
  isLikelyGoogleClientId,
  isStrictGoogleSsoRequired,
  saveRuntimeGoogleClientId,
  verifyGoogleCredential,
  waitForGoogleIdentityScript,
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
    detail: 'Nothing sends to a buyer or syncs to HubSpot without your explicit click.',
  },
  {
    title: 'Buyer-confirmed evidence',
    detail: 'Qualification criteria advance only when confirmed directly by the buyer.',
  },
];

export function GoogleSignInPage({ onAuthenticated }: GoogleSignInPageProps) {
  const envClientId = getEnvGoogleClientId();
  const strictSsoRequired = isStrictGoogleSsoRequired();

  const [clientId, setClientId] = useState<string>(() => getEffectiveGoogleClientId());
  const [setupDrawerOpen, setSetupDrawerOpen] = useState<boolean>(false);
  const [draftClientId, setDraftClientId] = useState<string>(() => getEffectiveGoogleClientId());
  const [gisState, setGisState] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [verifying, setVerifying] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedOrigin, setCopiedOrigin] = useState<boolean>(false);
  const [renderNonce, setRenderNonce] = useState<number>(0);

  const googleBtnHostRef = useRef<HTMLDivElement | null>(null);
  const googleBtnWrapperRef = useRef<HTMLDivElement | null>(null);
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  const isRuntimeOverride = !envClientId && Boolean(clientId);
  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';

  // Initialize Google Identity Services & render the real Google button whenever clientId is set
  useEffect(() => {
    if (!clientId) {
      setGisState('idle');
      return;
    }

    let cancelled = false;
    setGisState('loading');
    setErrorMessage(null);

    const mountGoogleButton = async () => {
      const loaded = await waitForGoogleIdentityScript(8000);
      if (cancelled) return;

      const gis = window.google?.accounts?.id;
      const host = googleBtnHostRef.current;
      if (!loaded || !gis || !host) {
        setGisState('unavailable');
        return;
      }

      try {
        gis.initialize({
          client_id: clientId,
          auto_select: false,
          cancel_on_tap_outside: true,
          context: 'signin',
          callback: async (response) => {
            if (cancelled) return;
            if (!response?.credential) {
              setErrorMessage('Google did not return an identity credential. Please try again.');
              return;
            }
            setVerifying(true);
            setErrorMessage(null);
            try {
              const user = await verifyGoogleCredential(response.credential, clientId);
              if (!cancelled) {
                onAuthenticatedRef.current(user);
              }
            } catch (err) {
              if (!cancelled) {
                setErrorMessage(
                  err instanceof Error ? err.message : 'Unable to verify Google Sign-In.'
                );
              }
            } finally {
              if (!cancelled) {
                setVerifying(false);
              }
            }
          },
        });

        host.innerHTML = '';
        const measuredWidth = googleBtnWrapperRef.current?.clientWidth || 340;
        const safeWidth = Math.max(240, Math.min(360, Math.floor(measuredWidth)));

        gis.renderButton(host, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width: safeWidth,
        });

        setGisState('ready');
      } catch (err) {
        if (!cancelled) {
          setGisState('unavailable');
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Could not initialize Google Sign-In with this Client ID.'
          );
        }
      }
    };

    void mountGoogleButton();

    return () => {
      cancelled = true;
    };
  }, [clientId, renderNonce]);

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
    setRenderNonce((n) => n + 1);
  };

  const handleClearRuntimeClientId = () => {
    clearRuntimeGoogleClientId();
    setClientId('');
    setDraftClientId('');
    setErrorMessage(null);
    setSetupDrawerOpen(true);
  };

  const handleContinueDemo = () => {
    if (strictSsoRequired) return;
    const demoUser = createDemoAuthUser();
    onAuthenticated(demoUser);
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

            {/* RIGHT PANEL: Frosted Travertine Silk Google SSO Console */}
            <section className="flex flex-col justify-between bg-gradient-to-br from-[#FFFFFF]/75 via-[#FCFBF8]/70 to-[#F7F4EE]/65 p-6 sm:p-9 lg:col-span-7">
              <div>
                {/* Top Eyebrow & Live Status Pill */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="eyebrow-rule">WORKSPACE ACCESS</span>
                  {clientId ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#14533C]/25 bg-[#EAF4EF]/90 px-2.5 py-1 text-[11px] font-semibold text-[#14533C]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#14533C]" />
                      Google SSO Ready
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A45C]/50 bg-[#FBF5E8]/95 px-2.5 py-1 text-[11px] font-semibold text-[#7D5E22]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#C9A45C]" />
                      Google SSO setup required
                    </span>
                  )}
                </div>

                {/* Sign-In Title */}
                <h2 className="mt-4 font-display text-[24px] font-semibold leading-tight text-[#111114] sm:text-[28px]">
                  Sign in with Google
                </h2>
                <p className="mt-1.5 text-[13px] leading-relaxed text-[#5C5750]">
                  {clientId
                    ? 'Authenticate with your Google Workspace or personal Google account to open your WhyLine deal desk.'
                    : 'Connect a Google OAuth 2.0 Web Client ID to enable single sign-on, or explore the workspace immediately in Local Demo Mode.'}
                </p>

                <hr className="luxury-divider my-5" />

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

                {/* PRIMARY AREA: Real Google Identity Services Sign-In Button (when configured) */}
                {clientId ? (
                  <div className="space-y-4">
                    <div className="glass-inset rounded-2xl p-4 sm:p-5">
                      <div className="mb-3 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#5C5750]">
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldCheck className="h-3.5 w-3.5 text-[#14533C]" />
                          Google Identity Services
                        </span>
                        <span className="rounded-md border border-[#C9A45C]/30 bg-white/80 px-2 py-0.5 text-[10px] font-medium text-[#736C63]">
                          {envClientId ? 'Env Configured' : 'Local Client ID'}
                        </span>
                      </div>

                      {/* Real GIS Button Mount Container */}
                      <div
                        ref={googleBtnWrapperRef}
                        className="relative flex min-h-[52px] w-full flex-col items-center justify-center rounded-xl border border-[#C9A45C]/25 bg-white/90 px-3 py-2.5 shadow-2xs"
                      >
                        {verifying ? (
                          <div className="flex items-center gap-2 py-1 text-[13px] font-semibold text-[#111114]">
                            <Loader2 className="h-4 w-4 animate-spin text-[#9A742B]" />
                            Verifying Google identity…
                          </div>
                        ) : (
                          <>
                            <div
                              ref={googleBtnHostRef}
                              className={`flex w-full items-center justify-center ${
                                gisState === 'ready' ? 'opacity-100' : 'opacity-0 absolute'
                              }`}
                            />
                            {gisState === 'loading' && (
                              <div className="flex items-center gap-2 py-1 text-[12.5px] font-medium text-[#5C5750]">
                                <Loader2 className="h-4 w-4 animate-spin text-[#C9A45C]" />
                                Loading Google Sign-In…
                              </div>
                            )}
                            {gisState === 'unavailable' && (
                              <div className="flex flex-col items-center gap-2 py-1 text-center">
                                <p className="text-[12px] font-medium text-[#5C5750]">
                                  Google Identity script could not load (check network or ad blocker).
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setRenderNonce((n) => n + 1)}
                                  className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold cursor-pointer"
                                >
                                  <RefreshCw className="h-3.5 w-3.5 text-[#9A742B]" />
                                  Retry Google Sign-In
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {/* Runtime Client ID controls (only when configured via localStorage) */}
                      {isRuntimeOverride && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#736C63]">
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
                    </div>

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

                    {/* Subtle Demo Mode link (hidden if VITE_REQUIRE_GOOGLE_SSO=true) */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px]">
                      {strictSsoRequired ? (
                        <span className="inline-flex items-center gap-1.5 font-medium text-[#5C5750]">
                          <Lock className="h-3.5 w-3.5 text-[#9A742B]" />
                          Google SSO enforced for this workspace
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={handleContinueDemo}
                          className="font-medium text-[#736C63] underline decoration-[#C9A45C]/50 underline-offset-4 transition hover:text-[#111114] cursor-pointer"
                        >
                          Continue in Local Demo Mode
                        </button>
                      )}
                      <span className="text-[11px] text-[#736C63]">
                        Verified via Google OAuth 2.0
                      </span>
                    </div>
                  </div>
                ) : (
                  /* UNCONFIGURED STATE: Setup Required + Expandable Client ID Input + Local Demo Mode */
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

                    {/* Clear Secondary CTA: Continue in Local Demo Mode (unless strict SSO enforced) */}
                    {!strictSsoRequired ? (
                      <button
                        type="button"
                        onClick={handleContinueDemo}
                        className="btn-parchment flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-[13px] font-semibold text-[#111114] cursor-pointer"
                      >
                        <Sparkles className="h-4 w-4 text-[#9A742B]" />
                        Continue in Local Demo Mode
                        <ArrowRight className="h-4 w-4 text-[#5C5750]" />
                      </button>
                    ) : (
                      <div className="rounded-xl border border-[#8A5634]/30 bg-[#FDF4EE]/90 px-4 py-3 text-[12px] text-[#6E3B1D]">
                        <div className="flex items-center gap-2 font-semibold">
                          <Lock className="h-3.5 w-3.5" />
                          Strict Google SSO Mode Enabled
                        </div>
                        <p className="mt-1 text-[11.5px] leading-snug">
                          Configure <code className="font-mono">VITE_GOOGLE_CLIENT_ID</code> or
                          paste your Google OAuth Client ID above to sign in.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Refined Security Footer */}
              <div className="mt-7 flex flex-wrap items-center justify-between gap-2 border-t border-[#C9A45C]/20 pt-4 text-[11px] text-[#736C63]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#9A742B]" />
                  Agents draft. You decide. The buyer confirms.
                </span>
                <span className="font-mono text-[10.5px] text-[#8F6B29]">
                  {currentOrigin.replace(/^https?:\/\//, '')}
                </span>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
