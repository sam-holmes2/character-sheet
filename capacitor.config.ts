import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'uk.samholmes.charactersheet', // permanent: Obtainium updates the installed app in place
  appName: 'Character Sheet',
  webDir: 'android/build/web',
  android: {
    backgroundColor: '#1b140f',
    adjustMarginsForEdgeToEdge: 'auto',
  },
  plugins: {
    LocalNotifications: {
      iconColor: '#d4a84b',
    },
  },
};

export default config;
