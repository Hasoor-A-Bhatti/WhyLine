import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  ExternalLink,
  Eye,
  Loader2,
  Mail,
  Phone,
  Search,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  AccountRecord,
  CreditLedgerEntry,
  EnrichmentProvider,
  OutreachProspect,
  SellerProfile,
  TimingVerdict,
} from '../../types/whyline';
import { formatAccountPlace } from '../../utils/accountNormalization';
import { cleanContactIdentity } from '../../utils/contactHygiene';
import { computeAccountSignalScore } from '../../utils/signalScoring';
import {
  AccountLogo,
  Behaviour13Badge,
  LiquidGlassTrack,
  TimingBadge,
} from '../shared/UiPrimitives';
import { OutreachMessageModal, OutreachChannel } from '../shared/OutreachMessageModal';
import { resolveSafeHqCity } from '../ae/AccountFastFactsStrip';
import { isApproachNowVerdict } from '../../services/frameworkMapper';
import {
  ApiConnectionsConfig,
  hasLiveEnrichment,
  revealContactLive,
  searchOutreachPeopleLive,
} from '../../services/liveApiClient';

export type SdrProspectTab = 'ready' | 'all' | 'reached_out';

interface SdrWorkspaceProps {
  step: number;
  setStep: (s: number) => void;
  accounts: AccountRecord[];
  selectedAccount: AccountRecord;
  onSelectAccount: (id: string) => void;
  profile: SellerProfile;
  exaApiKey: string;
  connections: ApiConnectionsConfig;
  outreachProspects: OutreachProspect[];
  creditLedger: CreditLedgerEntry[];
  activeTab?: SdrProspectTab;
  onChangeTab?: (tab: SdrProspectTab) => void;
  externalSearchQuery?: string;
  onChangeSearchQuery?: (query: string) => void;
  onRevealContact: (
    prospect: OutreachProspect,
    accountName: string,
    enriched?: { email?: string; phone?: string; provider?: EnrichmentProvider }
  ) => void;
  onAddOutreachProspects: (prospects: OutreachProspect[]) => void;
}

const VERDICT_SORT: Record<TimingVerdict, number> = {
  'Approach now: sit alongside': 0,
  'Approach now: replace': 1,
  'Approach now: tender open': 2,
  Watch: 3,
  'Leave until': 4,
};

const LEGACY_DEMO_CONTACT_NAMES = new Set(['tariq al-mansoori', 'nadia al-harbi']);

function normalizePersonName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isLegacyDemoContact(name?: string | null): boolean {
  if (!name) return false;
  return LEGACY_DEMO_CONTACT_NAMES.has(normalizePersonName(name));
}

interface SdrProspectRow {
  rowKey: string;
  account: AccountRecord;
  prospect: OutreachProspect | null;
  displayName: string;
  displayTitle: string;
  isNamedPerson: boolean;
  isApproachNow: boolean;
  isParked: boolean;
}

interface PendingDuplicateCandidate {
  id: string;
  prospect: OutreachProspect;
  targetAccount: AccountRecord;
  existingAccountNames: string[];
}

