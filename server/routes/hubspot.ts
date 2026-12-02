// ============================================================================
// WhyLine Server Route: HubSpot CRM REST API v3 Connector
// Behaviour 10 Enforced:
//   - Auto-creates and writes ONLY `whyline_*` custom properties on Companies/Deals
//   - NEVER overwrites team-owned HubSpot fields
//   - Creates Engagement Notes for `Activity Note` items
// ============================================================================

export interface RouteContext {
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
}

export interface RouteResult {
  status: number;
  data: unknown;
}

const HUBSPOT_BASE = 'https://api.hubapi.com';

const WHYLINE_PROPERTY_DEFS: Record<string, { label: string; description: string }> = {
  whyline_brief_summary: {
    label: 'WhyLine Brief Summary',
    description: 'Pre-call Brief v12 executive summary (WhyLine-owned).',
  },
  whyline_last_debrief: {
    label: 'WhyLine Last Debrief',
    description: 'Stage 1 post-meeting rep debrief summary (WhyLine-owned).',
  },
  whyline_buyer_confirmed_recap: {
    label: 'WhyLine Buyer Confirmed Recap',
    description: 'Stage 2 buyer-confirmed priorities from bilingual recap reply (WhyLine-owned).',
  },
  whyline_qualification_letters: {
    label: 'WhyLine Qualification Letters',
    description: 'MEDDPICC/framework qualification evidence snapshot (WhyLine-owned).',
  },
  whyline_confirmed_next_steps: {
    label: 'WhyLine Confirmed Next Steps',
    description: 'Buyer-confirmed next steps and commitments (WhyLine-owned).',
  },
};

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

function resolveHubspotToken(headers: Record<string, string | string[] | undefined>): string {
  const fromHeader = getHeader(headers, 'x-hubspot-token');
  if (fromHeader) return fromHeader;
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return (env?.HUBSPOT_ACCESS_TOKEN || '').trim();
}

function inferRegion(country?: string, city?: string): string {
  const combined = `${country || ''} ${city || ''}`.toLowerCase();
  if (combined.includes('saudi') || combined.includes('riyadh') || combined.includes('jeddah') || combined.includes('ksa')) {
    return 'KSA';
  }
  if (combined.includes('qatar') || combined.includes('doha')) {
    return 'Qatar';
  }
  if (combined.includes('kuwait')) return 'Kuwait';
  if (combined.includes('bahrain') || combined.includes('manama')) return 'Bahrain';
  if (combined.includes('oman') || combined.includes('muscat')) return 'Oman';
  if (combined.includes('egypt') || combined.includes('cairo')) return 'Egypt';
  if (
    combined.includes('emirates') ||
    combined.includes('uae') ||
    combined.includes('dubai') ||
    combined.includes('abu dhabi')
  ) {
    return 'UAE';
  }
  return country ? country : 'UAE / GCC';
}

async function hsFetch(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string> | undefined) || {}),
  };
  return fetch(`${HUBSPOT_BASE}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(15000),
  });
}

async function ensureWhylineProperties(
  token: string,
  objectType: 'companies' | 'deals',
  propertyNames: string[]
): Promise<{ ensured: string[]; warnings: string[] }> {
  const groupName = objectType === 'companies' ? 'companyinformation' : 'dealinformation';
  const ensured: string[] = [];
  const warnings: string[] = [];

  for (const name of propertyNames) {
    if (!name.startsWith('whyline_')) continue;
    const meta = WHYLINE_PROPERTY_DEFS[name] || {
      label: name
        .replace(/^whyline_/, 'WhyLine ')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase()),
      description: 'Managed exclusively by WhyLine (Behaviour 10).',
    };

    try {
      const res = await hsFetch(token, `/crm/v3/properties/${objectType}`, {
        method: 'POST',
        body: JSON.stringify({
          name,
          label: meta.label,
          description: meta.description,
          groupName,
          type: 'string',
          fieldType: 'textarea',
        }),
      });

      if (res.ok || res.status === 409) {
        ensured.push(name);
      } else {
        const text = await res.text().catch(() => res.statusText);
        // HubSpot sometimes returns 400 with PROPERTY_ALREADY_EXISTS
        if (text.toLowerCase().includes('already exists') || text.includes('PROPERTY_ALREADY_EXISTS')) {
          ensured.push(name);
        } else {
          warnings.push(`Could not ensure ${objectType}.${name} (HTTP ${res.status})`);
        }
      }
    } catch (err) {
      warnings.push(`Property check failed for ${objectType}.${name}: ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  return { ensured, warnings };
}

/**
 * POST /api/whyline/hubspot/test
 */
