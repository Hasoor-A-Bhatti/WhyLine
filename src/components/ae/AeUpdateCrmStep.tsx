import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Link2,
  Loader2,
  Lock,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { AccountRecord, SellerProfile } from '../../types/whyline';
import {
  ApiConnectionsConfig,
  hasLiveHubspot,
  syncHubspotWriteBack,
} from '../../services/liveApiClient';

interface AeUpdateCrmStepProps {
  account: AccountRecord;
  profile: SellerProfile;
  connections: ApiConnectionsConfig;
  onOpenConnections?: () => void;
  onBackToAccounts?: () => void;
  onPrevStage?: () => void;
  onUpdateAccount: (updater: (acc: AccountRecord) => AccountRecord) => void;
}

/**
 * AE / BD Step 5: Update CRM (HubSpot Write-Back)
 * ------------------------------------------------------------------
 * Account-First Model: Anchored to HubSpot Company ID; Opportunity/Deal ID attached later with zero migration.
 * Behaviour 10: Never overwrites team-owned fields; writes activities/notes & whyline_* properties only; respects Approve rules.
 */
export function AeUpdateCrmStep({
  account,
  profile,
  connections,
  onOpenConnections,
  onBackToAccounts,
  onPrevStage,
  onUpdateAccount,
}: AeUpdateCrmStepProps) {
  const [dealIdInput, setDealIdInput] = useState(account.hubspotDealId || '');
  const [toast, setToast] = useState<string | null>(null);
  const [toastMode, setToastMode] = useState<'live' | 'fallback' | null>(null);
  const [syncingTarget, setSyncingTarget] = useState<string | null>(null);
  const [expandedPayloads, setExpandedPayloads] = useState<Record<string, boolean>>({});
  const [openStages, setOpenStages] = useState<Record<1 | 2, boolean>>({ 1: false, 2: false });

  const hubspotLive = hasLiveHubspot(connections);
  const stage1Fields = account.crmFields.filter((f) => f.stage === 1);
  const stage2Fields = account.crmFields.filter((f) => f.stage === 2);
  const stage2Verified = account.recap.parsedPoints.length > 0;
  const isBusySyncing = Boolean(syncingTarget);

  useEffect(() => {
    setDealIdInput(account.hubspotDealId || '');
  }, [account.hubspotDealId]);

  useEffect(() => {
    setExpandedPayloads({});
    setOpenStages({ 1: false, 2: false });
  }, [account.id]);

  const handleAttachDeal = () => {
    const trimmed = dealIdInput.trim() || `hs_deal_${Math.floor(10000 + Math.random() * 89999)}`;
    setDealIdInput(trimmed);
    onUpdateAccount((acc) => ({
      ...acc,
      hubspotDealId: trimmed,
      qualification: { ...acc.qualification, hubspotDealId: trimmed },
    }));
    setToastMode(hubspotLive ? 'live' : 'fallback');
    setToast(`Attached HubSpot Deal ${trimmed} to Account ${account.hubspotCompanyId} (zero data duplication).`);
  };

  const handleApproveField = async (fieldId: string) => {
    if (syncingTarget) return;
    const field = account.crmFields.find((f) => f.id === fieldId);
    if (!field) return;
    setSyncingTarget(fieldId);
    try {
      const res = await syncHubspotWriteBack(connections, {
        hubspotCompanyId: account.hubspotCompanyId,
        hubspotDealId: account.hubspotDealId,
        fields: [
          {
            hubspotProperty: field.hubspotProperty,
            value: field.value,
            ownerType: field.ownerType,
          },
        ],
      });
      const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' GST';
      const isLive = res?.mode === 'live';
      onUpdateAccount((acc) => ({
        ...acc,
        crmFields: acc.crmFields.map((f) =>
          f.id === fieldId
            ? {
                ...f,
                status: 'Approved & Synced',
                syncedAt: isLive ? `${timeLabel} · Live` : timeLabel,
              }
            : f
        ),
      }));
      setToastMode(isLive ? 'live' : 'fallback');
      setToast(res?.note || 'Field approved and synced to HubSpot custom property.');
    } catch (err) {
      setToastMode('fallback');
      setToast(err instanceof Error ? err.message : 'Unable to reach HubSpot sync endpoint.');
    } finally {
      setSyncingTarget(null);
    }
  };

  const handleApproveStage = async (stage: 1 | 2) => {
    if (syncingTarget) return;
    if (stage === 2 && !stage2Verified) return;
    const pendingFields = account.crmFields.filter(
      (f) => f.stage === stage && f.status !== 'Approved & Synced'
    );
    const fieldsToSync = pendingFields.length > 0 ? pendingFields : account.crmFields.filter((f) => f.stage === stage);
    if (fieldsToSync.length === 0) return;

    setSyncingTarget(`stage-${stage}`);
    try {
      const res = await syncHubspotWriteBack(connections, {
        hubspotCompanyId: account.hubspotCompanyId,
        hubspotDealId: account.hubspotDealId,
        fields: fieldsToSync.map((f) => ({
          hubspotProperty: f.hubspotProperty,
          value: f.value,
          ownerType: f.ownerType,
        })),
      });
      const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' GST';
      const isLive = res?.mode === 'live';
      onUpdateAccount((acc) => ({
        ...acc,
        crmFields: acc.crmFields.map((f) =>
          f.stage === stage
            ? {
                ...f,
                status: 'Approved & Synced',
                syncedAt: isLive ? `${timeLabel} · Live` : timeLabel,
              }
            : f
        ),
      }));
      setToastMode(isLive ? 'live' : 'fallback');
      setToast(res?.note || `All Stage ${stage} fields synced cleanly to ${profile.hubspotPortalName}.`);
    } catch (err) {
      setToastMode('fallback');
      setToast(err instanceof Error ? err.message : 'Unable to reach HubSpot sync endpoint.');
    } finally {
      setSyncingTarget(null);
    }
  };

  const togglePayload = (fieldId: string) => {
    setExpandedPayloads((prev) => ({ ...prev, [fieldId]: !prev[fieldId] }));
  };

  const stage1SyncedCount = stage1Fields.filter((f) => f.status === 'Approved & Synced').length;
  const stage2SyncedCount = stage2Fields.filter((f) => f.status === 'Approved & Synced').length;
  const totalPendingCount = account.crmFields.filter((f) => f.status !== 'Approved & Synced').length;

  const renderStageColumn = (
    badgeLabel: string,
    title: string,
    subtitle: string,
    stage: 1 | 2,
    fields: typeof stage1Fields
  ) => {
    const syncedCount = fields.filter((f) => f.status === 'Approved & Synced').length;
    const pendingCount = fields.length - syncedCount;
    const allSynced = fields.length > 0 && syncedCount === fields.length;
    const isStageOpen = Boolean(openStages[stage]);

    return (
      <div className="glass-card flex h-full flex-col rounded-2xl p-4 sm:p-5">
        {/* Column Header + Bulk Stage Action (Symmetrical height & alignment on desktop) */}
        <div className="flex flex-1 flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[10.5px] font-bold ${
                  stage === 1
                    ? 'border-[#e8d39f] bg-[#faf2de] text-[#835e18]'
                    : 'border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-[2px] ${
                    stage === 1 ? 'bg-[#b38225]' : 'bg-[#2f7b55]'
                  }`}
                />
                {badgeLabel}
              </span>
              <span className="rounded-md border border-[#e3dace] bg-[#f7f2e9] px-2 py-0.5 text-[10.5px] font-semibold text-[#5c4c47] tabular-nums">
                {syncedCount} of {fields.length} synced
              </span>
            </div>

            <div className="min-w-0">
              <h3 className="font-display text-lg sm:text-xl font-bold leading-snug text-[#1c1013]">{title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-[#6c5b55]">{subtitle}</p>
            </div>

            {/* Stage 2 verification guardrail */}
            {stage === 2 && !stage2Verified && !allSynced && (
              <div className="flex items-start gap-2 rounded-xl border border-[#e8d39f] bg-[#faf2de] px-3 py-2 text-[11px] font-medium text-[#7c5612]">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#b38225]" />
                <span>Verify a buyer reply in Stage 2 (After Meeting) before syncing Stage 2.</span>
              </div>
            )}
          </div>

          <div className="space-y-2.5 pt-1">
            {/* Primary Approve & Send to HubSpot CTA + Collapsible Field Table Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={
                  allSynced ||
                  fields.length === 0 ||
                  isBusySyncing ||
                  (stage === 2 && !stage2Verified)
                }
                onClick={() => handleApproveStage(stage)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold transition ${
                  allSynced
                    ? 'border border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d] cursor-default'
                    : stage === 1
                      ? 'btn-claret cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'
                      : 'btn-sage cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'
                }`}
              >
                {syncingTarget === `stage-${stage}` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : allSynced ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {syncingTarget === `stage-${stage}`
                  ? 'Sending...'
                  : allSynced
                    ? `Stage ${stage} Sent to HubSpot`
                    : `Approve & Send Stage ${stage} to HubSpot`}
              </button>

              <button
                type="button"
                onClick={() => setOpenStages((prev) => ({ ...prev, [stage]: !prev[stage] }))}
                aria-expanded={isStageOpen}
                className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold text-[#541625] cursor-pointer"
              >
                <span>
                  {isStageOpen
                    ? `Hide ${fields.length} fields`
                    : `Inspect ${fields.length} fields`}
                </span>
                {isStageOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </div>

            {/* Compact Summary Preview Strip (Visible when collapsed) */}
            {!isStageOpen && fields.length > 0 && (
              <div className="glass-inset flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {fields.slice(0, 3).map((f) => (
                    <code
                      key={f.id}
                      className="max-w-full truncate rounded border border-[#e4cfd4] bg-[#f7eef0] px-1.5 py-0.5 text-[10px] font-semibold text-[#541625]"
                    >
                      {f.hubspotProperty}
                    </code>
                  ))}
                  {fields.length > 3 && (
                    <span className="text-[10px] font-semibold text-[#7c6b65]">
                      +{fields.length - 3} more
                    </span>
                  )}
                </div>
                <span className="shrink-0 font-semibold text-[#6c5b55] tabular-nums">
                  {pendingCount > 0 ? `${pendingCount} pending` : 'All synced'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Collapsible Field Payload Cards */}
        {isStageOpen && (
          <div className="animate-accordion mt-3.5 space-y-2.5 border-t border-[#e3dace] pt-3.5">
            {fields.length === 0 ? (
              <div className="glass-inset rounded-xl p-4 text-xs text-[#7c6b65]">
                No Stage {stage} fields queued yet for this account.
              </div>
            ) : (
              fields.map((field) => {
                const ruleMode = profile.writeBackRules[field.ruleKey];
                const isSynced = field.status === 'Approved & Synced';
                const isExpanded = Boolean(expandedPayloads[field.id]);
                const isLongPayload = field.value.length > 110 || field.value.includes('\n');

                return (
                  <div key={field.id} className="glass-inset min-w-0 rounded-xl p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 text-xs font-bold text-[#1c1013] sm:text-sm break-words">{field.label}</span>

                      {isSynced ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#bedbc9] bg-[#e7f2ec] px-2 py-0.5 text-[10.5px] font-semibold text-[#1e5a3d]">
                          <CheckCircle2 className="h-3 w-3 shrink-0" /> Synced {field.syncedAt}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusySyncing}
                          onClick={() => handleApproveField(field.id)}
                          className="btn-claret compact-pill inline-flex shrink-0 items-center gap-1.5 rounded-[9px] px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {syncingTarget === field.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          {syncingTarget === field.id ? 'Sending...' : 'Approve & Send to HubSpot'}
                        </button>
                      )}
                    </div>

                    {/* Compact Property + Ownership + Rule Pills */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <code className="max-w-full break-all rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-2 py-0.5 text-[10px] font-bold text-[#541625]">
                        {field.hubspotProperty}
                      </code>
                      <span className="rounded-md border border-[#dfd5c6] bg-[#f4efe6] px-2 py-0.5 text-[10px] font-semibold text-[#5c4c47]">
                        {field.ownerType}
                      </span>
                      <span className="rounded-md border border-[#e3dace] bg-[#fffdf9] px-2 py-0.5 text-[10px] font-semibold text-[#6c5b55]">
                        Rule: {ruleMode}
                      </span>
                    </div>

                    {/* Line-Clamped Payload Preview + 1-Click Expand */}
                    <div className="mt-2 rounded-lg border border-[#e3dace] bg-[#fffdf9] px-3 py-2 text-xs leading-relaxed text-[#3a282d] break-words">
                      <p className={isExpanded ? 'whitespace-pre-wrap' : 'line-clamp-2'}>{field.value}</p>
                      {isLongPayload && (
                        <button
                          type="button"
                          onClick={() => togglePayload(field.id)}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#541625] hover:text-[#2b0912] cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              Hide full payload <ChevronUp className="h-3 w-3" />
                            </>
                          ) : (
                            <>
                              Show full payload <ChevronDown className="h-3 w-3" />
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Flagship Claret Velvet Hero Sync Readiness Strip */}
      <div className="claret-velvet-hero relative overflow-hidden rounded-2xl p-4 sm:p-6 text-[#fdfaf5]">
        {/* Subtle decorative architectural washes echoing portfolio hero */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#2f7b55]/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1/3 h-28 w-52 bg-[#dec280]/12 blur-3xl"
        />

        <div className="relative flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow-rule !text-[#e8d5c8]">
                Stage 4 of 4 · HubSpot Write-Back
              </span>
              {hubspotLive ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#6bd49c]/35 bg-[#2f7b55]/35 px-2 py-0.5 text-[10px] font-bold text-[#e6f7ee] backdrop-blur-md">
                  <Sparkles className="h-3 w-3" /> Live HubSpot
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-[#f3e8e0] backdrop-blur-md">
                  <ShieldCheck className="h-3 w-3 text-[#eedba6]" /> {profile.hubspotPortalName.split('(')[0].trim()}
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-md border border-[#6bd49c]/35 bg-[#2f7b55]/35 px-2 py-0.5 text-[10px] font-semibold text-[#e6f7ee] backdrop-blur-md">
                <Lock className="h-3 w-3 text-[#7fe0ab]" /> Team fields protected
              </span>
            </div>
            <h2 className="font-display mt-1 text-2xl sm:text-[32px] font-bold leading-tight text-[#fdfaf5] break-words">
              Update CRM — {account.name}
            </h2>
            <p className="mt-1 text-xs text-[#e3d2c9]">
              Approve Stage 1 (Rep says) and Stage 2 (Buyer confirmed) to write{' '}
              <code className="rounded bg-white/12 px-1.5 py-0.5 font-semibold text-[#eedba6]">whyline_*</code>{' '}
              properties only — Amount, Close Date, Stage &amp; Owner stay untouched.
            </p>
          </div>
        </div>

        {/* Refracted Frosted Sync Readiness Bar — Always sleek 2-col counters on phone */}
        <div className="claret-refracted-bar relative mt-3.5 rounded-xl px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="grid grid-cols-2 keep-2-col gap-2.5 sm:gap-4">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-[#ecdcd4]">
                  Stage 1 · Brief
                </span>
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold ${
                    stage1Fields.length > 0 && stage1SyncedCount === stage1Fields.length
                      ? 'border-[#6bd49c]/40 bg-[#2f7b55]/50 text-[#ecfaf2]'
                      : 'border-[#eedba6]/40 bg-[#dec280]/25 text-[#f7e7ba]'
                  }`}
                >
                  {stage1Fields.length > 0 && stage1SyncedCount === stage1Fields.length ? 'Synced' : 'Pending'}
                </span>
              </div>
              <div className="font-display kpi-numeral mt-1 text-xl sm:text-2xl font-bold text-[#fdfaf5] tabular-nums">
                {stage1SyncedCount}/{stage1Fields.length}
                <span className="ml-1.5 font-sans text-[11px] font-medium text-[#dfd0c8]">synced</span>
              </div>
            </div>

            <div className="min-w-0 border-l border-white/15 pl-2.5 sm:pl-4">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-[#ecdcd4]">
                  Stage 2 · Wheel
                </span>
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold ${
                    stage2Fields.length > 0 && stage2SyncedCount === stage2Fields.length
                      ? 'border-[#6bd49c]/40 bg-[#2f7b55]/50 text-[#ecfaf2]'
                      : 'border-[#eedba6]/40 bg-[#dec280]/25 text-[#f7e7ba]'
                  }`}
                >
                  {stage2Fields.length > 0 && stage2SyncedCount === stage2Fields.length ? 'Synced' : 'Pending'}
                </span>
              </div>
              <div className="font-display kpi-numeral mt-1 text-xl sm:text-2xl font-bold text-[#fdfaf5] tabular-nums">
                {stage2SyncedCount}/{stage2Fields.length}
                <span className="ml-1.5 font-sans text-[11px] font-medium text-[#dfd0c8]">synced</span>
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/15 pt-2 text-[11px]">
            <span className="font-semibold text-[#fdfaf5]">
              {totalPendingCount === 0
                ? 'All mapped fields synced cleanly to HubSpot'
                : `${totalPendingCount} ${totalPendingCount === 1 ? 'field' : 'fields'} awaiting explicit approval click`}
            </span>
            <span
              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                totalPendingCount === 0
                  ? 'border-[#6bd49c]/40 bg-[#2f7b55]/50 text-[#ecfaf2]'
                  : 'border-[#eedba6]/40 bg-[#dec280]/25 text-[#f7e7ba]'
              }`}
            >
              {totalPendingCount === 0 ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Send className="h-3 w-3" />
              )}
            </span>
          </div>
        </div>

        {/* Account-First Anchor + Deal Linker Bar */}
        <div className="relative mt-2.5 space-y-1.5 rounded-xl border border-white/14 bg-black/22 px-3 py-2.5 backdrop-blur-md">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#ebdcd4]">
              <Database className="h-3.5 w-3.5 shrink-0 text-[#eedba6]" />
              <span className="font-bold text-[#fdfaf5]">Account:</span>
              <code className="rounded-md border border-[#eedba6]/30 bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-[#f5e3b0]">
                {account.hubspotCompanyId}
              </code>
              {!hubspotLive && onOpenConnections && (
                <button
                  type="button"
                  onClick={onOpenConnections}
                  className="font-semibold text-[#eedba6] underline hover:text-white cursor-pointer text-[11px]"
                >
                  Connect live token
                </button>
              )}
            </div>

            <div className="flex w-full items-center gap-1.5 lg:w-auto lg:shrink-0">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-[#eedba6]" />
              <input
                value={dealIdInput}
                onChange={(e) => setDealIdInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAttachDeal();
                  }
                }}
                placeholder="hs_deal_49201 (optional)"
                className="min-w-0 flex-1 rounded-[10px] border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs text-[#fdfaf5] placeholder:text-[#d9c5bc]/65 outline-none focus:border-[#eedba6]/70 lg:w-48 lg:flex-none"
              />
              <button
                type="button"
                onClick={handleAttachDeal}
                className="btn-champagne compact-pill shrink-0 rounded-[10px] px-3 py-1.5 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {account.hubspotDealId ? 'Update Deal' : 'Link Deal'}
              </button>
            </div>
          </div>
          <p className="text-[11px] text-[#d8c4bb]">
            Account-first: synced to the HubSpot Company today; link a Deal ID whenever an opportunity opens with zero rework.
          </p>
        </div>
      </div>

      {/* Forest Sage Confirmation Banner */}
      {toast && (
        <div
          className={`flex flex-wrap items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            toastMode === 'live'
              ? 'glass-tint-sky border-[#bedbc9] text-[#1e5a3d]'
              : 'glass-tint-sky border-[#c4dece] text-[#1e5a3d]'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2f7b55]" />
          {toastMode && (
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                toastMode === 'live' ? 'bg-[#2f7b55] text-white' : 'bg-[#541625] text-[#fdfaf5]'
              }`}
            >
              {toastMode === 'live' ? 'Live HubSpot' : 'Demo Sync'}
            </span>
          )}
          <span className="flex-1">{toast}</span>
        </div>
      )}

      {/* Side-by-Side Stage 1 & Stage 2 (Symmetrical Heights & Aligned CTAs) */}
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        {renderStageColumn(
          'Stage 1 · Rep says',
          'Company Brief & Debrief → whyline_*',
          'Captured from Brief & voice debrief right after the call — clearly labeled "Rep says".',
          1,
          stage1Fields
        )}

        {renderStageColumn(
          'Stage 2 · Buyer confirmed',
          'Qualification Wheel → whyline_*',
          'Verified against the buyer’s written reply and explicit seller clicks on the Wheel.',
          2,
          stage2Fields
        )}
      </div>

      {/* Bottom Deal Flow Navigation Bar */}
      {(onPrevStage || onBackToAccounts) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#e3dace] pt-4">
          {onPrevStage ? (
            <button
              type="button"
              onClick={onPrevStage}
              className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#5c4c47] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Wheel
            </button>
          ) : (
            <span />
          )}
          {onBackToAccounts && (
            <button
              type="button"
              onClick={onBackToAccounts}
              className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2.5 text-xs font-semibold cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Done · All Accounts
            </button>
          )}
        </div>
      )}
    </div>
  );
}
