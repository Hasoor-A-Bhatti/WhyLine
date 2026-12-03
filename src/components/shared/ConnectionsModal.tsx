import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Mic,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  ApiConnectionsConfig,
  ApiDiagnosticEntry,
  clearApiDiagnostics,
  countConnectedServices,
  hasLiveLlm,
  hasLiveStt,
  loadApiDiagnostics,
} from '../../services/liveApiClient';
import { Behaviour13Badge, GlassModal } from './UiPrimitives';

type ConnectionsTab = 'search_ai' | 'voice' | 'enrichment';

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
        <label className="text-xs font-semibold text-[#18171B]">{label}</label>
        {value.trim() ? (
          <span className="inline-flex items-center gap-1 rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10px] font-semibold text-[#14533C]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#19674B]" />
            Key set
          </span>
        ) : (
          <span className="text-[10px] font-medium text-[#787168]">Preview fallback</span>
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
          className="w-full rounded-xl border border-[#D9CEBC] bg-white/92 py-2.5 pl-3.5 pr-10 text-xs font-medium text-[#111114] placeholder:text-[#948C82] shadow-xs backdrop-blur-md transition focus:border-[#C9A45C] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#C9A45C]/18"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          className="compact-pill absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#787168] hover:text-[#111114] cursor-pointer"
          aria-label={visible ? 'Hide key' : 'Show key'}
        >
          {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      </div>
      {hint && <p className="text-[11px] leading-relaxed text-[#5C5750]">{hint}</p>}
    </div>
  );
}

export function ConnectionsModal({ open, onClose, config, onSaveConfig }: ConnectionsModalProps) {
  const [tab, setTab] = useState<ConnectionsTab>('search_ai');
  const [draft, setDraft] = useState<ApiConnectionsConfig>(config);
  const [diagnostics, setDiagnostics] = useState<ApiDiagnosticEntry[]>([]);

  useEffect(() => {
    if (open) {
      setDraft(config);
      setDiagnostics(loadApiDiagnostics());
    }
  }, [open, config]);

  const connectedCount = countConnectedServices(draft);

  const tabs: Array<{
    id: ConnectionsTab;
    label: string;
    unlocks: string;
    icon: React.ReactNode;
    active: boolean;
  }> = [
    {
      id: 'search_ai',
      label: 'Search & AI',
      unlocks: 'Unlocks live public signal discovery (Exa) and AI Brief/Recap synthesis.',
      icon: <Sparkles className="h-3.5 w-3.5" />,
      active: Boolean(draft.exaApiKey.trim()) || hasLiveLlm(draft),
    },
    {
      id: 'voice',
      label: 'Voice STT',
      unlocks: 'Unlocks live Gulf Arabic & English voice-note transcription.',
      icon: <Mic className="h-3.5 w-3.5" />,
      active: hasLiveStt(draft),
    },
    {
      id: 'enrichment',
      label: 'Enrichment',
      unlocks: 'Unlocks SDR contact reveal via Lusha or Apollo (strictly isolated from briefs).',
      icon: <UserCheck className="h-3.5 w-3.5" />,
      active: Boolean(draft.enrichmentApiKey.trim()),
    },
  ];

  const activeTabMeta = tabs.find((item) => item.id === tab) || tabs[0];

  const handleSave = () => {
    onSaveConfig(draft);
    onClose();
  };

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title="Live API Connections"
      subtitle={`Keys stay privately in your browser and connect through your local WhyLine API · ${connectedCount}/4 live`}
    >
      <div className="space-y-4">
        {/* Segmented Liquid Glass Tab Bar */}
        <div className="glass-pill grid grid-cols-3 keep-3-col gap-1 rounded-xl p-1">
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
                    : 'text-[#5C5750] hover:bg-white/75 hover:text-[#111114]'
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    item.active
                      ? isSelected
                        ? 'bg-[#6ED4A6]'
                        : 'bg-[#19674B]'
                      : isSelected
                        ? 'bg-white/35'
                        : 'bg-[#C9C0B4]'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Admin-Only API Quota / Provider Diagnostics (Hidden from client screens) */}
        {diagnostics.length > 0 && (
          <div className="rounded-xl border border-[#8A5634]/35 bg-[#FDF4EE]/95 px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#6E3B1D]">
                <AlertTriangle className="h-3.5 w-3.5 text-[#8A5634]" />
                Recent API Diagnostics ({diagnostics.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  clearApiDiagnostics();
                  setDiagnostics([]);
                }}
                className="text-[10.5px] font-semibold text-[#8A5634] underline underline-offset-2 hover:text-[#111114] cursor-pointer"
              >
                Clear
              </button>
            </div>
            <div className="max-h-24 space-y-1 overflow-y-auto pr-1">
              {diagnostics.slice(0, 3).map((d) => (
                <div key={d.id} className="text-[11px] leading-snug text-[#6E3B1D]">
                  <span className="font-mono text-[10px] font-semibold text-[#8A5634]">
                    {d.endpoint}
                  </span>{' '}
                  — {d.message}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 1-Line "What this unlocks" Note for the Active Tab */}
        <div className="glass-tint-violet flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs text-[#5C4415]">
          <span className="shrink-0 rounded-md border border-[#C9A45C]/40 bg-white/85 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-[#8A6520]">
            What this unlocks
          </span>
          <span className="font-medium leading-snug text-[#463413]">{activeTabMeta.unlocks}</span>
        </div>

        {/* Tab Body */}
        <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-0.5">
          {tab === 'search_ai' && (
            <div className="space-y-4">
              <div className="glass-inset rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#111114]">Exa.ai Public Signals</span>
                  <span className="rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10px] font-semibold text-[#14533C]">
                    Public sources only
                  </span>
                </div>
                <SecretInput
                  label="Exa.ai API Key"
                  value={draft.exaApiKey}
                  onChange={(val) => setDraft((d) => ({ ...d, exaApiKey: val }))}
                  placeholder="exa_..."
                  hint="Fetches dated public primary sources for Account Briefs (automatically excludes LinkedIn, Lusha, Apollo & ZoomInfo)."
                />
              </div>

              <div className="glass-inset rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#111114]">LLM Intelligence Engine</span>
                  <span className="text-[10px] font-medium text-[#5C5750]">Briefs · Recaps · Reply Parsing · OCR</span>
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
                            ? 'border-[#C9A45C]/55 bg-[#FBF5E8] text-[#111114] ring-1 ring-[#C9A45C]/25'
                            : 'border-[#DFD8CC] bg-white/75 text-[#5C5750] hover:border-[#C9A45C]/40 hover:bg-white'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.label}</div>
                        <div className="text-[10px] text-[#787168]">{opt.sub}</div>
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
                  hint="Powers live Account Brief synthesis, handwritten note reading, bilingual EN/AR recaps with quality checks, and buyer reply verification."
                />
              </div>
            </div>
          )}

          {tab === 'voice' && (
            <div className="glass-inset rounded-2xl p-4 space-y-3.5">
              <div>
                <div className="text-xs font-bold text-[#111114]">Gulf Arabic + Mixed AR/EN Speech-to-Text</div>
                <p className="mt-0.5 text-[11px] text-[#5C5750]">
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
                          ? 'border-[#C9A45C]/55 bg-[#FBF5E8] text-[#111114] ring-1 ring-[#C9A45C]/25'
                          : 'border-[#DFD8CC] bg-white/75 text-[#5C5750] hover:border-[#C9A45C]/40 hover:bg-white'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="text-[10px] text-[#787168]">{opt.sub}</div>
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

          {tab === 'enrichment' && (
            <div className="glass-inset rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#111114]">Contact Enrichment (Outreach Only)</span>
                <Behaviour13Badge context="outreach" />
              </div>

              <div className="glass-tint-indigo rounded-xl p-3 text-[11px] leading-relaxed text-[#5C4415]">
                <strong className="text-[#111114]">Outreach contacts only:</strong> Contact details revealed via Lusha or Apollo stay
                strictly inside the SDR Outreach drawer and are <strong className="text-[#111114]">never</strong> added to Account Briefs or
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
                          ? 'border-[#C9A45C]/55 bg-[#FBF5E8] text-[#111114] ring-1 ring-[#C9A45C]/25'
                          : 'border-[#DFD8CC] bg-white/75 text-[#5C5750] hover:border-[#C9A45C]/40 hover:bg-white'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="text-[10px] text-[#787168]">{opt.sub}</div>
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
        <div className="flex items-center justify-between gap-3 border-t border-[#DFD8CC] pt-3.5">
          <p className="text-[11px] text-[#5C5750]">
            Unconfigured services fall back cleanly to preview mode.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-parchment rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#5C5750] hover:text-[#111114] cursor-pointer"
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
