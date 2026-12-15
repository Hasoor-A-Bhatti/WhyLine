// ============================================================================
// WhyLine Signal Catalogue (38 Types across 7 Groups)
// Source: Prototype v1.3.0 / Build Pack 02 (approved signal taxonomy)
// ============================================================================

export type SignalGroupId = 'people' | 'money' | 'strategy' | 'tenders' | 'rules' | 'tech' | 'seller';

export type GroupWeightMode = 'more' | 'normal' | 'less' | 'off';

export interface SignalCatalogueItem {
  id: string;
  group: SignalGroupId;
  short: string;
  name: string;
  weight: number;
  release: 'V1' | 'V2' | 'Later';
  doNotMentionDefault?: boolean;
}

export const SIGNAL_GROUPS: Record<
  SignalGroupId,
  { name: string; short: string; chipClass: string; dotClass: string }
> = {
  people: {
    name: 'People moves',
    short: 'People',
    chipClass: 'bg-[#F8F9FC] text-[#141316] border-[#191626]/22',
    dotClass: 'bg-[#191626]',
  },
  money: {
    name: 'Money & results',
    short: 'Money',
    chipClass: 'bg-[#F3EFFE] text-[#51228C] border-[#8B5CF6]/45',
    dotClass: 'bg-[#8B5CF6]',
  },
  strategy: {
    name: 'Strategy & change',
    short: 'Strategy',
    chipClass: 'bg-[#E7F8EE] text-[#11623C] border-[#12804A]/28',
    dotClass: 'bg-[#12804A]',
  },
  tenders: {
    name: 'Tenders & buying',
    short: 'Tenders',
    chipClass: 'bg-[#F3EFFE] text-[#4A4640] border-[#ECEEF4]',
    dotClass: 'bg-[#6B7280]',
  },
  rules: {
    name: 'Rules & deadlines',
    short: 'Rules',
    chipClass: 'bg-[#F3EFFE] text-[#51228C] border-[#8B5CF6]/38',
    dotClass: 'bg-[#6D28D9]',
  },
  tech: {
    name: 'Tech, partners & hiring',
    short: 'Tech',
    chipClass: 'bg-[#edf5f1] text-[#12804A] border-[#12804A]/22',
    dotClass: 'bg-[#1C694D]',
  },
  seller: {
    name: 'Your own signals',
    short: 'Seller says',
    chipClass: 'bg-[#F3EFFE] text-[#141316] border-[#8B5CF6]/38',
    dotClass: 'bg-[#191626]',
  },
};

