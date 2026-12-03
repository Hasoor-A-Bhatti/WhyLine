// ============================================================================
// WhyLine Frontend Client: Google Cloud Storage (GCS) Cloud Persistence
// Communicates with server-only `/api/whyline/workspace/*` and `/api/whyline/media/*`
// endpoints using per-user identity headers (`x-whyline-user-sub`, `x-whyline-user-email`).
// ============================================================================

import type {
  AccountRecord,
  CreditLedgerEntry,
  OutreachProspect,
  SellerProfile,
} from '../types/whyline';
import type { GoogleAuthUser } from './googleAuth';

export type CloudSyncState = 'idle' | 'loading' | 'saving' | 'synced' | 'offline';

export interface CloudWorkspaceSnapshot {
  profile: SellerProfile;
  accounts: AccountRecord[];
  outreachProspects: OutreachProspect[];
  creditLedger: CreditLedgerEntry[];
  replaceAccounts?: boolean;
}

export interface CloudWorkspaceLoadResponse {
  enabled: boolean;
  hasCloudData: boolean;
  offline?: boolean;
  profile?: Partial<SellerProfile> | null;
  accounts?: AccountRecord[];
  outreachProspects?: OutreachProspect[] | null;
  creditLedger?: CreditLedgerEntry[] | null;
  updatedAt?: string | null;
  error?: string;
}

export interface CloudWorkspaceSaveResponse {
  enabled: boolean;
  saved: boolean;
  offline?: boolean;
  savedAccountsCount?: number;
  updatedAt?: string;
  error?: string;
}

export interface CloudMediaUploadPayload {
  accountId: string;
  kind: 'audio' | 'photo' | 'document';
  base64Data: string;
  mimeType: string;
  fileName?: string;
}

export interface CloudMediaUploadResponse {
  enabled: boolean;
  uploaded: boolean;
  offline?: boolean;
  objectPath?: string;
  bucket?: string;
  mimeType?: string;
  sizeBytes?: number;
  uploadedAt?: string;
  error?: string;
}

export interface CloudMediaDownloadResponse {
  ok: boolean;
  enabled?: boolean;
  offline?: boolean;
  base64Data?: string;
  mimeType?: string;
  error?: string;
}

function buildUserHeaders(user: GoogleAuthUser): Record<string, string> {
  const userSub = (user.sub || user.email || '').trim();
  const userEmail = (user.email || '').trim();
  return {
    'Content-Type': 'application/json',
    'x-whyline-user-sub': userSub,
    'x-whyline-user-email': userEmail,
  };
}

/**
 * Loads the signed-in user's isolated core workspace (profile + accounts) and
 * Behaviour 13 isolated outreach state from Google Cloud Storage.
 */
