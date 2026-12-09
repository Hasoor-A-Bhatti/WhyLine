import { FrameworkKey, MeddpiccLetter, QualificationLetterItem, QualificationStatus } from '../types/whyline';

export interface FrameworkViewItem {
  displayCode: string;
  displayName: string;
  mappedLetters: MeddpiccLetter[];
  primaryLetter: MeddpiccLetter;
  definition: string;
  status: QualificationStatus;
  evidence: string;
  evidenceSource: string;
  whatIsMissing: string;
  closingQuestion: string;
  lastUpdatedBy: string;
  lastUpdatedAt: string;
}

export const FRAMEWORK_LABELS: Record<FrameworkKey, string> = {
  MEDDPICC: 'MEDDPICC',
  BANT: 'BANT',
  SPICED: 'SPICED',
  NONE: 'No formal process',
  CUSTOM: 'Upload your own',
};

const STATUS_RANK: Record<QualificationStatus, number> = {
  Unknown: 0,
  Hypothesis: 1,
  'Buyer stated': 2,
  'Confirmed verbal': 3,
  Confirmed: 4,
};

const DEFAULT_CUSTOM_CRITERIA: Array<{ code: string; name: string; definition: string }> = [
  { code: 'P1', name: 'Executive Priority', definition: 'Board or C-level priority confirmed in writing.' },
  { code: 'R1', name: 'Residency & InfoSec', definition: 'In-country data residency and security sign-off criteria.' },
  { code: 'B1', name: 'Budget Envelope', definition: 'Approved programme budget envelope and named sponsor.' },
  { code: 'T1', name: 'Go-Live Window', definition: 'Agreed dates from technical validation to production.' },
];

/**
 * Behaviour 7 & E21: Framework is a setting, not a rebuild.
 * Always stores MEDDPICC underneath; renders BANT, SPICED, No formal process, or Custom criteria as live views.
 */
export function mapQualificationToFramework(
  letters: Record<MeddpiccLetter, QualificationLetterItem>,
  framework: FrameworkKey,
  customCriteria?: Array<{ code: string; name: string; definition: string }>
): FrameworkViewItem[] {
  const safeFramework: FrameworkKey =
    framework in FRAMEWORK_LABELS ? framework : 'MEDDPICC';

  if (safeFramework === 'MEDDPICC') {
    const order: MeddpiccLetter[] = ['M', 'E', 'D1', 'D2', 'P', 'I', 'C1', 'C2'];
    return order.map((key) => {
      const item = letters[key];
      return {
        displayCode: item.code,
        displayName: item.name,
        mappedLetters: [key],
        primaryLetter: key,
        definition: item.definition,
        status: item.status,
        evidence: item.evidence,
        evidenceSource: item.evidenceSource,
        whatIsMissing: item.whatIsMissing,
        closingQuestion: item.closingQuestion,
        lastUpdatedBy: item.lastUpdatedBy,
        lastUpdatedAt: item.lastUpdatedAt,
      };
    });
  }

  if (safeFramework === 'CUSTOM') {
    const criteria = customCriteria && customCriteria.length > 0 ? customCriteria : DEFAULT_CUSTOM_CRITERIA;
    const baseOrder: MeddpiccLetter[] = ['I', 'D1', 'M', 'E', 'D2', 'P', 'C1', 'C2'];
    return criteria.map((c, idx) => {
      const mappedKey = baseOrder[idx % baseOrder.length];
      const item = letters[mappedKey];
      return {
        displayCode: c.code || `C${idx + 1}`,
        displayName: c.name,
        mappedLetters: [mappedKey],
        primaryLetter: mappedKey,
        definition: `${c.definition} (Mapped to MEDDPICC ${mappedKey})`,
        status: item.status,
        evidence: item.evidence,
        evidenceSource: item.evidenceSource,
        whatIsMissing: item.whatIsMissing,
        closingQuestion: item.closingQuestion,
        lastUpdatedBy: item.lastUpdatedBy,
        lastUpdatedAt: item.lastUpdatedAt,
      };
    });
  }

  const mappings: Record<
    'BANT' | 'SPICED' | 'NONE',
    Array<{ code: string; name: string; definition: string; mapped: MeddpiccLetter[] }>
  > = {
    BANT: [
      {
        code: 'B',
        name: 'Budget',
        definition: 'Approved or reallocatable budget tied to measurable business metrics.',
        mapped: ['M'],
      },
      {
        code: 'A',
        name: 'Authority',
        definition: 'Economic Buyer with final budget and commercial sign-off authority.',
        mapped: ['E', 'C1'],
      },
      {
        code: 'N',
        name: 'Need',
        definition: 'Identified executive pain and technical/commercial decision criteria.',
        mapped: ['I', 'D1'],
      },
      {
        code: 'T',
        name: 'Timeline',
        definition: 'Decision process milestones and legal/procurement paper process dates.',
        mapped: ['D2', 'P'],
      },
    ],
    SPICED: [
      {
        code: 'S',
        name: 'Situation',
        definition: 'Current operating architecture, regulatory posture, and competitive landscape.',
        mapped: ['C2'],
      },
      {
        code: 'P',
        name: 'Pain',
        definition: 'Explicit operational, compliance, or executive pain confirmed by the buyer.',
        mapped: ['I'],
      },
      {
        code: 'I',
        name: 'Impact',
        definition: 'Quantified business metrics and board-level outcomes expected from change.',
        mapped: ['M'],
      },
      {
        code: 'C',
        name: 'Critical Event',
        definition: 'Compelling deadline driven by decision and procurement/paper milestones.',
        mapped: ['D2', 'P'],
      },
      {
        code: 'E',
        name: 'Economic / Decision',
        definition: 'Economic Buyer, internal Champion, and formal selection criteria.',
        mapped: ['E', 'D1', 'C1'],
      },
    ],
    NONE: [
      {
        code: '1',
        name: 'Why Now (Pain & Value)',
        definition: 'Verified pain and external trigger creating urgency this quarter.',
        mapped: ['I', 'M'],
      },
      {
        code: '2',
        name: 'Who Decides',
        definition: 'Economic Buyer authority and an active internal Champion.',
        mapped: ['E', 'C1'],
      },
      {
        code: '3',
        name: 'How They Buy',
        definition: 'Decision criteria, procurement paper process, and competitive differentiation.',
        mapped: ['D1', 'D2', 'P', 'C2'],
      },
    ],
  };

  return mappings[safeFramework].map((group) => {
    const primary = letters[group.mapped[0]];
    const lowest = group.mapped
      .map((k) => letters[k])
      .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status])[0];

    return {
      displayCode: group.code,
      displayName: group.name,
      mappedLetters: group.mapped,
      primaryLetter: group.mapped[0],
      definition: `${group.definition} (Mapped from MEDDPICC: ${group.mapped.join(', ')})`,
      status: lowest.status,
      evidence: primary.evidence,
      evidenceSource: primary.evidenceSource,
      whatIsMissing: lowest.whatIsMissing,
      closingQuestion: lowest.closingQuestion,
      lastUpdatedBy: primary.lastUpdatedBy,
      lastUpdatedAt: primary.lastUpdatedAt,
    };
  });
}

