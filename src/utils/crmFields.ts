import { CrmWriteBackField, MeddpiccLetter, QualificationLetterItem, WriteBackRuleKey } from '../types/whyline';

const CRM_FIELD_TEMPLATES: Record<
  WriteBackRuleKey,
  {
    stage: 1 | 2;
    hubspotProperty: string;
    label: string;
    ownerType: 'WhyLine-owned' | 'Activity Note';
  }
> = {
  brief_summary: {
    stage: 1,
    hubspotProperty: 'whyline_brief_summary',
    label: 'WhyLine Brief Summary (v12)',
    ownerType: 'WhyLine-owned',
  },
  stage1_rep_says: {
    stage: 1,
    hubspotProperty: 'whyline_last_debrief',
    label: 'Stage 1: Rep Says (Debrief Activity)',
    ownerType: 'Activity Note',
  },
  stage2_buyer_confirmed: {
    stage: 2,
    hubspotProperty: 'whyline_buyer_confirmed_recap',
    label: 'Stage 2: Buyer Confirmed Priorities',
    ownerType: 'WhyLine-owned',
  },
  qualification_letters: {
    stage: 2,
    hubspotProperty: 'whyline_qualification_letters',
    label: 'Stage 2: Qualification Letters (MEDDPICC)',
    ownerType: 'WhyLine-owned',
  },
  next_steps_activity: {
    stage: 2,
    hubspotProperty: 'whyline_confirmed_next_steps',
    label: 'Stage 2: Confirmed Next Steps Activity',
    ownerType: 'Activity Note',
  },
};

/**
 * Upserts a WhyLine-owned CRM write-back field and marks it Pending so the seller
 * can review/approve it in Stage 4 (Update CRM) — works on all accounts even if
 * crmFields started empty.
 */
export function upsertCrmField(
  fields: CrmWriteBackField[],
  accountId: string,
  ruleKey: WriteBackRuleKey,
  value: string
): CrmWriteBackField[] {
  const cleanValue = value.trim();
  if (!cleanValue) return fields;

  const exists = fields.some((f) => f.ruleKey === ruleKey);
  if (exists) {
    return fields.map((f) =>
      f.ruleKey === ruleKey
        ? { ...f, value: cleanValue, status: 'Pending', syncedAt: undefined }
        : f
    );
  }

  const tpl = CRM_FIELD_TEMPLATES[ruleKey];
  return [
    ...fields,
    {
      id: `${accountId}-crm-${ruleKey}`,
      stage: tpl.stage,
      hubspotProperty: tpl.hubspotProperty,
      label: tpl.label,
      value: cleanValue,
      ownerType: tpl.ownerType,
      ruleKey,
      status: 'Pending',
    },
  ];
}

export function formatQualificationStrip(
  letters: Record<MeddpiccLetter, QualificationLetterItem>
): string {
  const order: MeddpiccLetter[] = ['M', 'E', 'D1', 'D2', 'P', 'I', 'C1', 'C2'];
  return order.map((k) => `${k}:${letters[k].status}`).join(' | ');
}