export async function handleHubspotTest(ctx: RouteContext): Promise<RouteResult> {
  const token = resolveHubspotToken(ctx.headers);
  if (!token) {
    return {
      status: 200,
      data: {
        ok: false,
        msg: 'No HubSpot Private App token provided. Paste your token (Free Developer Portal works) and try again.',
      },
    };
  }

  try {
    const res = await hsFetch(token, '/crm/v3/objects/companies?limit=1&properties=name');
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      return {
        status: 200,
        data: {
          ok: false,
          msg: `HubSpot rejected token (HTTP ${res.status}): ${errText.slice(0, 180)}`,
        },
      };
    }

    const payload = (await res.json()) as { results?: Array<{ id: string; properties?: { name?: string } }> };
    let portalSuffix = '';
    try {
      const infoRes = await hsFetch(token, '/account-info/v3/details');
      if (infoRes.ok) {
        const info = (await infoRes.json()) as { portalId?: number; uiDomain?: string };
        if (info.portalId) {
          portalSuffix = ` (Portal #${info.portalId})`;
        }
      }
    } catch {
      // account-info scope is optional
    }

    const sampleName = payload.results?.[0]?.properties?.name;
    return {
      status: 200,
      data: {
        ok: true,
        msg: `Connected to HubSpot CRM${portalSuffix}${sampleName ? ` · Verified access (e.g., "${sampleName}")` : ' · Companies API reachable'}.`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        ok: false,
        msg: `Network error reaching HubSpot: ${err instanceof Error ? err.message : 'Unknown error'}`,
      },
    };
  }
}

/**
 * POST /api/whyline/hubspot/companies
 */
export async function handleHubspotCompanies(ctx: RouteContext): Promise<RouteResult> {
  const token = resolveHubspotToken(ctx.headers);
  if (!token) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        companies: [],
        note: 'No HubSpot Private App token configured. Add your token in Connections to load real HubSpot companies.',
      },
    };
  }

  try {
    const res = await hsFetch(
      token,
      '/crm/v3/objects/companies?limit=25&properties=name,domain,industry,city,country'
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      return {
        status: 200,
        data: {
          mode: 'fallback',
          companies: [],
          note: `HubSpot Companies API returned HTTP ${res.status}: ${errText.slice(0, 180)}`,
        },
      };
    }

    const json = (await res.json()) as {
      results?: Array<{
        id: string;
        properties?: {
          name?: string;
          domain?: string;
          industry?: string;
          city?: string;
          country?: string;
        };
      }>;
    };

    const companies = (json.results || []).map((c) => {
      const p = c.properties || {};
      return {
        hubspotCompanyId: String(c.id),
        name: (p.name || '').trim() || `HubSpot Company #${c.id}`,
        domain: (p.domain || '').trim(),
        industry: (p.industry || '').trim() || 'Enterprise',
        city: (p.city || '').trim() || 'Dubai',
        region: inferRegion(p.country, p.city),
      };
    });

    return {
      status: 200,
      data: {
        mode: 'live',
        companies,
        note: `Loaded ${companies.length} live compan${companies.length === 1 ? 'y' : 'ies'} from HubSpot CRM.`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        companies: [],
        note: `Could not reach HubSpot API: ${err instanceof Error ? err.message : 'Unknown error'}`,
      },
    };
  }
}

interface SyncFieldInput {
  hubspotProperty: string;
  value: string;
  ownerType: 'WhyLine-owned' | 'Activity Note';
}

/**
 * POST /api/whyline/hubspot/sync
 * Strictly writes ONLY `whyline_*` custom properties + Engagement Notes (Behaviour 10).
 */