export const SIGNAL_CATALOGUE: SignalCatalogueItem[] = [
  // People moves
  { id: 'P1', group: 'people', short: 'New buying executive', name: 'New executive in a buying role (CEO, CIO, CFO, CISO, COO)', weight: 40, release: 'V1' },
  { id: 'P2', group: 'people', short: 'Board change', name: 'Board or chairman change', weight: 25, release: 'V1' },
  { id: 'P3', group: 'people', short: 'Senior hire', name: 'Senior role in the buying function being hired', weight: 30, release: 'V1' },
  { id: 'P4', group: 'people', short: 'Executive departure', name: 'Executive departure in the buying function', weight: 25, release: 'V1' },
  { id: 'P5', group: 'people', short: 'Past champion moved in', name: 'Past champion moved into the account', weight: 40, release: 'V2' },
  { id: 'P6', group: 'people', short: 'Contact promoted', name: 'Known contact promoted into a buying role', weight: 30, release: 'V2' },
  // Money & results
  { id: 'M1', group: 'money', short: 'Results priority', name: 'Results or annual report with stated priority tied to your category', weight: 30, release: 'V1' },
  { id: 'M2', group: 'money', short: 'Funding / Sukuk / IPO', name: 'Funding round, bond, sukuk or IPO', weight: 25, release: 'V1' },
  { id: 'M3', group: 'money', short: 'Cost programme', name: 'Cost-cutting or restructuring programme', weight: 30, release: 'V1', doNotMentionDefault: true },
  { id: 'M4', group: 'money', short: 'Budget names area', name: 'Government budget or capital plan naming their area', weight: 25, release: 'V2' },
  { id: 'M5', group: 'money', short: 'Earnings call priority', name: 'Earnings call priority', weight: 30, release: 'V2' },
  // Strategy & change
  { id: 'S1', group: 'strategy', short: 'Strategy programme', name: 'Strategy or transformation programme tied to your category', weight: 30, release: 'V1' },
  { id: 'S2', group: 'strategy', short: 'Vision target', name: 'National vision programme tie-in (e.g. Vision 2030 / UAE Centennial)', weight: 30, release: 'V1' },
  { id: 'S3', group: 'strategy', short: 'M&A', name: 'Merger or acquisition', weight: 25, release: 'V1' },
  { id: 'S4', group: 'strategy', short: 'Expansion', name: 'Expansion: new country, site, or entity', weight: 25, release: 'V1' },
  { id: 'S5', group: 'strategy', short: 'Launch', name: 'Product or service launch', weight: 20, release: 'V1' },
  { id: 'S6', group: 'strategy', short: 'Spin-off', name: 'Privatisation or spin-off', weight: 25, release: 'V2' },
  // Tenders & buying
  { id: 'T1', group: 'tenders', short: 'Tender issued', name: 'Tender issued in your category', weight: 40, release: 'V1' },
  { id: 'T2', group: 'tenders', short: 'Tender awarded', name: 'Tender awarded in your category (rival or partner)', weight: 30, release: 'V1' },
  { id: 'T3', group: 'tenders', short: 'RFI / Vendor call', name: 'Request for information or vendor registration call', weight: 35, release: 'V2' },
  { id: 'T4', group: 'tenders', short: 'Renewal window', name: 'Known contract within 12 months of renewal', weight: 30, release: 'V2' },
  // Rules & deadlines
  { id: 'R1', group: 'rules', short: 'New rule deadline', name: 'New regulation with a deadline hitting your category', weight: 35, release: 'V1' },
  { id: 'R2', group: 'rules', short: 'Fine / enforcement', name: 'Fine, enforcement action, or public audit finding', weight: 35, release: 'V1', doNotMentionDefault: true },
  { id: 'R3', group: 'rules', short: 'Residency / ICV rule', name: 'Local-content, in-country value, or data-residency rule', weight: 35, release: 'V1' },
  { id: 'R4', group: 'rules', short: 'New licence', name: 'New licence or regulated status', weight: 20, release: 'V2' },
  // Tech, partners & hiring
  { id: 'X1', group: 'tech', short: 'Tech adopted', name: 'Technology adopted (customer announcement or vendor case)', weight: 20, release: 'V1' },
  { id: 'X2', group: 'tech', short: 'Partnership', name: 'Partnership in your space', weight: 15, release: 'V1' },
  { id: 'X3', group: 'tech', short: 'Hiring surge', name: 'Hiring surge in buying function over 90 days', weight: 20, release: 'V1' },
  { id: 'X4', group: 'tech', short: 'Tech in job posts', name: 'Technology clues in job postings', weight: 15, release: 'V2' },
  { id: 'X5', group: 'tech', short: 'Incident / outage', name: 'Security incident or outage reported publicly', weight: 35, release: 'V2', doNotMentionDefault: true },
  { id: 'X6', group: 'tech', short: 'Peer move', name: 'Named direct rival acts', weight: 15, release: 'V2' },
  // Seller's own signals
  { id: 'O1', group: 'seller', short: 'Seller says', name: 'Typed or spoken field note — always labelled Seller says', weight: 15, release: 'V1' },
  { id: 'O2', group: 'seller', short: 'Warm contact', name: 'Warm contact (scored in Relationship)', weight: 0, release: 'V1' },
  { id: 'O3', group: 'seller', short: 'Past lost deal', name: 'Past lost deal plus newer signal', weight: 20, release: 'V2' },
  { id: 'O4', group: 'seller', short: 'Sister company win', name: 'Sister company in same group is a customer', weight: 25, release: 'V2' },
  { id: 'O5', group: 'seller', short: 'Executive speaking', name: 'Executive speaking at conference / interview', weight: 15, release: 'V2' },
  { id: 'O6', group: 'seller', short: 'Custom signal', name: 'Custom question run across accounts', weight: 20, release: 'V2' },
  { id: 'O7', group: 'seller', short: 'Website visits', name: 'Website visits (opt-in, sensitive — do not raise directly)', weight: 20, release: 'Later', doNotMentionDefault: true },
];

export function getCatalogueItem(id?: string): SignalCatalogueItem | undefined {
  if (!id) return undefined;
  return SIGNAL_CATALOGUE.find((c) => c.id === id);
}