export function SdrWorkspace({
  accounts,
  onSelectAccount,
  profile,
  connections,
  outreachProspects,
  activeTab: controlledTab,
  onChangeTab,
  externalSearchQuery,
  onChangeSearchQuery,
  onRevealContact,
  onAddOutreachProspects,
}: SdrWorkspaceProps) {
  const [localTab, setLocalTab] = useState<SdrProspectTab>('ready');
  const [localSearch, setLocalSearch] = useState('');
  const activeTab = controlledTab ?? localTab;
  const setActiveTab = (tab: SdrProspectTab) => {
    setLocalTab(tab);
    onChangeTab?.(tab);
  };
  const searchQuery = externalSearchQuery ?? localSearch;
  const setSearchQuery = (q: string) => {
    setLocalSearch(q);
    onChangeSearchQuery?.(q);
  };
  const [activeOutreach, setActiveOutreach] = useState<{
    account: AccountRecord;
    prospect: OutreachProspect | null;
  } | null>(null);
  const REACHED_OUT_LS_KEY = 'whyline_sdr_reached_out_v1';
  const [reachedOutKeys, setReachedOutKeys] = useState<Record<string, OutreachChannel>>(() => {
    try {
      const raw = localStorage.getItem(REACHED_OUT_LS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, OutreachChannel>) : {};
    } catch {
      return {};
    }
  });
  const markReachedOut = (rowKey: string, channel: OutreachChannel) => {
    setReachedOutKeys((prev) => {
      const next = { ...prev, [rowKey]: channel };
      try {
        localStorage.setItem(REACHED_OUT_LS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [findingAccountId, setFindingAccountId] = useState<string | null>(null);
  const [expandedAccountIds, setExpandedAccountIds] = useState<Record<string, boolean>>({});
  const [confirmedDuplicateKeys, setConfirmedDuplicateKeys] = useState<Record<string, boolean>>({});
  const [pendingDuplicateCandidates, setPendingDuplicateCandidates] = useState<
    PendingDuplicateCandidate[]
  >([]);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const enrichmentReady = hasLiveEnrichment(connections);

  // Filter out legacy fabricated demo contacts if any remain in persisted state
  const sanitizedProspects = useMemo(
    () => outreachProspects.filter((p) => !isLegacyDemoContact(p.fullName)),
    [outreachProspects]
  );

  const sortedAccounts = useMemo(() => {
    const scoreById = new Map(accounts.map((acc) => [acc.id, computeAccountSignalScore(acc, profile).score]));
    return [...accounts].sort(
      (a, b) =>
        (VERDICT_SORT[a.timingVerdict] ?? 3) - (VERDICT_SORT[b.timingVerdict] ?? 3) ||
        (scoreById.get(b.id) ?? 0) - (scoreById.get(a.id) ?? 0)
    );
  }, [accounts, profile]);

  // R5: Match Accounts view — only top-3 highest-scoring active accounts show "Act now";
  // remaining active accounts show "Active · Queue" instead of raw "Approach now: sit alongside".
  const topActNowIds = useMemo(() => {
    const scored = accounts
      .filter((acc) => isApproachNowVerdict(acc.timingVerdict))
      .map((acc) => ({
        id: acc.id,
        score: computeAccountSignalScore(acc, profile).score,
        order: VERDICT_SORT[acc.timingVerdict] ?? 3,
      }))
      .sort((a, b) => b.score - a.score || a.order - b.order);
    return new Set(scored.slice(0, 3).map((x) => x.id));
  }, [accounts, profile]);

  const formatTimingDisplay = (acc: AccountRecord): string => {
    if (isApproachNowVerdict(acc.timingVerdict)) {
      return topActNowIds.has(acc.id) ? 'Act now' : 'Active · Queue';
    }
    return acc.timingVerdict;
  };

  // Build flat, scannable prospect rows: real prospects per account, or target persona fallback
  const allRows = useMemo<SdrProspectRow[]>(() => {
    const rows: SdrProspectRow[] = [];
    for (const account of sortedAccounts) {
      const isApproachNow = isApproachNowVerdict(account.timingVerdict);
      const isParked = account.timingVerdict === 'Leave until';
      const prospectsForAccount = sanitizedProspects.filter((p) => p.accountId === account.id);

      if (prospectsForAccount.length > 0) {
        for (const prospect of prospectsForAccount) {
          rows.push({
            rowKey: prospect.id,
            account,
            prospect,
            displayName: prospect.fullName,
            displayTitle: prospect.title,
            isNamedPerson: true,
            isApproachNow,
            isParked,
          });
        }
      } else {
        const rawNamedFromBrief =
          account.brief.personProfile?.matchType !== 'role_fallback'
            ? account.brief.personProfile?.name?.trim()
            : undefined;
        // Only a real named person; "CISO name not public (target role: …)" is a role, not a contact
        const namedFromBrief =
          rawNamedFromBrief &&
          !isLegacyDemoContact(rawNamedFromBrief) &&
          cleanContactIdentity(rawNamedFromBrief, account.meetingPersona)
            ? rawNamedFromBrief
            : undefined;
        const hasPersonName =
          Boolean(namedFromBrief) &&
          namedFromBrief?.toLowerCase() !== account.meetingPersona.toLowerCase();
        rows.push({
          rowKey: `persona-${account.id}`,
          account,
          prospect: null,
          displayName: hasPersonName ? namedFromBrief! : account.meetingPersona,
          displayTitle: hasPersonName ? account.meetingPersona : 'Target Decision Maker',
          isNamedPerson: hasPersonName,
          isApproachNow,
          isParked,
        });
      }
    }
    return rows;
  }, [sortedAccounts, sanitizedProspects]);

  // Cross-account duplicate person index: normalized fullName -> distinct accounts
  const personAccountsMap = useMemo(() => {
    const map = new Map<string, Array<{ accountId: string; accountName: string }>>();
    for (const row of allRows) {
      if (!row.isNamedPerson) continue;
      const norm = normalizePersonName(row.displayName);
      if (!norm) continue;
      const list = map.get(norm) || [];
      if (!list.some((item) => item.accountId === row.account.id)) {
        list.push({ accountId: row.account.id, accountName: row.account.name });
        map.set(norm, list);
      }
    }
    return map;
  }, [allRows]);

  const getOtherAccountsForPerson = (accountId: string, fullName: string): string[] => {
    const norm = normalizePersonName(fullName);
    const list = personAccountsMap.get(norm);
    if (!list || list.length < 2) return [];
    return list.filter((item) => item.accountId !== accountId).map((item) => item.accountName);
  };

  const handleConfirmDuplicatePerson = (accountId: string, fullName: string) => {
    const key = `${accountId}::${normalizePersonName(fullName)}`;
    setConfirmedDuplicateKeys((prev) => ({ ...prev, [key]: true }));
    setStatusNote(`Confirmed ${fullName} at this account.`);
  };

  const handleConfirmPendingDuplicate = (candidate: PendingDuplicateCandidate) => {
    const key = `${candidate.targetAccount.id}::${normalizePersonName(candidate.prospect.fullName)}`;
    setConfirmedDuplicateKeys((prev) => ({ ...prev, [key]: true }));
    onAddOutreachProspects([candidate.prospect]);
    setExpandedAccountIds((prev) => ({ ...prev, [candidate.targetAccount.id]: true }));
    setPendingDuplicateCandidates((prev) => prev.filter((item) => item.id !== candidate.id));
    setStatusNote(
      `Confirmed and added ${candidate.prospect.fullName} to ${candidate.targetAccount.name}.`
    );
  };

  const handleDismissPendingDuplicate = (candidateId: string) => {
    setPendingDuplicateCandidates((prev) => prev.filter((item) => item.id !== candidateId));
  };

  const counts = useMemo(() => {
    const ready = allRows.filter((r) => r.isApproachNow && !reachedOutKeys[r.rowKey]).length;
    const reachedOut = allRows.filter((r) => Boolean(reachedOutKeys[r.rowKey])).length;
    return { ready, all: allRows.length, reachedOut };
  }, [allRows, reachedOutKeys]);

  const visibleRows = useMemo(() => {
    let list = allRows;
    if (activeTab === 'ready') {
      list = list.filter((r) => !r.isParked);
    } else if (activeTab === 'reached_out') {
      list = list.filter((r) => Boolean(reachedOutKeys[r.rowKey]));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.displayName.toLowerCase().includes(q) ||
          r.displayTitle.toLowerCase().includes(q) ||
          r.account.name.toLowerCase().includes(q) ||
          r.account.region.toLowerCase().includes(q)
      );
    }
    return list;
  }, [allRows, activeTab, searchQuery, reachedOutKeys]);

  const groupedCompanies = useMemo(() => {
    const groups: Array<{
      account: AccountRecord;
      rows: SdrProspectRow[];
      isApproachNow: boolean;
      isParked: boolean;
      reachedOutCount: number;
      hasRealProspects: boolean;
    }> = [];
    const byId = new Map<string, (typeof groups)[number]>();
    for (const row of visibleRows) {
      let existing = byId.get(row.account.id);
      if (!existing) {
        existing = {
          account: row.account,
          rows: [],
          isApproachNow: row.isApproachNow,
          isParked: row.isParked,
          reachedOutCount: 0,
          hasRealProspects: false,
        };
        byId.set(row.account.id, existing);
        groups.push(existing);
      }
      existing.rows.push(row);
      if (reachedOutKeys[row.rowKey]) existing.reachedOutCount += 1;
      if (row.prospect) existing.hasRealProspects = true;
    }
    return groups;
  }, [visibleRows, reachedOutKeys]);

  const hasActiveSearch = searchQuery.trim().length > 0;
  const allExpanded =
    groupedCompanies.length > 0 &&
    groupedCompanies.every((g) => Boolean(expandedAccountIds[g.account.id]));

  const toggleCompanyExpanded = (accountId: string) => {
    setExpandedAccountIds((prev) => ({ ...prev, [accountId]: !prev[accountId] }));
  };

  const handleToggleExpandAll = () => {
    const nextVal = !allExpanded;
    const nextMap: Record<string, boolean> = {};
    for (const g of groupedCompanies) {
      nextMap[g.account.id] = nextVal;
    }
    setExpandedAccountIds(nextMap);
  };

  const handleFindProspectForAccount = async (account: AccountRecord) => {
    setFindingAccountId(account.id);
    setStatusNote(null);
    try {
      const briefExecutives: Array<{
        fullName?: string;
        title?: string;
        sourceUrl?: string;
        snippet?: string;
      }> = [];
      if (
        account.brief.personProfile?.name &&
        account.brief.personProfile.matchType !== 'role_fallback' &&
        !isLegacyDemoContact(account.brief.personProfile.name)
      ) {
        briefExecutives.push({
          fullName: account.brief.personProfile.name,
          title: account.brief.personProfile.roleSubtitle || account.meetingPersona,
          snippet: account.brief.personProfile.summary?.slice(0, 180),
        });
      }
      for (const dm of account.brief.decisionMakers || []) {
        if (dm.name && dm.label !== 'Gap' && !isLegacyDemoContact(dm.name)) {
          briefExecutives.push({
            fullName: dm.name,
            title: dm.title,
            sourceUrl: dm.sourceUrl,
            snippet: dm.roleInDecision,
          });
        }
      }

      const res = await searchOutreachPeopleLive(connections, {
        accountId: account.id,
        companyName: account.name,
        domain: account.domain,
        provider: profile.enrichmentProvider,
        unitCostUsd: profile.enrichmentUnitCostUsd,
        targetRoles: profile.icpRoles,
        briefExecutives,
      });
      const cleanedResults = res.prospects.filter((p) => !isLegacyDemoContact(p.fullName));
      if (cleanedResults.length > 0) {
        const safeToAdd: OutreachProspect[] = [];
        const flaggedDuplicates: PendingDuplicateCandidate[] = [];

        for (const prospect of cleanedResults) {
          const norm = normalizePersonName(prospect.fullName);
          const existingAtOtherAccounts = (personAccountsMap.get(norm) || [])
            .filter((item) => item.accountId !== account.id)
            .map((item) => item.accountName);
          const alreadyConfirmed = Boolean(confirmedDuplicateKeys[`${account.id}::${norm}`]);

          if (existingAtOtherAccounts.length > 0 && !alreadyConfirmed) {
            flaggedDuplicates.push({
              id: `${account.id}::${norm}::${prospect.id}`,
              prospect,
              targetAccount: account,
              existingAccountNames: existingAtOtherAccounts,
            });
          } else {
            safeToAdd.push(prospect);
          }
        }

        if (safeToAdd.length > 0) {
          onAddOutreachProspects(safeToAdd);
          setExpandedAccountIds((prev) => ({ ...prev, [account.id]: true }));
        }

        if (flaggedDuplicates.length > 0) {
          setPendingDuplicateCandidates((prev) => {
            const existingKeys = new Set(
              prev.map(
                (item) =>
                  `${item.targetAccount.id}::${normalizePersonName(item.prospect.fullName)}`
              )
            );
            const nextNew = flaggedDuplicates.filter(
              (item) =>
                !existingKeys.has(
                  `${item.targetAccount.id}::${normalizePersonName(item.prospect.fullName)}`
                )
            );
            return [...prev, ...nextNew];
          });
        }

        if (safeToAdd.length > 0 && flaggedDuplicates.length > 0) {
          setStatusNote(
            `Added ${safeToAdd.length} verified contact${safeToAdd.length === 1 ? '' : 's'} for ${account.name}. ${flaggedDuplicates.length} cross-account match${flaggedDuplicates.length === 1 ? '' : 'es'} held for confirmation below.`
          );
        } else if (flaggedDuplicates.length > 0) {
          setStatusNote(
            `Held ${flaggedDuplicates.length} contact${flaggedDuplicates.length === 1 ? '' : 's'} for ${account.name} — already listed at another account. Confirm below to add.`
          );
        } else {
          setStatusNote(
            res.note ||
              `Added ${safeToAdd.length} verified contact${safeToAdd.length === 1 ? '' : 's'} for ${account.name}.`
          );
        }
      } else {
        setStatusNote(res.note || `No verified named contacts found for ${account.name} yet.`);
      }
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to find verified contacts right now.');
    } finally {
      setFindingAccountId(null);
    }
  };

  const handleRevealClick = async (row: SdrProspectRow) => {
    if (!row.prospect) return;
    setRevealingId(row.prospect.id);
    setStatusNote(null);
    try {
      const res = await revealContactLive(connections, {
        prospect: row.prospect,
        domain: row.account.domain,
      });
      if (res.mode !== 'live' || (!res.email && !res.phone)) {
        setStatusNote(
          res.note ||
            `No verified direct email or phone returned for ${row.prospect.fullName} — connect Lusha or Apollo to reveal contact details.`
        );
        return;
      }
      const providerTyped: EnrichmentProvider =
        res.provider === 'Apollo'
          ? 'Apollo'
          : res.provider === 'Lusha'
            ? 'Lusha'
            : row.prospect.provider;
      onRevealContact(row.prospect, row.account.name, {
        email: res.email || '',
        phone: res.phone || '',
        provider: providerTyped,
      });
      setStatusNote(res.note || `Revealed verified contact details for ${row.prospect.fullName}.`);
    } catch {
      setStatusNote(
        `Could not reach ${profile.enrichmentProvider} enrichment — contact details were not fabricated.`
      );
    } finally {
      setRevealingId(null);
    }
  };

  const tabs: Array<{ id: SdrProspectTab; label: string; count: number }> = [
    { id: 'ready', label: 'Ready to Reach Out', count: counts.ready },
    { id: 'all', label: 'All Contacts', count: counts.all },
    { id: 'reached_out', label: 'Reached Out', count: counts.reachedOut },
  ];

  return (
    <div className="space-y-4">
      {/* Gong-Style Frosted Secondary Sub-Header */}
      <section className="gong-subbar overflow-hidden rounded-2xl border border-[#8B5CF6]/25">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9E3FC]/80 px-3 sm:px-5">
          <LiquidGlassTrack
            activeKey={activeTab}
            variant="tab"
            pillClassName="rounded-t-xl"
            role="tablist"
            aria-label="Prospect views"
            className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-1"
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  data-liquid-key={tab.id}
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`compact-pill relative inline-flex shrink-0 items-center gap-2 rounded-t-xl px-3.5 py-2.5 text-xs transition cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'font-semibold text-[#111827]'
                      : 'font-medium text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`inline-flex min-w-[20px] items-center justify-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums transition-colors ${
                      isActive ? 'bg-[#111827] text-[#C4B5FD]' : 'bg-[#ECEEF4]/90 text-[#4B5563]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </LiquidGlassTrack>

          <div className="flex items-center gap-2 py-2 md:hidden w-full sm:w-auto">
            <div className="relative flex-1 sm:w-52">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search prospects..."
                className="h-8 w-full rounded-lg border border-[#ECEEF4] bg-white/85 pl-8 pr-2.5 text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:px-5">
          <div className="text-xs text-[#4B5563]">
            <strong className="font-semibold text-[#111827]">{groupedCompanies.length} {groupedCompanies.length === 1 ? 'company' : 'companies'}</strong>
            {' · '}
            <strong className="font-semibold text-[#111827]">{visibleRows.length} {visibleRows.length === 1 ? 'contact' : 'contacts'}</strong>
            {' '}— click a company card to expand its contacts.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {groupedCompanies.length > 0 && (
              <button
                type="button"
                onClick={handleToggleExpandAll}
                className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111827] cursor-pointer"
              >
                <ChevronsUpDown className="h-3.5 w-3.5 text-[#6D28D9]" />
                {allExpanded ? 'Collapse all' : 'Expand all'}
              </button>
            )}
            <Behaviour13Badge context="outreach" />
          </div>
        </div>
      </section>

      {pendingDuplicateCandidates.length > 0 && (
        <div className="rounded-2xl border border-[#F59E0B]/40 bg-[#FFFBEB]/95 px-4 py-3.5 text-xs text-[#92400E] shadow-xs space-y-2.5">
          <div className="flex items-center gap-2 font-semibold text-[#92400E]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              Cross-account duplicate check — confirm before adding{' '}
              {pendingDuplicateCandidates.length === 1
                ? 'this contact'
                : `${pendingDuplicateCandidates.length} contacts`}
            </span>
          </div>
          <div className="space-y-2">
            {pendingDuplicateCandidates.map((candidate) => (
              <div
                key={candidate.id}
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#F59E0B]/30 bg-white/90 px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[#111827]">
                    {candidate.prospect.fullName}
                    {candidate.prospect.title ? (
                      <span className="font-normal text-[#4B5563]">
                        {' '}
                        · {candidate.prospect.title}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#92400E]">
                    Already listed at{' '}
                    <strong>{candidate.existingAccountNames.join(', ')}</strong>. Confirm they
                    also hold a role at <strong>{candidate.targetAccount.name}</strong> before
                    adding.
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleConfirmPendingDuplicate(candidate)}
                    className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#D97706]/35 bg-[#FEF3C7] px-3 py-1.5 text-[11px] font-semibold text-[#92400E] hover:bg-[#FDE68A] cursor-pointer"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    Confirm &amp; Add
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDismissPendingDuplicate(candidate.id)}
                    aria-label={`Skip ${candidate.prospect.fullName}`}
                    className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                    Skip
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {statusNote && (
        <div className="flex items-center justify-between rounded-xl border border-[#12804A]/25 bg-[#EFF7F3]/90 px-4 py-2.5 text-xs font-medium text-[#12804A] backdrop-blur-md">
          <span>{statusNote}</span>
          <button
            type="button"
            onClick={() => setStatusNote(null)}
            className="text-[11px] font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Company-Grouped Expandable Liquid Glass Cards */}
      {groupedCompanies.length === 0 ? (
        <section className="gong-glass-sheet overflow-hidden rounded-2xl px-6 py-12 text-center">
          <p className="text-sm font-semibold text-[#191626]">No contacts in this view yet.</p>
          <p className="mt-1 text-xs text-[#6B7280]">
            Switch to All Contacts or clear your search filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setActiveTab('all');
              setSearchQuery('');
            }}
            className="btn-parchment mt-3.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#111827] cursor-pointer"
          >
            Show All Contacts
          </button>
        </section>
      ) : (
        <div className="space-y-3">
          {groupedCompanies.map((group) => {
            const { account, rows, isApproachNow, isParked, reachedOutCount, hasRealProspects } = group;
            const isExpanded = hasActiveSearch || Boolean(expandedAccountIds[account.id]);
            const isFinding = findingAccountId === account.id;
            const safeCity = resolveSafeHqCity(account.hqCity, account.region);
            const previewRows = rows.slice(0, 2);
            const extraCount = Math.max(0, rows.length - 2);
            const unconfirmedDupCount = rows.filter((r) => {
              if (!r.isNamedPerson) return false;
              const others = getOtherAccountsForPerson(account.id, r.displayName);
              const dupKey = `${account.id}::${normalizePersonName(r.displayName)}`;
              return others.length > 0 && !confirmedDuplicateKeys[dupKey];
            }).length;

            return (
              <section
                key={account.id}
                className={`glass-card overflow-hidden rounded-2xl transition ${
                  isParked ? 'opacity-75' : ''
                }`}
              >
                {/* Collapsed / Expandable Company Header Row */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onClick={() => toggleCompanyExpanded(account.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleCompanyExpanded(account.id);
                    }
                  }}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5 sm:py-4 transition-colors hover:bg-[#F8F9FC]/75 cursor-pointer"
                >
                  {/* Left: Account Logo + Name + Safe Location + Preview Names & Titles */}
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <AccountLogo
                      name={account.name}
                      domain={account.domain}
                      size="md"
                      muted={isParked}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display truncate text-[15.5px] font-semibold text-[#111827]">
                          {account.name}
                        </h3>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F3EFFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#6D28D9] tabular-nums">
                          <Users className="h-3 w-3" />
                          {rows.length} {rows.length === 1 ? 'contact' : 'contacts'}
                        </span>
                        {reachedOutCount > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#12804A]/25 bg-[#E7F8EE] px-2 py-0.5 text-[10.5px] font-semibold text-[#12804A] tabular-nums">
                            <CheckCircle2 className="h-3 w-3" />
                            {reachedOutCount} reached out
                          </span>
                        )}
                        {unconfirmedDupCount > 0 && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#F59E0B]/40 bg-[#FEF3C7] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#92400E]">
                            <AlertTriangle className="h-3 w-3 text-[#D97706]" />
                            Listed at multiple accounts — confirm
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#6B7280]">
                        {formatAccountPlace({ ...account, hqCity: safeCity })}
                      </p>
                      {!isExpanded && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#4B5563]">
                          {previewRows.map((r, idx) => {
                            const showTitle =
                              Boolean(r.displayTitle) &&
                              normalizePersonName(r.displayTitle) !==
                                normalizePersonName(r.displayName);
                            return (
                              <span
                                key={r.rowKey}
                                className="inline-flex max-w-full items-center truncate"
                              >
                                <span className="font-medium text-[#111827]">{r.displayName}</span>
                                {showTitle && (
                                  <span className="text-[#6B7280]"> · {r.displayTitle}</span>
                                )}
                                {idx < previewRows.length - 1 && (
                                  <span className="ml-2 text-[#D1D5DB]" aria-hidden="true">
                                    |
                                  </span>
                                )}
                              </span>
                            );
                          })}
                          {extraCount > 0 && (
                            <span className="font-medium text-[#6D28D9]">+{extraCount} more</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right: Timing Badge + Find Contacts + Expand Chevron */}
                  <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
                    <div className="hidden sm:block">
                      <TimingBadge
                        verdict={formatTimingDisplay(account)}
                        leaveLabel={account.leaveUntilLabel}
                        title={
                          isApproachNowVerdict(account.timingVerdict)
                            ? `${formatTimingDisplay(account)} (${account.timingVerdict})`
                            : undefined
                        }
                      />
                    </div>
                    <button
                      type="button"
                      disabled={isFinding}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleFindProspectForAccount(account);
                      }}
                      title={hasRealProspects ? `Find additional contacts at ${account.name}` : `Find named executives at ${account.name}`}
                      className="btn-parchment compact-pill inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer disabled:opacity-50"
                    >
                      {isFinding ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6D28D9]" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5 text-[#6D28D9]" />
                      )}
                      <span className="hidden md:inline">{hasRealProspects ? 'Find more' : 'Find'}</span>
                    </button>
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border transition ${
                        isExpanded
                          ? 'border-[#C4B5FD] bg-[#F3EFFE] text-[#6D28D9]'
                          : 'border-[#E5E7F0] bg-white/85 text-[#4B5563]'
                      }`}
                    >
                      {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </span>
                  </div>
                </div>

                {/* Expanded Contacts List for This Company */}
                {isExpanded && (
                  <div className="animate-accordion border-t border-[#ECEEF4] bg-[#F8F9FC]/65">
                    {/* Mobile Timing Strip inside expanded card */}
                    <div className="flex items-center justify-between border-b border-[#ECEEF4]/80 px-4 py-2 sm:hidden">
                      <TimingBadge
                        verdict={formatTimingDisplay(account)}
                        leaveLabel={account.leaveUntilLabel}
                      />
                    </div>

                    <div className="divide-y divide-[#ECEEF4]">
                      {rows.map((row) => {
                        const sentChannel = reachedOutKeys[row.rowKey];
                        const isRevealing = row.prospect && revealingId === row.prospect.id;
                        const otherAccounts = row.isNamedPerson
                          ? getOtherAccountsForPerson(account.id, row.displayName)
                          : [];
                        const dupConfirmKey = `${account.id}::${normalizePersonName(row.displayName)}`;
                        const isDuplicateConfirmed = Boolean(confirmedDuplicateKeys[dupConfirmKey]);
                        const showDuplicateWarning =
                          otherAccounts.length > 0 && !isDuplicateConfirmed;

                        return (
                          <div
                            key={row.rowKey}
                            className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 transition-colors hover:bg-white/80"
                          >
                            {/* Contact Details */}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-display truncate text-[14.5px] font-semibold text-[#111827]">
                                  {row.displayName}
                                </span>
                                {sentChannel && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#12804A]/25 bg-[#E7F8EE] px-2 py-0.5 text-[10px] font-semibold text-[#12804A]">
                                    <CheckCircle2 className="h-2.5 w-2.5" /> Reached out
                                  </span>
                                )}
                                {showDuplicateWarning && (
                                  <span
                                    title={`Also listed at: ${otherAccounts.join(', ')}`}
                                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#F59E0B]/40 bg-[#FEF3C7] pl-2.5 pr-1 py-0.5 text-[10.5px] font-semibold text-[#92400E]"
                                  >
                                    <AlertTriangle className="h-3 w-3 shrink-0 text-[#D97706]" />
                                    <span>Listed at multiple accounts — confirm</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleConfirmDuplicatePerson(account.id, row.displayName)
                                      }
                                      className="compact-pill rounded-full bg-[#D97706] px-2 py-0.5 text-[10px] font-bold text-white hover:bg-[#B45309] cursor-pointer"
                                    >
                                      Confirm
                                    </button>
                                  </span>
                                )}
                                {otherAccounts.length > 0 && isDuplicateConfirmed && (
                                  <span
                                    title={`Confirmed dual listing (also at ${otherAccounts.join(', ')})`}
                                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#12804A]/25 bg-[#E7F8EE] px-2 py-0.5 text-[10px] font-semibold text-[#12804A]"
                                  >
                                    <CheckCircle2 className="h-2.5 w-2.5" /> Multi-account confirmed
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate text-xs text-[#4B5563]">
                                {row.displayTitle}
                              </p>
                              {row.prospect?.isRevealed && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11.5px] text-[#374151]">
                                  {row.prospect.revealedEmail && (
                                    <span className="inline-flex items-center gap-1">
                                      <Mail className="h-3 w-3 text-[#6D28D9]" />
                                      {row.prospect.revealedEmail}
                                    </span>
                                  )}
                                  {row.prospect.revealedPhone && (
                                    <span className="inline-flex items-center gap-1">
                                      <Phone className="h-3 w-3 text-[#12804A]" />
                                      {row.prospect.revealedPhone}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Contact Actions */}
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                              {row.prospect ? (
                                enrichmentReady && !row.prospect.isRevealed ? (
                                  <button
                                    type="button"
                                    disabled={Boolean(isRevealing)}
                                    onClick={() => void handleRevealClick(row)}
                                    title={`Reveal direct email & phone (${row.prospect.provider} · $${row.prospect.revealCostUsd.toFixed(2)})`}
                                    className="btn-parchment compact-pill inline-flex h-8 w-[84px] shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer disabled:opacity-50"
                                  >
                                    {isRevealing ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Eye className="h-3 w-3 text-[#6D28D9]" />
                                    )}
                                    <span>Reveal</span>
                                  </button>
                                ) : !row.prospect.isRevealed ? (
                                  <a
                                    href={
                                      row.prospect.publicProfileUrl &&
                                      /^https?:\/\//i.test(row.prospect.publicProfileUrl) &&
                                      row.prospect.publicProfileUrl !== 'https://www.linkedin.com'
                                        ? row.prospect.publicProfileUrl
                                        : `https://www.linkedin.com/search/results/all/?keywords=${encodeURIComponent(
                                            `${row.displayName} ${account.name}`
                                          )}`
                                    }
                                    target="_blank"
                                    rel="noreferrer"
                                    title="Open public profile or LinkedIn search for this contact"
                                    className="btn-parchment compact-pill inline-flex h-8 w-[84px] shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827]"
                                  >
                                    <span>Profile</span>
                                    <ExternalLink className="h-3 w-3 text-[#6D28D9]" />
                                  </a>
                                ) : null
                              ) : null}

                              <button
                                type="button"
                                onClick={() => {
                                  onSelectAccount(account.id);
                                  setActiveOutreach({ account, prospect: row.prospect });
                                }}
                                className={`compact-pill inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                                  isApproachNow && !isParked
                                    ? 'btn-sage'
                                    : 'btn-parchment text-[#111827]'
                                }`}
                              >
                                <Send className="h-3 w-3 shrink-0" />
                                <span>Good to Reach Out</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Shared Outreach Message Generator Modal */}
      <OutreachMessageModal
        open={Boolean(activeOutreach)}
        onClose={() => setActiveOutreach(null)}
        account={activeOutreach?.account || null}
        prospect={activeOutreach?.prospect || null}
        sellerProfile={profile}
        onMarkSent={(acc, channel, prospect) => {
          const key = prospect ? prospect.id : `persona-${acc.id}`;
          markReachedOut(key, channel);
        }}
      />
    </div>
  );
}