export async function handleHubspotSync(ctx: RouteContext): Promise<RouteResult> {
  const syncedAt = new Date().toISOString();
  const token = resolveHubspotToken(ctx.headers);
  const hubspotCompanyId = String(ctx.body.hubspotCompanyId || '').trim();
  const hubspotDealId = ctx.body.hubspotDealId ? String(ctx.body.hubspotDealId).trim() : null;
  const fields = Array.isArray(ctx.body.fields) ? (ctx.body.fields as SyncFieldInput[]) : [];

  if (!token) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        syncedAt,
        note: 'No HubSpot Private App token configured — approved locally in preview mode. Add a HubSpot token in Connections for live CRM write-back.',
      },
    };
  }

  if (!hubspotCompanyId) {
    return {
      status: 400,
      data: {
        mode: 'fallback',
        syncedAt,
        note: 'Missing hubspotCompanyId in sync request.',
      },
    };
  }

  // Behaviour 10 firewall: filter properties to strictly whyline_* only
  const propertyUpdates: Record<string, string> = {};
  const activityNotes: SyncFieldInput[] = [];
  const skippedNonWhyline: string[] = [];

  for (const field of fields) {
    if (!field || !field.hubspotProperty) continue;
    if (field.ownerType === 'Activity Note') {
      activityNotes.push(field);
    } else if (field.hubspotProperty.startsWith('whyline_')) {
      propertyUpdates[field.hubspotProperty] = String(field.value ?? '');
    } else {
      skippedNonWhyline.push(field.hubspotProperty);
    }
  }

  const allWhylinePropsToEnsure = Array.from(
    new Set([...Object.keys(WHYLINE_PROPERTY_DEFS), ...Object.keys(propertyUpdates)])
  );

  // 1. Ensure all standard WhyLine custom properties exist on Companies
  const propCheck = await ensureWhylineProperties(token, 'companies', allWhylinePropsToEnsure);

  // Check if companyId looks like a real numeric HubSpot object ID
  const isNumericCompanyId = /^\d+$/.test(hubspotCompanyId);
  const isNumericDealId = Boolean(hubspotDealId && /^\d+$/.test(hubspotDealId));

  if (!isNumericCompanyId) {
    if (propCheck.ensured.length === 0 && propCheck.warnings.length > 0) {
      return {
        status: 200,
        data: {
          mode: 'fallback',
          syncedAt,
          note: `HubSpot authorization/schema check failed (${propCheck.warnings[0]}). Verify your Private App token and required scopes in Connections.`,
        },
      };
    }
    return {
      status: 200,
      data: {
        mode: 'fallback',
        syncedAt,
        note: `HubSpot token verified and ${propCheck.ensured.length} whyline_* properties ensured, but "${hubspotCompanyId}" is a demo ID. Import a real company from HubSpot to write live CRM records.`,
      },
    };
  }

  const actionsDone: string[] = [];
  const errors: string[] = [];

  // 2. PATCH Company with ONLY whyline_* properties
  if (Object.keys(propertyUpdates).length > 0) {
    try {
      const patchRes = await hsFetch(token, `/crm/v3/objects/companies/${encodeURIComponent(hubspotCompanyId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ properties: propertyUpdates }),
      });

      if (patchRes.ok) {
        actionsDone.push(
          `Patched ${Object.keys(propertyUpdates).length} whyline_* propert${
            Object.keys(propertyUpdates).length === 1 ? 'y' : 'ies'
          } on Company #${hubspotCompanyId}`
        );
      } else {
        const errText = await patchRes.text().catch(() => patchRes.statusText);
        errors.push(`Company PATCH failed (HTTP ${patchRes.status}): ${errText.slice(0, 140)}`);
      }
    } catch (err) {
      errors.push(`Company PATCH network error: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  }

  // 3. Optional PATCH Deal if real numeric hubspotDealId is attached
  if (isNumericDealId && hubspotDealId && Object.keys(propertyUpdates).length > 0) {
    await ensureWhylineProperties(token, 'deals', Object.keys(propertyUpdates));
    try {
      const dealRes = await hsFetch(token, `/crm/v3/objects/deals/${encodeURIComponent(hubspotDealId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ properties: propertyUpdates }),
      });
      if (dealRes.ok) {
        actionsDone.push(`Patched Deal #${hubspotDealId}`);
      } else {
        const errText = await dealRes.text().catch(() => dealRes.statusText);
        errors.push(`Deal PATCH failed (HTTP ${dealRes.status}): ${errText.slice(0, 120)}`);
      }
    } catch (err) {
      errors.push(`Deal PATCH error: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  }

  // 4. Create Engagement Notes for Activity Note items
  for (const noteItem of activityNotes) {
    const associations: Array<{
      to: { id: string };
      types: Array<{ associationCategory: string; associationTypeId: number }>;
    }> = [
      {
        to: { id: hubspotCompanyId },
        types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 190 }],
      },
    ];
    if (isNumericDealId && hubspotDealId) {
      associations.push({
        to: { id: hubspotDealId },
        types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 214 }],
      });
    }

    const noteBody = `[WhyLine · ${noteItem.hubspotProperty}]\n${noteItem.value}`;
    try {
      const noteRes = await hsFetch(token, '/crm/v3/objects/notes', {
        method: 'POST',
        body: JSON.stringify({
          properties: {
            hs_timestamp: syncedAt,
            hs_note_body: noteBody,
          },
          associations,
        }),
      });

      if (noteRes.ok) {
        actionsDone.push(`Logged Activity Note (${noteItem.hubspotProperty})`);
      } else {
        const errText = await noteRes.text().catch(() => noteRes.statusText);
        errors.push(`Note creation failed (HTTP ${noteRes.status}): ${errText.slice(0, 120)}`);
      }
    } catch (err) {
      errors.push(`Note creation error: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  }

  const allFailed = actionsDone.length === 0 && errors.length > 0;
  const noteParts = [
    ...actionsDone,
    ...(skippedNonWhyline.length > 0
      ? [`Blocked non-whyline fields per Behaviour 10: ${skippedNonWhyline.join(', ')}`]
      : []),
    ...(errors.length > 0 ? [`Issues: ${errors.join('; ')}`] : []),
    ...(propCheck.warnings.length > 0 && actionsDone.length === 0 ? [propCheck.warnings[0]] : []),
  ];

  return {
    status: 200,
    data: {
      mode: allFailed ? 'fallback' : 'live',
      syncedAt,
      note:
        noteParts.length > 0
          ? `${noteParts.join(' · ')}.`
          : 'Synced cleanly to HubSpot CRM (whyline_* fields only).',
    },
  };
}
