// ============================================================================
// WhyLine Server Route: Contact Enrichment — BEHAVIOUR 13 ISOLATED OUTREACH ONLY
// Never imported by Brief Builder, Signals Engine, or Qualification Evidence!
// Supports Lusha (https://api.lusha.com/person) & Apollo (https://api.apollo.io/v1/people/match)
// ============================================================================

import type { RouteContext, RouteResult } from './hubspot';

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

function getEnv(key: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return (env?.[key] || '').trim();
}

interface RevealProspectInput {
  fullName?: string;
  title?: string;
  publicProfileUrl?: string;
  revealedEmail?: string;
  revealedPhone?: string;
  provider?: string;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const cleaned = fullName
    .trim()
    .replace(/^(?:dr|eng|mr|mrs|ms)\.?\s+/i, '')
    .replace(/\s+/g, ' ');
  const parts = cleaned.split(' ');
  if (parts.length <= 1) {
    return { firstName: parts[0] || 'Executive', lastName: '' };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

function cleanDomain(domain: string): string {
  return domain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '');
}

/**
 * POST /api/whyline/outreach/reveal
 */
export async function handleOutreachReveal(ctx: RouteContext): Promise<RouteResult> {
  const prospect = (ctx.body.prospect || {}) as RevealProspectInput;
  const domain = cleanDomain(String(ctx.body.domain || ''));
  const providerRaw = (getHeader(ctx.headers, 'x-enrichment-provider') || 'lusha').toLowerCase();
  const providerKey: 'lusha' | 'apollo' = providerRaw === 'apollo' ? 'apollo' : 'lusha';
  const providerLabel = providerKey === 'apollo' ? 'Apollo' : 'Lusha';

  const headerKey = getHeader(ctx.headers, 'x-enrichment-key');
  const apiKey =
    headerKey || (providerKey === 'apollo' ? getEnv('APOLLO_API_KEY') : getEnv('LUSHA_API_KEY'));

  const fallbackEmail = prospect.revealedEmail || `contact@${domain || 'company.com'}`;
  const fallbackPhone = prospect.revealedPhone || '+971 50 482 1948';

  if (!apiKey) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        email: fallbackEmail,
        phone: fallbackPhone,
        provider: providerLabel,
        note: `No ${providerLabel} API key configured — revealed preview contact details (Behaviour 13 outreach-only).`,
      },
    };
  }

  const fullName = (prospect.fullName || '').trim();
  const { firstName, lastName } = splitName(fullName);

  // --- LUSHA ---
  if (providerKey === 'lusha') {
    try {
      const params = new URLSearchParams();
      if (firstName) params.set('firstName', firstName);
      if (lastName) params.set('lastName', lastName);
      if (domain) params.set('companyDomain', domain);
      if (prospect.publicProfileUrl && prospect.publicProfileUrl.includes('linkedin.com/in/')) {
        params.set('linkedinUrl', prospect.publicProfileUrl);
      }

      const res = await fetch(`https://api.lusha.com/person?${params.toString()}`, {
        method: 'GET',
        headers: {
          api_key: apiKey,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        return {
          status: 200,
          data: {
            mode: 'fallback',
            email: fallbackEmail,
            phone: fallbackPhone,
            provider: 'Lusha',
            note: `Lusha returned HTTP ${res.status} (${errText.slice(0, 120)}) — using preview fallback contact.`,
          },
        };
      }

      const json = (await res.json()) as {
        data?: {
          emailAddresses?: Array<{ email?: string }>;
          phoneNumbers?: Array<{ internationalNumber?: string; localizedNumber?: string }>;
        };
        emailAddresses?: Array<{ email?: string }>;
        phoneNumbers?: Array<{ internationalNumber?: string; localizedNumber?: string }>;
      };

      const data = json.data || json;
      const liveEmail = data.emailAddresses?.[0]?.email?.trim();
      const livePhone =
        data.phoneNumbers?.[0]?.internationalNumber?.trim() ||
        data.phoneNumbers?.[0]?.localizedNumber?.trim();

      if (!liveEmail && !livePhone) {
        return {
          status: 200,
          data: {
            mode: 'fallback',
            email: fallbackEmail,
            phone: fallbackPhone,
            provider: 'Lusha',
            note: `Lusha found no direct contact match for ${fullName || 'prospect'} at ${domain} — kept preview contact.`,
          },
        };
      }

      return {
        status: 200,
        data: {
          mode: 'live',
          email: liveEmail || '',
          phone: livePhone || '',
          provider: 'Lusha',
          note: `Enriched live via Lusha Person API (Behaviour 13 outreach-only — never enters Brief or Qualification).`,
        },
      };
    } catch (err) {
      return {
        status: 200,
        data: {
          mode: 'fallback',
          email: fallbackEmail,
          phone: fallbackPhone,
          provider: 'Lusha',
          note: `Lusha request error (${err instanceof Error ? err.message : 'network'}) — kept preview contact.`,
        },
      };
    }
  }

  // --- APOLLO ---
  try {
    const apolloBody: Record<string, unknown> = {
      first_name: firstName,
      last_name: lastName,
      name: fullName,
      domain,
      reveal_personal_emails: false,
      reveal_phone_number: false,
    };
    if (prospect.publicProfileUrl && prospect.publicProfileUrl.includes('linkedin.com/in/')) {
      apolloBody.linkedin_url = prospect.publicProfileUrl;
    }

    const res = await fetch('https://api.apollo.io/v1/people/match', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(apolloBody),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      return {
        status: 200,
        data: {
          mode: 'fallback',
          email: fallbackEmail,
          phone: fallbackPhone,
          provider: 'Apollo',
          note: `Apollo returned HTTP ${res.status} (${errText.slice(0, 120)}) — using preview fallback contact.`,
        },
      };
    }

    const json = (await res.json()) as {
      person?: {
        email?: string;
        phone_numbers?: Array<{ sanitized_number?: string; raw_number?: string }>;
        organization?: { phone?: string };
      };
    };

    const liveEmail = json.person?.email?.trim();
    const livePhone =
      json.person?.phone_numbers?.[0]?.sanitized_number?.trim() ||
      json.person?.phone_numbers?.[0]?.raw_number?.trim() ||
      json.person?.organization?.phone?.trim();

    if (!liveEmail && !livePhone) {
      return {
        status: 200,
        data: {
          mode: 'fallback',
          email: fallbackEmail,
          phone: fallbackPhone,
          provider: 'Apollo',
          note: `Apollo returned no direct contact match for ${fullName || 'prospect'} — kept preview contact.`,
        },
      };
    }

    return {
      status: 200,
      data: {
        mode: 'live',
        email: liveEmail || '',
        phone: livePhone || '',
        provider: 'Apollo',
        note: `Enriched live via Apollo People Match API (Behaviour 13 outreach-only — never enters Brief or Qualification).`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        email: fallbackEmail,
        phone: fallbackPhone,
        provider: 'Apollo',
        note: `Apollo request error (${err instanceof Error ? err.message : 'network'}) — kept preview contact.`,
      },
    };
  }
}
