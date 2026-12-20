import { Capacitor } from '@capacitor/core';

/** True inside the installed Android app, false in any browser. */
export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

export const PHONE_QUERY = '(max-width: 600px)';
