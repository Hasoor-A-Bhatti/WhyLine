import React, { useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import { GlassModal } from './UiPrimitives';
import { searchPublicSignals, setStoredExaKey } from '../../services/exaService';

interface ExaKeyModalProps {
  open: boolean;
  onClose: () => void;
  apiKey: string;
  onSaveKey: (key: string) => void;
}

export function ExaKeyModal({ open, onClose, apiKey, onSaveKey }: ExaKeyModalProps) {
  const [draft, setDraft] = useState(apiKey);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleSave = () => {
    setStoredExaKey(draft);
    onSaveKey(draft.trim());
    setTestResult(null);
    onClose();
  };

  const handleTest = async () => {
    if (!draft.trim()) {
      setTestResult({ ok: false, msg: 'Enter an Exa API key first to test live search.' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await searchPublicSignals('ADGM Abu Dhabi', 'adgm.com', draft.trim());
      setTestResult({
        ok: true,
        msg: `Connected! Exa returned ${res.signals.length} live public primary sources.`,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        msg: err instanceof Error ? err.message : 'Unable to connect to Exa API.',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title="Exa.ai API Configuration"
      subtitle="Power live public WhyNow signals, seller-domain account suggestions, and isolated People Finder."
    >
      <div className="space-y-4">
        <div className="glass-tint-sky rounded-2xl p-3.5 text-xs text-[#233b2e]">
          <div className="flex items-center gap-1.5 font-semibold text-[#1f593c]">
            <ShieldCheck className="h-4 w-4 text-[#2f7b55]" />
            Behaviour 13 Enforced at the API Layer
          </div>
          <p className="mt-1 leading-relaxed text-[#334f40]">
            WhyLine calls Exa.ai through two strictly isolated pipelines: <strong>Public Primary Sources</strong> (news,
            press releases, filings — excludes LinkedIn/Lusha/Apollo) for Pre-Call Briefs, and{' '}
            <strong>Outreach People Finder</strong> (never mixed into brief evidence).
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[#2d1b20]">
            Exa API Key (stored locally in browser)
          </label>
          <div className="relative">
            <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a7972]" />
            <input
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="exa-xxxxxxxxxxxxxxxxxxxxxxxx"
              className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] py-2.5 pl-10 pr-4 text-sm text-[#1c1013] placeholder:text-[#a69890] outline-none transition focus:border-[#541625]/50 focus:ring-4 focus:ring-[#541625]/10"
            />
          </div>
          <p className="mt-1.5 text-[11px] text-[#6c5b55]">
            Leave blank to run in full interactive Demo Mode, or paste your key from dashboard.exa.ai for live searches
            via the built-in Vite <code className="rounded bg-[#f2ede4] px-1 py-0.5 text-[#491120]">/api/exa</code> proxy.
          </p>
        </div>

        {testResult && (
          <div
            className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
              testResult.ok
                ? 'border-[#bedbc9] bg-[#e7f2ec] text-[#1f593c]'
                : 'border-[#e8c3cc] bg-[#faecef] text-[#8a223a]'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2f7b55]" />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#8a223a]" />
            )}
            <span>{testResult.msg}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e3dace] pt-3">
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#2d1b20] transition disabled:opacity-50 cursor-pointer"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-[#2f7b55]" />}
            Test Connection
          </button>

          <div className="flex items-center gap-2">
            {draft && (
              <button
                type="button"
                onClick={() => {
                  setDraft('');
                  setStoredExaKey('');
                  onSaveKey('');
                  setTestResult(null);
                }}
                className="rounded-[10px] px-3 py-2 text-xs font-semibold text-[#6c5b55] hover:bg-[#efe9df] hover:text-[#1c1013] cursor-pointer"
              >
                Clear Key
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              className="btn-claret rounded-[10px] px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Save &amp; Apply
            </button>
          </div>
        </div>
      </div>
    </GlassModal>
  );
}
