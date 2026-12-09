import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  Loader2,
  Mail,
  Phone,
  Search,
  Send,
  UserPlus,
} from 'lucide-react';
import {
  AccountRecord,
  CreditLedgerEntry,
  EnrichmentProvider,
  OutreachProspect,
  SellerProfile,
  TimingVerdict,
} from '../../types/whyline';
import {
  AccountLogo,
  Behaviour13Badge,
  TimingBadge,
} from '../shared/UiPrimitives';
import { OutreachMessageModal, OutreachChannel } from '../shared/OutreachMessageModal';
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

interface SdrProspectRow {
  rowKey: string;
  account: AccountRecord;
  prospect: OutreachProspect | null;
  displayName: string;
  displayTitle: string;
  isApproachNow: boolean;
  isParked: boolean;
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
  const [reachedOutKeys, setReachedOutKeys] = useState<Record<string, OutreachChannel>>({});
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [findingAccountId, setFindingAccountId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const enrichmentReady = hasLiveEnrichment(connections);

  const sortedAccounts = useMemo(
    () =>
      [...accounts].sort(
        (a, b) => (VERDICT_SORT[a.timingVerdict] ?? 3) - (VERDICT_SORT[b.timingVerdict] ?? 3)
      ),
    [accounts]
  );

  // Build flat, scannable prospect rows: real prospects per account, or target persona fallback
  const allRows = useMemo<SdrProspectRow[]>(() => {
    const rows: SdrProspectRow[] = [];
    for (const account of sortedAccounts) {
      const isApproachNow = isApproachNowVerdict(account.timingVerdict);
      const isParked = account.timingVerdict === 'Leave until';
      const prospectsForAccount = outreachProspects.filter((p) => p.accountId === account.id);

      if (prospectsForAccount.length > 0) {
        for (const prospect of prospectsForAccount) {
          rows.push({
            rowKey: prospect.id,
            account,
            prospect,
            displayName: prospect.fullName,
            displayTitle: prospect.title,
            isApproachNow,
            isParked,
          });
        }
      } else {
        const namedFromBrief = account.brief.personProfile?.name?.trim();
        const hasPersonName =
          Boolean(namedFromBrief) &&
          namedFromBrief?.toLowerCase() !== account.meetingPersona.toLowerCase();
        rows.push({
          rowKey: `persona-${account.id}`,
          account,
          prospect: null,
          displayName: hasPersonName ? namedFromBrief! : account.meetingPersona,
          displayTitle: hasPersonName ? account.meetingPersona : 'Target Decision Maker',
          isApproachNow,
          isParked,
        });
      }
    }
    return rows;
  }, [sortedAccounts, outreachProspects]);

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
      if (account.brief.personProfile?.name && account.brief.personProfile.matchType !== 'role_fallback') {
        briefExecutives.push({
          fullName: account.brief.personProfile.name,
          title: account.brief.personProfile.roleSubtitle || account.meetingPersona,
          snippet: account.brief.personProfile.summary?.slice(0, 180),
        });
      }
      for (const dm of account.brief.decisionMakers || []) {
        if (dm.name && dm.label !== 'Gap') {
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
      if (res.prospects.length > 0) {
        onAddOutreachProspects(res.prospects);
        setStatusNote(res.note || `Added ${res.prospects.length} verified contact${res.prospects.length === 1 ? '' : 's'} for ${account.name}.`);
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
      <section className="gong-subbar overflow-hidden rounded-2xl border border-[#C9A45C]/25">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6DEC9]/80 px-3 sm:px-5">
          <div role="tablist" aria-label="Prospect views" className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`compact-pill relative inline-flex shrink-0 items-center gap-2 px-3 py-3 text-xs transition cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'font-semibold text-[#111114]'
                      : 'font-medium text-[#5C5750] hover:text-[#111114]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`inline-flex min-w-[20px] items-center justify-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                      isActive ? 'bg-[#111114] text-[#E6CA8A]' : 'bg-[#ECE6DA]/90 text-[#5C5750]'
                    }`}
                  >
                    {tab.count}
                  </span>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-t-full bg-[#C9A45C]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 py-2 md:hidden w-full sm:w-auto">
            <div className="relative flex-1 sm:w-52">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#787168]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search prospects..."
                className="h-8 w-full rounded-lg border border-[#DFD8CC] bg-white/85 pl-8 pr-2.5 text-xs text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:px-5">
          <div className="text-xs text-[#5C5750]">
            <strong className="font-semibold text-[#111114]">{counts.ready} contacts</strong> ready now · click{' '}
            <strong className="font-semibold text-[#111114]">Good to Reach Out</strong> to draft a tailored message.
          </div>
          <Behaviour13Badge context="outreach" />
        </div>
      </section>

      {statusNote && (
        <div className="flex items-center justify-between rounded-xl border border-[#14533C]/25 bg-[#EFF7F3]/90 px-4 py-2.5 text-xs font-medium text-[#14533C] backdrop-blur-md">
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

      {/* Structured Column-Divided Frosted Glass Prospect List */}
      <section className="gong-glass-sheet overflow-hidden rounded-2xl">
        {/* Desktop Tinted Rollup Column Header */}
        <div className="desktop-only-view hidden md:grid grid-cols-[minmax(0,1.3fr)_minmax(0,1.05fr)_minmax(0,0.88fr)_272px] items-stretch border-b border-[#E5DCC9] divide-x divide-[#E8DFCE]/85">
          <div className="flex items-center justify-between bg-white/25 px-5 py-2.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#5C5750]">
              Contact
            </span>
            <span className="text-[10.5px] font-medium text-[#787168] tabular-nums">
              {visibleRows.length} shown
            </span>
          </div>
          <div className="flex items-center bg-white/25 px-4 py-2.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#5C5750]">
              Account
            </span>
          </div>
          <div className="gong-rollup-header flex items-center justify-center px-3 py-2.5 text-center">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#7D5E22]">
              Timing
            </span>
          </div>
          <div className="gong-rollup-header flex items-center justify-center px-4 py-2.5 text-center">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#7D5E22]">
              Outreach Action
            </span>
          </div>
        </div>

        {/* Prospect Rows */}
        {visibleRows.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-[#18171B]">No contacts in this view yet.</p>
            <p className="mt-1 text-xs text-[#736C63]">
              Switch to All Contacts or clear your search filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setActiveTab('all');
                setSearchQuery('');
              }}
              className="btn-parchment mt-3.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#111114] cursor-pointer"
            >
              Show All Contacts
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#EAE2D2]/90">
            {visibleRows.map((row) => {
              const sentChannel = reachedOutKeys[row.rowKey];
              const isRevealing = row.prospect && revealingId === row.prospect.id;
              const isFinding = findingAccountId === row.account.id;

              return (
                <div
                  key={row.rowKey}
                  className={`transition-colors bg-white/20 hover:bg-white/50 ${
                    row.isParked ? 'opacity-70' : ''
                  }`}
                >
                  {/* Desktop Column-Divided Frosted Row */}
                  <div className="desktop-only-view grid grid-cols-[minmax(0,1.3fr)_minmax(0,1.05fr)_minmax(0,0.88fr)_272px] items-stretch divide-x divide-[#ECE4D4]/85">
                    {/* Col 1: Prospect Name & Title + Optional Revealed Contact */}
                    <div className="min-w-0 flex flex-col justify-center px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <span className="font-display truncate text-[15px] font-semibold text-[#111114]">
                          {row.displayName}
                        </span>
                        {sentChannel && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10px] font-semibold text-[#14533C]">
                            <CheckCircle2 className="h-2.5 w-2.5" /> Reached out
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#5C5750]">{row.displayTitle}</p>
                      {row.prospect?.isRevealed && (
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-[#5C5750]">
                          {row.prospect.revealedEmail && (
                            <span className="inline-flex items-center gap-1">
                              <Mail className="h-3 w-3 text-[#8F6B29]" />
                              {row.prospect.revealedEmail}
                            </span>
                          )}
                          {row.prospect.revealedPhone && (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="h-3 w-3 text-[#14533C]" />
                              {row.prospect.revealedPhone}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Col 2: Account Logo + Name + Region */}
                    <div className="flex min-w-0 items-center gap-2.5 px-4 py-3.5">
                      <AccountLogo
                        name={row.account.name}
                        domain={row.account.domain}
                        size="sm"
                        muted={row.isParked}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[#111114]">
                          {row.account.name}
                        </div>
                        <div className="truncate text-[11px] text-[#787168]">
                          {row.account.hqCity}, {row.account.region}
                        </div>
                      </div>
                    </div>

                    {/* Col 3: Timing Badge */}
                    <div
                      className={`flex items-center justify-center min-w-0 px-3 py-3.5 ${
                        row.isApproachNow && !row.isParked ? 'gong-cell-flag-emerald' : ''
                      }`}
                    >
                      <TimingBadge
                        verdict={row.account.timingVerdict}
                        leaveLabel={row.account.leaveUntilLabel}
                      />
                    </div>

                    {/* Col 4: Good to Reach Out CTA + Smart Reveal / Profile / Find */}
                    <div className="flex items-center justify-center gap-2 px-3.5 py-3.5">
                      {row.prospect ? (
                        enrichmentReady && !row.prospect.isRevealed ? (
                          <button
                            type="button"
                            disabled={Boolean(isRevealing)}
                            onClick={() => void handleRevealClick(row)}
                            title={`Reveal direct email & phone (${row.prospect.provider} · $${row.prospect.revealCostUsd.toFixed(2)})`}
                            className="btn-parchment compact-pill inline-flex h-8 w-[84px] shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[#5C5750] hover:text-[#111114] cursor-pointer disabled:opacity-50"
                          >
                            {isRevealing ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Eye className="h-3 w-3 text-[#8F6B29]" />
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
                                    `${row.displayName} ${row.account.name}`
                                  )}`
                            }
                            target="_blank"
                            rel="noreferrer"
                            title="Open public profile or LinkedIn search for this contact"
                            className="btn-parchment compact-pill inline-flex h-8 w-[84px] shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[#5C5750] hover:text-[#111114]"
                          >
                            <span>Profile</span>
                            <ExternalLink className="h-3 w-3 text-[#8F6B29]" />
                          </a>
                        ) : (
                          <span className="inline-block w-[84px] shrink-0" aria-hidden="true" />
                        )
                      ) : (
                        <button
                          type="button"
                          disabled={isFinding}
                          onClick={() => void handleFindProspectForAccount(row.account)}
                          title="Find named executives for this account"
                          className="btn-parchment compact-pill inline-flex h-8 w-[84px] shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-[#5C5750] hover:text-[#111114] cursor-pointer disabled:opacity-50"
                        >
                          {isFinding ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <UserPlus className="h-3 w-3 text-[#8F6B29]" />
                          )}
                          <span>Find</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          onSelectAccount(row.account.id);
                          setActiveOutreach({ account: row.account, prospect: row.prospect });
                        }}
                        className={`compact-pill inline-flex h-8 w-[156px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                          row.isApproachNow && !row.isParked
                            ? 'btn-sage'
                            : 'btn-parchment text-[#111114]'
                        }`}
                      >
                        <Send className="h-3 w-3 shrink-0" />
                        <span>Good to Reach Out</span>
                      </button>
                    </div>
                  </div>

                  {/* Mobile Compact Row */}
                  <div className="mobile-only-view space-y-2.5 px-3.5 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AccountLogo
                          name={row.account.name}
                          domain={row.account.domain}
                          size="sm"
                          muted={row.isParked}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-[#111114]">
                            {row.displayName}
                          </div>
                          <div className="truncate text-[11px] text-[#5C5750]">
                            {row.displayTitle} · {row.account.name}
                          </div>
                        </div>
                      </div>
                      {sentChannel && (
                        <span className="shrink-0 rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10px] font-semibold text-[#14533C]">
                          Sent
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <TimingBadge
                        verdict={row.account.timingVerdict}
                        leaveLabel={row.account.leaveUntilLabel}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onSelectAccount(row.account.id);
                          setActiveOutreach({ account: row.account, prospect: row.prospect });
                        }}
                        className={`compact-pill inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
                          row.isApproachNow && !row.isParked
                            ? 'btn-sage'
                            : 'btn-parchment text-[#111114]'
                        }`}
                      >
                        <Send className="h-3 w-3" />
                        Good to Reach Out
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Shared Outreach Message Generator Modal */}
      <OutreachMessageModal
        open={Boolean(activeOutreach)}
        onClose={() => setActiveOutreach(null)}
        account={activeOutreach?.account || null}
        prospect={activeOutreach?.prospect || null}
        sellerProfile={profile}
        onMarkSent={(acc, channel, prospect) => {
          const key = prospect ? prospect.id : `persona-${acc.id}`;
          setReachedOutKeys((prev) => ({ ...prev, [key]: channel }));
        }}
      />
    </div>
  );
}
