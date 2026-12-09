import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.babalisk.amida',
  appName: 'Amida',
  webDir: 'out',
  server: {
    url: 'https://amida.babalisk.com',
    cleartext: false,
    errorPath: 'connection.html',
  },
  ios: {
    scheme: 'Amida',
    contentInset: 'never',
    backgroundColor: '#123337',
    scrollEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      launchShowDuration: 450,
      backgroundColor: '#123337',
    },
  },
}

export default config
