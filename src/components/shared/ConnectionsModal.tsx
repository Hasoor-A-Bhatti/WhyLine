import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Loader2,
  Mic,
  ShieldCheck,
  Sparkles,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  ApiConnectionsConfig,
  countConnectedServices,
  hasLiveHubspot,
  hasLiveLlm,
  hasLiveStt,
  testHubspotConnection,
} from '../../services/liveApiClient';
import { Behaviour13Badge, GlassModal } from './UiPrimitives';

type ConnectionsTab = 'search_ai' | 'voice_stt' | 'hubspot' | 'enrichment';

interface ConnectionsModalProps {
  open: boolean;
  onClose: () => void;
  config: ApiConnectionsConfig;
  onSaveConfig: (next: ApiConnectionsConfig) => void;
}

function SecretInput({
  value,
  onChange,
  placeholder,
  label,
  hint,
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder: string;
  label: string;
  hint?: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-[#2d1b20]">{label}</label>
        {value.trim() ? (
          <span className="inline-flex items-center gap-1 rounded-md border border-[#bedbc9] bg-[#e7f2ec] px-2 py-0.5 text-[10px] font-semibold text-[#1f593c]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#2f7b55]" />
            Key set
          </span>
        ) : (
          <span className="text-[10px] font-medium text-[#8a7972]">Preview fallback</span>
        )}
      </div>
      <div className="relative">
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] py-2.5 pl-3.5 pr-10 text-xs font-medium text-[#1c1013] placeholder:text-[#a69890] focus:border-[#541625]/50 focus:outline-none focus:ring-2 focus:ring-[#541625]/15"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="compact-pill absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#8a7972] hover:text-[#1c1013] cursor-pointer"
          aria-label={visible ? 'Hide key' : 'Show key'}
        >
          {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      </div>
      {hint && <p className="text-[11px] leading-relaxed text-[#6c5b55]">{hint}</p>}
    </div>
  );
}

export function ConnectionsModal({ open, onClose, config, onSaveConfig }: ConnectionsModalProps) {
  const [tab, setTab] = useState<ConnectionsTab>('search_ai');
  const [draft, setDraft] = useState<ApiConnectionsConfig>(config);
  const [testingHs, setTestingHs] = useState(false);
  const [hsResult, setHsResult] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(config);
      setHsResult(null);
    }
  }, [open, config]);

  const connectedCount = countConnectedServices(draft);

  const tabs: Array<{
    id: ConnectionsTab;
    label: string;
    icon: React.ReactNode;
    active: boolean;
  }> = [
    {
      id: 'search_ai',
      label: 'Search & AI',
      icon: <Sparkles className="h-3.5 w-3.5" />,
      active: Boolean(draft.exaApiKey.trim()) || hasLiveLlm(draft),
    },
    {
      id: 'voice_stt',
      label: 'Voice STT',
      icon: <Mic className="h-3.5 w-3.5" />,
      active: hasLiveStt(draft),
    },
    {
      id: 'hubspot',
      label: 'HubSpot CRM',
      icon: <Database className="h-3.5 w-3.5" />,
      active: hasLiveHubspot(draft),
    },
    {
      id: 'enrichment',
      label: 'Enrichment',
      icon: <UserCheck className="h-3.5 w-3.5" />,
      active: Boolean(draft.enrichmentApiKey.trim()),
    },
  ];

  const handleTestHubspot = async () => {
    setTestingHs(true);
    setHsResult(null);
    try {
      const res = await testHubspotConnection(draft);
      setHsResult(res);
    } finally {
      setTestingHs(false);
    }
  };

  const handleSave = () => {
    onSaveConfig(draft);
    onClose();
  };

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title="Live Deal Connections"
      subtitle={`Keys stay in your browser (localStorage) and proxy safely via local WhyLine API · ${connectedCount}/5 live`}
    >
      <div className="space-y-4">
        {/* Segmented Parchment Tab Bar */}
        <div className="glass-pill grid grid-cols-2 gap-1 rounded-xl p-1 sm:grid-cols-4">
          {tabs.map((item) => {
            const isSelected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`compact-pill flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-[11px] font-semibold transition cursor-pointer ${
                  isSelected
                    ? 'btn-claret'
                    : 'text-[#6c5b55] hover:bg-white/70 hover:text-[#1c1013]'
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    item.active
                      ? isSelected
                        ? 'bg-[#6bd49c]'
                        : 'bg-[#2f7b55]'
                      : isSelected
                        ? 'bg-white/35'
                        : 'bg-[#c9beb0]'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-0.5">
          {tab === 'search_ai' && (
            <div className="space-y-4">
              <div className="glass-inset rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1c1013]">Exa.ai Public Signals</span>
                  <span className="rounded-md border border-[#bedbc9] bg-[#e7f2ec] px-2 py-0.5 text-[10px] font-semibold text-[#1f593c]">
                    Public sources only
                  </span>
                </div>
                <SecretInput
                  label="Exa.ai API Key"
                  value={draft.exaApiKey}
                  onChange={(val) => setDraft((d) => ({ ...d, exaApiKey: val }))}
                  placeholder="exa_..."
                  hint="Fetches dated public primary sources for Brief v12 (automatically excludes LinkedIn, Lusha, Apollo & ZoomInfo)."
                />
              </div>

              <div className="glass-inset rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1c1013]">LLM Intelligence Engine</span>
                  <span className="text-[10px] font-medium text-[#6c5b55]">Briefs · Recaps · Reply Parsing · OCR</span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'gemini', label: 'Gemini', sub: '2.5 Flash' },
                      { id: 'anthropic', label: 'Claude', sub: 'Sonnet 4' },
                      { id: 'openai', label: 'OpenAI', sub: 'GPT-4o' },
                    ] as const
                  ).map((opt) => {
                    const selected = draft.llmProvider === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDraft((d) => ({ ...d, llmProvider: opt.id }))}
                        className={`rounded-xl border px-2.5 py-2 text-left transition cursor-pointer ${
                          selected
                            ? 'border-[#541625]/35 bg-[#f8ecef] text-[#491120] ring-1 ring-[#541625]/15'
                            : 'border-[#e3dace] bg-white/75 text-[#4a3b36] hover:bg-white'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.label}</div>
                        <div className="text-[10px] text-[#6c5b55]">{opt.sub}</div>
                      </button>
                    );
                  })}
                </div>

                <SecretInput
                  label={`${
                    draft.llmProvider === 'anthropic'
                      ? 'Anthropic Claude'
                      : draft.llmProvider === 'openai'
                        ? 'OpenAI'
                        : 'Google Gemini'
                  } API Key`}
                  value={draft.llmApiKey}
                  onChange={(val) => setDraft((d) => ({ ...d, llmApiKey: val }))}
                  placeholder={
                    draft.llmProvider === 'anthropic'
                      ? 'sk-ant-...'
                      : draft.llmProvider === 'openai'
                        ? 'sk-...'
                        : 'AIza...'
                  }
                  hint="Powers live Brief v12 synthesis, handwritten note OCR, bilingual EN/AR recaps + Spec 09 back-translation, and WhatsApp/email reply verification."
                />
              </div>
            </div>
          )}

          {tab === 'voice_stt' && (
            <div className="glass-inset rounded-2xl p-4 space-y-3.5">
              <div>
                <div className="text-xs font-bold text-[#1c1013]">Gulf Arabic + Mixed AR/EN Speech-to-Text</div>
                <p className="mt-0.5 text-[11px] text-[#6c5b55]">
                  Used when recording post-meeting voice debriefs directly in the browser.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                {(
                  [
                    { id: 'elevenlabs', label: 'ElevenLabs Scribe', sub: 'Best GCC Arabic' },
                    { id: 'openai', label: 'OpenAI Audio', sub: 'gpt-4o-transcribe' },
                    { id: 'gemini', label: 'Gemini Audio', sub: 'Inline multimodal' },
                  ] as const
                ).map((opt) => {
                  const selected = draft.sttProvider === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, sttProvider: opt.id }))}
                      className={`rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                        selected
                          ? 'border-[#541625]/35 bg-[#f8ecef] text-[#491120] ring-1 ring-[#541625]/15'
                          : 'border-[#e3dace] bg-white/75 text-[#4a3b36] hover:bg-white'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="text-[10px] text-[#6c5b55]">{opt.sub}</div>
                    </button>
                  );
                })}
              </div>

              <SecretInput
                label={`${
                  draft.sttProvider === 'elevenlabs'
                    ? 'ElevenLabs'
                    : draft.sttProvider === 'openai'
                      ? 'OpenAI'
                      : 'Gemini'
                } STT API Key`}
                value={draft.sttApiKey}
                onChange={(val) => setDraft((d) => ({ ...d, sttApiKey: val }))}
                placeholder={
                  draft.sttProvider === 'elevenlabs'
                    ? 'sk_...'
                    : draft.sttProvider === 'openai'
                      ? 'sk-...'
                      : 'AIza... (optional if Gemini LLM key is set)'
                }
                hint={
                  (draft.sttProvider === 'gemini' && draft.llmProvider === 'gemini' && draft.llmApiKey.trim()) ||
                  (draft.sttProvider === 'openai' && draft.llmProvider === 'openai' && draft.llmApiKey.trim())
                    ? 'Reusing your Search & AI key automatically if left blank.'
                    : 'Leave blank to test debrief extraction with typed notes or preview fallback.'
                }
              />
            </div>
          )}

          {tab === 'hubspot' && (
            <div className="glass-inset rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1c1013]">HubSpot CRM Private App</span>
                <span className="inline-flex items-center gap-1 rounded-md border border-[#e6d19a] bg-[#faf2de] px-2.5 py-0.5 text-[10px] font-semibold text-[#835e18]">
                  Free Developer Portal works
                </span>
              </div>

              <SecretInput
                label="HubSpot Private App Access Token"
                value={draft.hubspotToken}
                onChange={(val) => {
                  setDraft((d) => ({ ...d, hubspotToken: val }));
                  setHsResult(null);
                }}
                placeholder="pat-na1-... or pat-eu1-..."
                hint="Required scopes: crm.objects.companies.read/write, crm.schemas.companies.write, crm.objects.deals.write, crm.objects.notes.write."
              />

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleTestHubspot}
                  disabled={testingHs || !draft.hubspotToken.trim()}
                  className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {testingHs ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Database className="h-3.5 w-3.5" />
                  )}
                  Test HubSpot
                </button>
                <span className="inline-flex items-center gap-1 text-[11px] text-[#6c5b55]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#2f7b55]" />
                  Safe write-back: writes ONLY <code className="font-mono text-[10px] text-[#1c1013]">whyline_*</code> fields &amp; notes
                </span>
              </div>

              {hsResult && (
                <div
                  className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                    hsResult.ok
                      ? 'border-[#bedbc9] bg-[#e7f2ec] text-[#1f593c]'
                      : 'border-[#e8c3cc] bg-[#faecef] text-[#8a223a]'
                  }`}
                >
                  {hsResult.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2f7b55]" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#8a223a]" />
                  )}
                  <span className="leading-relaxed">{hsResult.msg}</span>
                </div>
              )}
            </div>
          )}

          {tab === 'enrichment' && (
            <div className="glass-inset rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1c1013]">Contact Enrichment (Outreach Only)</span>
                <Behaviour13Badge context="outreach" />
              </div>

              <div className="glass-tint-indigo rounded-xl p-3 text-[11px] leading-relaxed text-[#491120]">
                <strong>Privacy Firewall:</strong> Contact details revealed via Lusha or Apollo are strictly
                isolated to the SDR Outreach drawer and <strong>never</strong> flow into Brief v12 or MEDDPICC
                qualification evidence.
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'lusha', label: 'Lusha', sub: 'api.lusha.com/person' },
                    { id: 'apollo', label: 'Apollo.io', sub: 'v1/people/match' },
                  ] as const
                ).map((opt) => {
                  const selected = draft.enrichmentProvider === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, enrichmentProvider: opt.id }))}
                      className={`rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                        selected
                          ? 'border-[#541625]/35 bg-[#f8ecef] text-[#491120] ring-1 ring-[#541625]/15'
                          : 'border-[#e3dace] bg-white/75 text-[#4a3b36] hover:bg-white'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="text-[10px] text-[#6c5b55]">{opt.sub}</div>
                    </button>
                  );
                })}
              </div>

              <SecretInput
                label={`${draft.enrichmentProvider === 'apollo' ? 'Apollo' : 'Lusha'} API Key`}
                value={draft.enrichmentApiKey}
                onChange={(val) => setDraft((d) => ({ ...d, enrichmentApiKey: val }))}
                placeholder={draft.enrichmentProvider === 'apollo' ? 'apollo_...' : 'lusha_...'}
                hint="Reveals real work email & direct phone on-demand when an SDR clicks Reveal Contact."
              />
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 border-t border-[#e3dace] pt-3.5">
          <p className="text-[11px] text-[#6c5b55]">
            Unconfigured services fall back cleanly to preview mode.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-parchment rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#4a3b36] hover:text-[#1c1013] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="btn-claret rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              Save Connections
            </button>
          </div>
        </div>
      </div>
    </GlassModal>
  );
}
