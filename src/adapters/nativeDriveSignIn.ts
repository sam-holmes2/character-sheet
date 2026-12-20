import { registerPlugin } from '@capacitor/core';
import { DriveSignedOutError, type DriveSignIn } from './drive';

/** android/.../GoogleDriveAuthPlugin.java. Android matches the app by package name and signing key, so no client ID. */
interface GoogleDriveAuthPlugin {
  authorize(options: { interactive: boolean }): Promise<{ accessToken: string }>;
  clearToken(options: { token: string }): Promise<void>;
}

/** Google Play services refreshes its own cached token, so only hold ours briefly. */
const HOLD_MS = 5 * 60_000;

/** Google sign-in inside the Android app: once allowed, later tokens arrive without a prompt. */
export class NativeDriveSignIn implements DriveSignIn {
  private token: string | null = null;
  private fetchedAt = 0;
  private allowed = false;

  constructor(
    private readonly plugin: GoogleDriveAuthPlugin = registerPlugin<GoogleDriveAuthPlugin>('GoogleDriveAuth'),
    private readonly now: () => number = Date.now,
  ) {}

  get signedIn(): boolean {
    return this.allowed;
  }

  readonly getToken = async (): Promise<string> => {
    if (!this.allowed) throw new DriveSignedOutError();
    if (this.token && this.now() - this.fetchedAt < HOLD_MS) return this.token;
    return this.authorize(false);
  };

  async connect(): Promise<void> {
    await this.authorize(true);
  }

  /** Silent: true if Google still allows this app, with no prompt either way. Offline counts as allowed. */
  async resume(): Promise<boolean> {
    try {
      await this.authorize(false);
    } catch (err) {
      if ((err as { code?: string }).code === 'SIGN_IN_NEEDED') return false;
      this.allowed = true;
    }
    return true;
  }

  /** Drive refused the token: drop it here and in Play services so the next call fetches a new one. */
  async rejectToken(): Promise<void> {
    const token = this.token;
    this.token = null;
    if (token) await this.plugin.clearToken({ token }).catch(() => undefined);
  }

  private async authorize(interactive: boolean): Promise<string> {
    try {
      const { accessToken } = await this.plugin.authorize({ interactive });
      this.token = accessToken;
      this.fetchedAt = this.now();
      this.allowed = true;
      return accessToken;
    } catch (err) {
      if ((err as { code?: string }).code === 'SIGN_IN_NEEDED') this.allowed = false;
      throw err;
    }
  }
}