export const STATUS_META: Record<
  QualificationStatus,
  {
    bg: string;
    text: string;
    border: string;
    dot: string;
    hex: string;
    short: string;
  }
> = {
  Unknown: {
    bg: 'bg-[#F3F4F6]',
    text: 'text-[#4B5563]',
    border: 'border-[#ECEEF4]',
    dot: 'bg-[#9CA3AF]',
    hex: '#9CA3AF',
    short: 'Unknown',
  },
  Hypothesis: {
    bg: 'bg-[#F3EFFE]',
    text: 'text-[#6D28D9]',
    border: 'border-[#DDD6FE]',
    dot: 'bg-[#8B5CF6]',
    hex: '#8B5CF6',
    short: 'Hypothesis',
  },
  'Buyer stated': {
    bg: 'bg-[#FEF5DF]',
    text: 'text-[#986108]',
    border: 'border-[#F9DF9E]',
    dot: 'bg-[#F59E0B]',
    hex: '#F59E0B',
    short: 'Buyer stated',
  },
  'Confirmed verbal': {
    bg: 'bg-[#E7F8EE]',
    text: 'text-[#12804A]',
    border: 'border-[#C8ECD8]',
    dot: 'bg-[#16A34A]',
    hex: '#16A34A',
    short: 'Confirmed verbal',
  },
  Confirmed: {
    bg: 'bg-[#E7F8EE]',
    text: 'text-[#12804A]',
    border: 'border-[#C8ECD8]',
    dot: 'bg-[#16A34A]',
    hex: '#16A34A',
    short: 'Confirmed',
  },
};

export const CLAIM_LABEL_STYLES = {
  Known: 'bg-[#E7F8EE] text-[#11623C] border-[#12804A]/28',
  Assumed: 'bg-[#F3EFFE] text-[#51228C] border-[#8B5CF6]/45',
  Hypothesis: 'bg-[#F3EFFE] text-[#51228C] border-[#8B5CF6]/38',
  Gap: 'bg-[#F3EFFE] text-[#6D28D9] border-[#8B5CF6]/42',
  Unknown: 'bg-[#F3EFFE] text-[#6B7280] border-[#ECEEF4]',
  'Seller says': 'bg-[#F8F9FC] text-[#141316] border-[#191626]/25',
} as const;

export function isApproachNowVerdict(verdict: string): boolean {
  return verdict.startsWith('Approach now') || verdict === 'Act now';
}
