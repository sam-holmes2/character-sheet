import { Capacitor } from '@capacitor/core';

/** True inside the installed Android app, false in any browser. */
export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

export const PHONE_QUERY = '(max-width: 600px)';

/** Google Drive sync is not offered in the Android app until its sign-in has been checked end to end. */
export const driveSyncOffered = (): boolean => !isNativeApp();