export async function loadWorkspaceFromCloud(
  user: GoogleAuthUser
): Promise<CloudWorkspaceLoadResponse> {
  try {
    const res = await fetch('/api/whyline/workspace/load', {
      method: 'POST',
      headers: buildUserHeaders(user),
      body: JSON.stringify({ userId: user.sub || user.email }),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<CloudWorkspaceLoadResponse>;

    if (!res.ok) {
      return {
        enabled: Boolean(data.enabled),
        hasCloudData: false,
        offline: res.status >= 500 || res.status === 404,
        error: data.error || `Cloud load returned HTTP ${res.status}`,
      };
    }

    return {
      enabled: Boolean(data.enabled),
      hasCloudData: Boolean(data.hasCloudData),
      profile: data.profile ?? null,
      accounts: Array.isArray(data.accounts) ? data.accounts : [],
      outreachProspects: Array.isArray(data.outreachProspects) ? data.outreachProspects : null,
      creditLedger: Array.isArray(data.creditLedger) ? data.creditLedger : null,
      updatedAt: data.updatedAt ?? null,
    };
  } catch (err) {
    return {
      enabled: false,
      hasCloudData: false,
      offline: true,
      error: err instanceof Error ? err.message : 'Unable to reach cloud workspace API.',
    };
  }
}

/**
 * Saves the signed-in user's workspace snapshot (profile, accounts, and isolated
 * Behaviour 13 outreach state) to Google Cloud Storage.
 */
export async function saveWorkspaceToCloud(
  user: GoogleAuthUser,
  snapshot: CloudWorkspaceSnapshot
): Promise<CloudWorkspaceSaveResponse> {
  try {
    const res = await fetch('/api/whyline/workspace/save', {
      method: 'POST',
      headers: buildUserHeaders(user),
      body: JSON.stringify({
        profile: snapshot.profile,
        accounts: snapshot.accounts,
        outreachProspects: snapshot.outreachProspects,
        creditLedger: snapshot.creditLedger,
        replaceAccounts: snapshot.replaceAccounts ?? true,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<CloudWorkspaceSaveResponse>;

    if (!res.ok) {
      return {
        enabled: Boolean(data.enabled),
        saved: false,
        offline: res.status >= 500 || res.status === 404,
        error: data.error || `Cloud save returned HTTP ${res.status}`,
      };
    }

    return {
      enabled: Boolean(data.enabled),
      saved: Boolean(data.saved),
      savedAccountsCount: typeof data.savedAccountsCount === 'number' ? data.savedAccountsCount : 0,
      updatedAt: data.updatedAt,
    };
  } catch (err) {
    return {
      enabled: false,
      saved: false,
      offline: true,
      error: err instanceof Error ? err.message : 'Unable to reach cloud workspace API.',
    };
  }
}

/**
 * Archives a binary meeting voice recording, handwritten notes photo, or document
 * into the user's isolated GCS `media/{userKey}/{accountId}/...` prefix.
 */
export async function uploadMediaToCloud(
  user: GoogleAuthUser,
  payload: CloudMediaUploadPayload
): Promise<CloudMediaUploadResponse> {
  try {
    const res = await fetch('/api/whyline/media/upload', {
      method: 'POST',
      headers: buildUserHeaders(user),
      body: JSON.stringify(payload),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<CloudMediaUploadResponse>;

    if (!res.ok) {
      return {
        enabled: Boolean(data.enabled),
        uploaded: false,
        offline: res.status >= 500 || res.status === 404,
        error: data.error || `Cloud media upload returned HTTP ${res.status}`,
      };
    }

    return {
      enabled: Boolean(data.enabled),
      uploaded: Boolean(data.uploaded),
      objectPath: data.objectPath,
      bucket: data.bucket,
      mimeType: data.mimeType,
      sizeBytes: data.sizeBytes,
      uploadedAt: data.uploadedAt,
    };
  } catch (err) {
    return {
      enabled: false,
      uploaded: false,
      offline: true,
      error: err instanceof Error ? err.message : 'Unable to reach cloud media upload API.',
    };
  }
}

/**
 * Downloads a previously archived binary media object from the signed-in user's
 * isolated GCS namespace (`media/{userKey}/...`).
 */
export async function downloadMediaFromCloud(
  user: GoogleAuthUser,
  objectPath: string
): Promise<CloudMediaDownloadResponse> {
  try {
    const res = await fetch('/api/whyline/media/download', {
      method: 'POST',
      headers: buildUserHeaders(user),
      body: JSON.stringify({ objectPath }),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<CloudMediaDownloadResponse>;

    if (!res.ok) {
      return {
        ok: false,
        enabled: data.enabled,
        offline: res.status >= 500 || res.status === 404,
        error: data.error || `Cloud media download returned HTTP ${res.status}`,
      };
    }

    return {
      ok: Boolean(data.ok),
      enabled: data.enabled,
      base64Data: data.base64Data,
      mimeType: data.mimeType,
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      offline: true,
      error: err instanceof Error ? err.message : 'Unable to reach cloud media download API.',
    };
  }
}
