import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Mail,
  Sparkles,
  X,
} from 'lucide-react';
import {
  clearRuntimeGoogleClientId,
  completeMicrosoftOAuthSignIn,
  consumeGoogleOAuthRedirectHash,
  consumeMicrosoftOAuthRedirectQuery,
  getEffectiveGoogleClientId,
  getEffectiveMicrosoftClientId,
  getEnvGoogleClientId,
  GoogleAuthUser,
  isLikelyGoogleClientId,
  requestWorkEmailCode,
  saveRuntimeGoogleClientId,
  startGoogleOAuthRedirect,
  startMicrosoftOAuthRedirect,
  verifyGoogleCredential,
  verifyWorkEmailCode,
  WorkEmailCodeResponse,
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
  const [redirectingGoogle, setRedirectingGoogle] = useState<boolean>(false);
  const [verifyingGoogle, setVerifyingGoogle] = useState<boolean>(false);
  const [redirectingMicrosoft, setRedirectingMicrosoft] = useState<boolean>(false);
  const [verifyingMicrosoft, setVerifyingMicrosoft] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedOrigin, setCopiedOrigin] = useState<boolean>(false);

  // Universal Work-Email 2-step authentication state
  const [emailStep, setEmailStep] = useState<'request' | 'verify'>('request');
  const [workEmail, setWorkEmail] = useState<string>('');
  const [fullName, setFullName] = useState<string>('');
  const [verificationCode, setVerificationCode] = useState<string>('');
  const [emailChallenge, setEmailChallenge] = useState<WorkEmailCodeResponse | null>(null);
  const [requestingCode, setRequestingCode] = useState<boolean>(false);
  const [verifyingCode, setVerifyingCode] = useState<boolean>(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  const consumedHashRef = useRef<{
    result: NonNullable<ReturnType<typeof consumeGoogleOAuthRedirectHash>>;
    verifyPromise?: Promise<GoogleAuthUser>;
  } | null>(null);

  const consumedMicrosoftRef = useRef<{
    result: NonNullable<ReturnType<typeof consumeMicrosoftOAuthRedirectQuery>>;
    verifyPromise?: Promise<GoogleAuthUser>;
  } | null>(null);

  const microsoftClientId = getEffectiveMicrosoftClientId();
  const isRuntimeOverride = !envClientId && Boolean(clientId);
  const isBusy =
    verifyingGoogle ||
    redirectingGoogle ||
    verifyingMicrosoft ||
    redirectingMicrosoft ||
    requestingCode ||
    verifyingCode;
  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';

  // Complete standard Google OAuth 2.0 / OIDC full-page redirect when `#id_token=...` returns.
  // Guard consumed hash in a ref so React 18/19 StrictMode double-invocation does not lose the token
  // after pass 1 clears `window.location.hash` and cancels its effect callback.
  useEffect(() => {
    if (!consumedHashRef.current) {
      const googleResult = consumeGoogleOAuthRedirectHash();
      if (googleResult) {
        consumedHashRef.current = { result: googleResult };
      }
    }

    const pending = consumedHashRef.current;
    if (!pending) return;

    const { result: hashResult } = pending;

    if (hashResult.error) {
      setErrorMessage(hashResult.error);
      return;
    }

    if (!hashResult.idToken) {
      consumedHashRef.current = null;
      return;
    }

    let cancelled = false;
    setVerifyingGoogle(true);
    setErrorMessage(null);

    if (!pending.verifyPromise) {
      pending.verifyPromise = verifyGoogleCredential(
        hashResult.idToken,
        clientId || undefined
      );
    }

    void pending.verifyPromise
      .then((user) => {
        if (!cancelled) {
          consumedHashRef.current = null;
          onAuthenticatedRef.current(user);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          consumedHashRef.current = null;
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Unable to verify Google Sign-In. Please try again.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setVerifyingGoogle(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clientId]);

  // Complete Microsoft Entra ID OAuth 2.0 Auth Code + PKCE callback when `?code=...&state=microsoft:...` returns.
  useEffect(() => {
    if (!consumedMicrosoftRef.current) {
      const msResult = consumeMicrosoftOAuthRedirectQuery();
      if (msResult) {
        consumedMicrosoftRef.current = { result: msResult };
      }
    }

    const pending = consumedMicrosoftRef.current;
    if (!pending) return;

    const { result: msCallback } = pending;
    if (msCallback.error) {
      setErrorMessage(msCallback.error);
      consumedMicrosoftRef.current = null;
      return;
    }

    if (!msCallback.code || !msCallback.codeVerifier) {
      consumedMicrosoftRef.current = null;
      return;
    }

    let cancelled = false;
    setVerifyingMicrosoft(true);
    setErrorMessage(null);

    if (!pending.verifyPromise) {
      pending.verifyPromise = completeMicrosoftOAuthSignIn({
        code: msCallback.code,
        codeVerifier: msCallback.codeVerifier,
        nonce: msCallback.nonce,
        clientId: microsoftClientId,
      });
    }

    void pending.verifyPromise
      .then((user) => {
        if (!cancelled) {
          consumedMicrosoftRef.current = null;
          onAuthenticatedRef.current(user);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          consumedMicrosoftRef.current = null;
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'Unable to complete Microsoft Sign-In. Please try again.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setVerifyingMicrosoft(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [microsoftClientId]);

  // Auto-focus 6-digit code input upon entering Step 2
  useEffect(() => {
    if (emailStep === 'verify') {
      const timer = window.setTimeout(() => {
        codeInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [emailStep]);

  const handleGoogleSignInClick = () => {
    consumedHashRef.current = null;
    if (!clientId) {
      setSetupDrawerOpen(true);
      return;
    }
    setErrorMessage(null);
    setRedirectingGoogle(true);
    try {
      startGoogleOAuthRedirect(clientId);
    } catch (err) {
      setRedirectingGoogle(false);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start Google Sign-In. Please try again.'
      );
    }
  };

  const handleMicrosoftSignInClick = async () => {
    consumedMicrosoftRef.current = null;
    setErrorMessage(null);
    setRedirectingMicrosoft(true);
    try {
      await startMicrosoftOAuthRedirect(microsoftClientId);
    } catch (err) {
      setRedirectingMicrosoft(false);
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start Microsoft Sign-In. Please try again.'
      );
    }
  };

  const handleSaveRuntimeClientId = (e: React.FormEvent) => {
    e.preventDefault();
    consumedHashRef.current = null;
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
    consumedHashRef.current = null;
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

  const handleRequestWorkEmailCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedEmail = workEmail.trim().toLowerCase();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMessage('Please enter a valid corporate work email address (e.g. name@company.com).');
      return;
    }

    setErrorMessage(null);
    setResendNotice(null);
    setRequestingCode(true);

    try {
      const response = await requestWorkEmailCode(trimmedEmail, fullName.trim() || undefined);
      setWorkEmail(response.email);
      setEmailChallenge(response);
      setVerificationCode('');
      setEmailStep('verify');
      if (e === undefined) {
        setResendNotice('A fresh 6-digit code has been generated.');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to send sign-in code. Please try again.'
      );
    } finally {
      setRequestingCode(false);
    }
  };

  const handleVerifyWorkEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailChallenge) {
      setErrorMessage('Verification session expired. Please request a new code.');
      setEmailStep('request');
      return;
    }

    const digits = verificationCode.replace(/\D/g, '').slice(0, 6);
    if (digits.length !== 6) {
      setErrorMessage('Enter the 6-digit verification code to continue.');
      return;
    }

    setErrorMessage(null);
    setResendNotice(null);
    setVerifyingCode(true);

    try {
      const user = await verifyWorkEmailCode({
        email: emailChallenge.email,
        code: digits,
        challengeToken: emailChallenge.challengeToken,
        fullName: fullName.trim() || undefined,
      });
      onAuthenticatedRef.current(user);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Verification failed. Please check your 6-digit code and try again.'
      );
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleChangeEmail = () => {
    setEmailStep('request');
    setEmailChallenge(null);
    setVerificationCode('');
    setErrorMessage(null);
    setResendNotice(null);
  };

  const handleFillPilotCode = () => {
    if (!emailChallenge?.pilotCode) return;
    setVerificationCode(emailChallenge.pilotCode);
    setErrorMessage(null);
    codeInputRef.current?.focus();
  };

  return (
    <div className="auth-canvas relative flex min-h-[100dvh] w-full flex-col overflow-x-clip overflow-y-auto text-[#111827]">
      {/* Subtle Geography-Neutral Editorial Grain */}
      <div
        className="pearl-grain pointer-events-none fixed inset-0 z-0 [contain:strict]"
        aria-hidden="true"
      />

      {/* Centered Editorial Sign-In Card */}
      <main className="relative z-10 mx-auto flex w-full max-w-[960px] flex-1 flex-col items-center justify-center px-4 py-6 sm:px-6 sm:py-10">
        <div className="glass-dock animate-glass-in w-full overflow-hidden rounded-[22px] shadow-[0_24px_60px_-24px_rgba(17,15,24,0.22)]">
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* LEFT PANEL: Clean Executive Obsidian Brand Panel */}
            <section className="claret-velvet-hero relative flex flex-col justify-between overflow-hidden rounded-none border-0 border-b border-[#8B5CF6]/30 p-6 text-[#F8F9FC] sm:p-8 lg:col-span-5 lg:border-b-0 lg:border-r">
              <div>
                {/* WL Monogram Plaque + Wordmark */}
                <div className="flex items-center gap-3">
                  <div className="wl-monogram-plaque flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] border border-[#8B5CF6]/60 bg-[#110F18] text-[#C4B5FD] shadow-[inset_0_1px_0_rgba(233,227,252,0.3),0_8px_20px_-6px_rgba(0,0,0,0.6)]">
                    <span className="font-display text-[14px] font-semibold leading-none tracking-tight">
                      WL
                    </span>
                  </div>
                  <div>
                    <div className="font-display text-[17px] font-semibold uppercase leading-none tracking-[0.18em] text-[#F8F9FC]">
                      WHYLINE
                    </div>
                    <div className="mt-1 text-[10.5px] font-medium uppercase tracking-[0.16em] text-[#C4B5FD]/85">
                      Executive Deal Intelligence
                    </div>
                  </div>
                </div>

                {/* Editorial Statement */}
                <h1 className="mt-6 font-display text-[26px] font-medium leading-[1.15] tracking-tight text-[#F8F9FC] sm:text-[30px] lg:mt-8">
                  Walk into every boardroom{' '}
                  <span className="text-[#C4B5FD]">already prepared.</span>
                </h1>
                <p className="mt-3 text-[13px] leading-relaxed text-[#ECEEF4]/85">
                  Account-first deal briefs, Gulf Arabic &amp; English voice debriefs, and
                  evidence-backed qualification crafted for enterprise revenue teams.
                </p>
              </div>

              {/* Trust Pillars (Compact on mobile, airy on desktop) */}
              <div className="mt-6 space-y-2.5 border-t border-[#8B5CF6]/25 pt-5 lg:mt-8">
                {TRUST_PILLARS.map((pillar) => (
                  <div key={pillar.title} className="flex items-start gap-2.5">
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#8B5CF6]/50 bg-[#8B5CF6]/15 text-[#C4B5FD]">
                      <Check className="h-2.5 w-2.5 stroke-[2.8]" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold leading-tight text-[#F8F9FC]">
                        {pillar.title}
                      </div>
                      <p className="mt-0.5 hidden text-[11.5px] leading-snug text-[#ECEEF4]/75 sm:block">
                        {pillar.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* RIGHT PANEL: Frosted Sign-In Console (Google Workspace + Universal Work Email) */}
            <section className="flex flex-col justify-center bg-white/88 backdrop-blur-xl p-7 sm:p-11 lg:col-span-7">
              <div className="mx-auto w-full max-w-[400px]">
                {/* Sleek Centered Sign-In Title */}
                <h2 className="text-center font-display text-[26px] font-semibold leading-tight text-[#111827] sm:text-[30px]">
                  Sign in to WhyLine
                </h2>
                <p className="mt-2 text-center text-[13px] leading-relaxed text-[#4B5563]">
                  Sign in with Google, Microsoft 365, or any corporate work email.
                </p>

                <hr className="luxury-divider my-5" />

                {/* Error Alert */}
                {errorMessage && (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#6D28D9]/35 bg-[#F3EFFE]/95 px-3.5 py-2.5 text-[12px] text-[#51228C]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#6D28D9]" />
                    <div className="min-w-0 flex-1 leading-snug">{errorMessage}</div>
                    <button
                      type="button"
                      onClick={() => setErrorMessage(null)}
                      aria-label="Dismiss error"
                      className="shrink-0 rounded p-0.5 text-[#6D28D9]/80 hover:text-[#51228C] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* GOOGLE WORKSPACE SSO */}
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={handleGoogleSignInClick}
                    disabled={isBusy}
                    className="group relative flex min-h-[52px] w-full items-center justify-center gap-3 rounded-2xl border border-[#ECEEF4] bg-white px-5 py-3 text-[14.5px] font-semibold text-[#111827] shadow-[0_12px_32px_-16px_rgba(17,15,24,0.18),inset_0_1px_0_rgba(255,255,255,1)] transition hover:border-[#8B5CF6]/75 hover:bg-[#F3EFFE] hover:shadow-[0_16px_36px_-14px_rgba(17,15,24,0.22)] active:scale-[0.99] disabled:opacity-75 cursor-pointer"
                  >
                    {verifyingGoogle || redirectingGoogle ? (
                      <>
                        <Loader2 className="h-4.5 w-4.5 animate-spin text-[#7C3AED]" />
                        <span>
                          {verifyingGoogle
                            ? 'Verifying Google account…'
                            : 'Connecting to Google…'}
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
                        <span>Continue with Google</span>
                      </>
                    )}
                  </button>

                  {/* MICROSOFT ENTRA ID (WORK & PERSONAL ACCOUNTS) SSO */}
                  <button
                    type="button"
                    onClick={() => void handleMicrosoftSignInClick()}
                    disabled={isBusy}
                    className="group relative flex min-h-[52px] w-full items-center justify-center gap-3 rounded-2xl border border-[#ECEEF4] bg-white px-5 py-3 text-[14.5px] font-semibold text-[#111827] shadow-[0_12px_32px_-16px_rgba(17,15,24,0.18),inset_0_1px_0_rgba(255,255,255,1)] transition hover:border-[#8B5CF6]/75 hover:bg-[#F3EFFE] hover:shadow-[0_16px_36px_-14px_rgba(17,15,24,0.22)] active:scale-[0.99] disabled:opacity-75 cursor-pointer"
                  >
                    {verifyingMicrosoft || redirectingMicrosoft ? (
                      <>
                        <Loader2 className="h-4.5 w-4.5 animate-spin text-[#7C3AED]" />
                        <span>
                          {verifyingMicrosoft
                            ? 'Verifying Microsoft account…'
                            : 'Connecting to Microsoft…'}
                        </span>
                      </>
                    ) : (
                      <>
                        <svg
                          className="h-5 w-5 shrink-0"
                          viewBox="0 0 21 21"
                          aria-hidden="true"
                        >
                          <rect x="1" y="1" width="9" height="9" fill="#F25022" />
                          <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
                          <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
                          <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
                        </svg>
                        <span>Continue with Microsoft</span>
                      </>
                    )}
                  </button>

                  {/* Runtime Google Client ID controls (only when configured via localStorage) */}
                  {isRuntimeOverride && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[#6B7280]">
                      <span className="truncate font-mono text-[10.5px]">
                        Google ID: {clientId.slice(0, 14)}…{clientId.slice(-10)}
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setDraftClientId(clientId);
                            setSetupDrawerOpen((v) => !v);
                          }}
                          className="font-semibold text-[#6D28D9] hover:text-[#111827] cursor-pointer"
                        >
                          Change ID
                        </button>
                        <button
                          type="button"
                          onClick={handleClearRuntimeClientId}
                          className="font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Google OAuth Client ID Setup / Edit Drawer */}
                  {(!clientId || isRuntimeOverride) && (
                    <div>
                      {!clientId && (
                        <div className="glass-inset overflow-hidden rounded-2xl">
                          <button
                            type="button"
                            aria-expanded={setupDrawerOpen}
                            onClick={() => setSetupDrawerOpen((v) => !v)}
                            className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-white/60 cursor-pointer"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#8B5CF6]/40 bg-[#F3EFFE] text-[#6D28D9]">
                                <KeyRound className="h-3.5 w-3.5" />
                              </span>
                              <div className="min-w-0">
                                <div className="text-[12px] font-semibold text-[#111827]">
                                  Configure Google OAuth Client ID
                                </div>
                                <div className="text-[10.5px] text-[#4B5563]">
                                  Paste your Google Web Client ID or set VITE_GOOGLE_CLIENT_ID
                                </div>
                              </div>
                            </div>
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 text-[#4B5563] transition-transform ${
                                setupDrawerOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>

                          {setupDrawerOpen && (
                            <form
                              onSubmit={handleSaveRuntimeClientId}
                              className="animate-accordion space-y-3 border-t border-[#8B5CF6]/25 bg-white/55 px-4 py-4"
                            >
                              <div>
                                <label
                                  htmlFor="whyline-google-client-id"
                                  className="block text-[11.5px] font-semibold text-[#111827]"
                                >
                                  Google Web Application OAuth Client ID
                                </label>
                                <input
                                  id="whyline-google-client-id"
                                  type="text"
                                  value={draftClientId}
                                  onChange={(e) => setDraftClientId(e.target.value)}
                                  placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                                  className="mt-1.5 w-full rounded-xl border border-[#8B5CF6]/35 bg-white px-3 py-2.5 font-mono text-[12px] text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20"
                                />
                                {draftClientId.trim() && !isLikelyGoogleClientId(draftClientId) && (
                                  <p className="mt-1 text-[11px] text-[#6D28D9]">
                                    Tip: Google Web Client IDs typically end in{' '}
                                    <span className="font-mono">.apps.googleusercontent.com</span>.
                                  </p>
                                )}
                              </div>

                              {/* Authorized JS Origin Helper */}
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#8B5CF6]/25 bg-[#F8F9FC] px-3 py-2 text-[11px]">
                                <div className="min-w-0">
                                  <span className="font-semibold text-[#4B5563]">
                                    Authorized JS origin:{' '}
                                  </span>
                                  <span className="font-mono font-semibold text-[#111827]">
                                    {currentOrigin}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={handleCopyOrigin}
                                  className="compact-pill inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/35 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-[#111827] hover:border-[#8B5CF6] cursor-pointer"
                                >
                                  {copiedOrigin ? (
                                    <>
                                      <Check className="h-3 w-3 text-[#12804A]" />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3 text-[#6D28D9]" />
                                      Copy
                                    </>
                                  )}
                                </button>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                <span className="text-[11px] text-[#6B7280]">
                                  Saved locally · or set <code className="font-mono">VITE_GOOGLE_CLIENT_ID</code>
                                </span>
                                <button
                                  type="submit"
                                  className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12px] font-semibold cursor-pointer"
                                >
                                  Activate Google Sign-In
                                  <ArrowRight className="h-3.5 w-3.5 text-[#C4B5FD]" />
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )}

                      {isRuntimeOverride && setupDrawerOpen && (
                        <form
                          onSubmit={handleSaveRuntimeClientId}
                          className="glass-inset animate-accordion space-y-3 rounded-2xl p-4"
                        >
                          <label
                            htmlFor="whyline-google-client-id-edit"
                            className="block text-[11.5px] font-semibold text-[#111827]"
                          >
                            Update Google OAuth Client ID
                          </label>
                          <input
                            id="whyline-google-client-id-edit"
                            type="text"
                            value={draftClientId}
                            onChange={(e) => setDraftClientId(e.target.value)}
                            placeholder="1234567890-xxxxx.apps.googleusercontent.com"
                            className="w-full rounded-xl border border-[#8B5CF6]/35 bg-white/95 px-3 py-2 font-mono text-[12px] text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]"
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
                  )}
                </div>

                {/* SLEEK DIVIDER */}
                <div className="my-5 flex items-center gap-3" aria-hidden="true">
                  <div className="h-px flex-1 bg-gradient-to-r from-transparent via-[#D1D5DB] to-[#D1D5DB]" />
                  <span className="text-[11px] font-medium tracking-[0.04em] text-[#6B7280]">
                    or sign in with work email
                  </span>
                  <div className="h-px flex-1 bg-gradient-to-l from-transparent via-[#D1D5DB] to-[#D1D5DB]" />
                </div>

                {/* UNIVERSAL WORK-EMAIL 2-STEP SIGN-IN FORM */}
                {emailStep === 'request' ? (
                  <form onSubmit={handleRequestWorkEmailCode} className="space-y-3" noValidate>
                    <div>
                      <label
                        htmlFor="whyline-work-email"
                        className="block text-[11.5px] font-semibold text-[#374151]"
                      >
                        Work email
                      </label>
                      <div className="relative mt-1.5">
                        <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                        <input
                          id="whyline-work-email"
                          type="email"
                          autoComplete="email"
                          value={workEmail}
                          onChange={(e) => setWorkEmail(e.target.value)}
                          disabled={isBusy}
                          placeholder="name@company.com"
                          className="w-full rounded-xl border border-[#D8DCE6] bg-white py-2.5 pl-10 pr-3.5 text-[13.5px] text-[#111827] placeholder:text-[#9CA3AF] shadow-[inset_0_1px_2px_rgba(17,15,24,0.03)] outline-none transition focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20 disabled:opacity-60"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="whyline-full-name"
                        className="flex items-center justify-between text-[11.5px] font-semibold text-[#374151]"
                      >
                        <span>Full name</span>
                        <span className="font-normal text-[#9CA3AF]">Optional</span>
                      </label>
                      <input
                        id="whyline-full-name"
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        disabled={isBusy}
                        placeholder="e.g. Yann Dupont"
                        className="mt-1.5 w-full rounded-xl border border-[#D8DCE6] bg-white px-3.5 py-2 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] shadow-[inset_0_1px_2px_rgba(17,15,24,0.03)] outline-none transition focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20 disabled:opacity-60"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isBusy || !workEmail.trim()}
                      className="btn-claret flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-5 py-3 text-[13.5px] font-semibold transition active:scale-[0.99] disabled:opacity-60 cursor-pointer"
                    >
                      {requestingCode ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin text-[#C4B5FD]" />
                          <span>Sending sign-in code…</span>
                        </>
                      ) : (
                        <>
                          <span>Send sign-in code</span>
                          <ArrowRight className="h-4 w-4 text-[#C4B5FD]" />
                        </>
                      )}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyWorkEmailCode} className="space-y-3.5">
                    {/* Email Badge + Change Email Link */}
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[#8B5CF6]/25 bg-[#F8F9FC] px-3.5 py-2.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <Mail className="h-3.5 w-3.5 shrink-0 text-[#6D28D9]" />
                        <span className="truncate text-[12.5px] font-semibold text-[#111827]">
                          {emailChallenge?.email || workEmail}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleChangeEmail}
                        disabled={isBusy}
                        className="shrink-0 text-[11.5px] font-semibold text-[#6D28D9] hover:text-[#111827] disabled:opacity-50 cursor-pointer"
                      >
                        Change email
                      </button>
                    </div>

                    {/* Delivery Confirmation OR Pilot Preview Callout */}
                    {emailChallenge?.delivery === 'pilot_preview' && emailChallenge.pilotCode ? (
                      <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#F3EFFE]/85 px-3.5 py-3">
                        <div className="flex items-start gap-2 text-[11.5px] leading-snug text-[#4C1D95]">
                          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
                          <span>
                            {emailChallenge.notice ||
                              'Pilot mode: enter the 6-digit verification code below to sign in.'}
                          </span>
                        </div>
                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-[#8B5CF6]/30 bg-white px-3 py-2">
                          <span className="font-mono text-[17px] font-bold tracking-[0.26em] text-[#110F18]">
                            {emailChallenge.pilotCode}
                          </span>
                          <button
                            type="button"
                            onClick={handleFillPilotCode}
                            className="compact-pill inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2.5 py-1 text-[11px] font-semibold text-[#5B21B6] transition hover:bg-[#EDE9FE] cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                            Fill code
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[12px] leading-relaxed text-[#4B5563]">
                        We sent a 6-digit verification code to{' '}
                        <span className="font-semibold text-[#111827]">
                          {emailChallenge?.email || workEmail}
                        </span>
                        . It expires in 10 minutes.
                      </p>
                    )}

                    {resendNotice && (
                      <div className="text-[11.5px] font-medium text-[#12804A]">
                        {resendNotice}
                      </div>
                    )}

                    {/* 6-Digit Verification Code Input */}
                    <div>
                      <label
                        htmlFor="whyline-email-code"
                        className="block text-[11.5px] font-semibold text-[#374151]"
                      >
                        6-digit verification code
                      </label>
                      <input
                        ref={codeInputRef}
                        id="whyline-email-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={verificationCode}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                          setVerificationCode(digits);
                        }}
                        disabled={isBusy}
                        placeholder="000000"
                        className="mt-1.5 w-full rounded-xl border border-[#D8DCE6] bg-white px-4 py-3 text-center font-mono text-[20px] font-semibold tracking-[0.38em] text-[#111827] placeholder:tracking-[0.38em] placeholder:text-[#D1D5DB] shadow-[inset_0_1px_2px_rgba(17,15,24,0.03)] outline-none transition focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20 disabled:opacity-60"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isBusy || verificationCode.length < 6}
                      className="btn-claret flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-5 py-3 text-[13.5px] font-semibold transition active:scale-[0.99] disabled:opacity-60 cursor-pointer"
                    >
                      {verifyingCode ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin text-[#C4B5FD]" />
                          <span>Verifying code…</span>
                        </>
                      ) : (
                        <>
                          <span>Verify &amp; Sign In</span>
                          <ArrowRight className="h-4 w-4 text-[#C4B5FD]" />
                        </>
                      )}
                    </button>

                    <div className="flex items-center justify-between pt-0.5 text-[11.5px] text-[#6B7280]">
                      <span>Didn&apos;t receive a code?</span>
                      <button
                        type="button"
                        onClick={() => void handleRequestWorkEmailCode()}
                        disabled={isBusy}
                        className="font-semibold text-[#6D28D9] hover:text-[#111827] disabled:opacity-50 cursor-pointer"
                      >
                        {requestingCode ? 'Sending…' : 'Resend code'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
