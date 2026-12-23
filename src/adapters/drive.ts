import { PlainError } from '../domain/plainError';

/** Google sign-in for Drive (drive.file scope). Reading and writing lives in driveOpTransport.ts. */
export interface DriveSyncSettings {
  googleClientId?: string;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GisWindow {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          callback: (resp: GisTokenResponse) => void;
          error_callback?: (err: { type?: string; message?: string }) => void;
        }) => GisTokenClient;
      };
    };
  };
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const NOT_FINISHED = 'Google sign-in was not finished. Nothing has changed. Try again when you are ready.';
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

let gisLoadPromise: Promise<void> | null = null;

/** Loads Google's sign-in script ahead of a click, so the popup opens within that click. */
export function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Drive sign-in requires a browser window.'));
  }
  const win = window as unknown as GisWindow;
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`,
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisLoadPromise = null;
          reject(new Error('Could not load Google Identity Services script.'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Could not load Google Identity Services script. Check your network.'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export class DriveSignedOutError extends Error {
  constructor() {
    super('Sign in to Google Drive to sync');
  }
}

export function isDriveAuthError(err: unknown): boolean {
  if (err instanceof DriveSignedOutError) return true;
  if (err && typeof err === 'object' && (err as { code?: unknown }).code === 'SIGN_IN_NEEDED') return true;
  const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : '';
  return (
    msg.includes('Sign in to Google Drive to sync') ||
    msg.includes('SIGN_IN_NEEDED') ||
    /\(401\)/.test(msg)
  );
}

/** Where Drive tokens come from: a popup in browsers, Play services in the Android app. */
export interface DriveSignIn {
  readonly signedIn: boolean;
  readonly getToken: () => string | Promise<string>;
  /** May show Google's prompt, so call it from a tap. */
  connect(clientId: string): Promise<void>;
  /** Picks up an earlier sign-in with no prompt; false if Google needs asking again. */
  resume(): Promise<boolean>;
  /** Drive answered 401 for the current token. */
  rejectToken(): Promise<void>;
}

const SESSION_TOKEN_KEY = 'cs-drive-web-token';

interface StoredSessionToken {
  token: string;
  expiresAt: number;
}

function defaultSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Holds the access token in sessionStorage so normal page reloads keep Drive sync alive; Google's web tokens last about an hour. */
export class GoogleDriveSignIn implements DriveSignIn {
  private token: string | null = null;
  private expiresAt = 0;

  constructor(private readonly storage: Storage | null = defaultSessionStorage()) {
    this.hydrateFromStorage();
  }

  private isFresh(expiresAt: number): boolean {
    return Date.now() < expiresAt - 10_000;
  }

  private hydrateFromStorage(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(SESSION_TOKEN_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<StoredSessionToken>;
      if (typeof parsed.token === 'string' && parsed.token && typeof parsed.expiresAt === 'number' && this.isFresh(parsed.expiresAt)) {
        this.token = parsed.token;
        this.expiresAt = parsed.expiresAt;
      } else {
        this.storage.removeItem(SESSION_TOKEN_KEY);
      }
    } catch {
      // Ignore corrupt or blocked sessionStorage.
    }
  }

  private persistToStorage(token: string, expiresAt: number): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(SESSION_TOKEN_KEY, JSON.stringify({ token, expiresAt }));
    } catch {
      // Ignore quota or privacy-mode storage errors.
    }
  }

  private clearStorage(): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(SESSION_TOKEN_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  get signedIn(): boolean {
    if (this.token === null) this.hydrateFromStorage();
    return this.token !== null && this.isFresh(this.expiresAt);
  }

  readonly getToken = (): string => {
    if (!this.signedIn || !this.token) throw new DriveSignedOutError();
    return this.token;
  };

  /** Must run from a click: Google opens a popup. */
  async connect(clientId: string): Promise<void> {
    const id = clientId.trim();
    if (!id) throw new PlainError('Add your Google client ID in Settings, under Advanced, then sign in again.');
    if (typeof window === 'undefined') throw new Error('Google sign-in requires a browser window.');
    await loadGisScript();
    const oauth2 = (window as unknown as GisWindow).google?.accounts?.oauth2;
    if (!oauth2?.initTokenClient) throw new PlainError('Google sign-in did not open. Nothing has changed. Try again in a minute.');
    const resp = await new Promise<GisTokenResponse>((resolve, reject) => {
      oauth2
        .initTokenClient({
          client_id: id,
          scope: DRIVE_FILE_SCOPE,
          callback: (r) =>
            r.error || !r.access_token
              ? reject(new PlainError(NOT_FINISHED))
              : resolve(r),
          error_callback: (err) => reject(new PlainError(err.type === 'popup_failed_to_open' ? 'Your browser blocked the Google window. Allow pop-ups for this page, then try again.' : NOT_FINISHED)),
        })
        .requestAccessToken({ prompt: '' });
    });
    this.token = resp.access_token ?? null;
    this.expiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
    if (this.token) this.persistToStorage(this.token, this.expiresAt);
  }

  /** Restores an unexpired token from this tab's sessionStorage; otherwise false so the UI prompts on next click. */
  async resume(): Promise<boolean> {
    if (this.token === null) this.hydrateFromStorage();
    return this.signedIn;
  }

  async rejectToken(): Promise<void> {
    this.token = null;
    this.expiresAt = 0;
    this.clearStorage();
  }
}
