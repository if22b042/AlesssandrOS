import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.alessandros.phone',
  appName: 'AlessandrOS',
  webDir: 'dist',
  server: {
    // The PC answers over plain HTTP on the home network (or Tailscale); the app only ever talks to private addresses.
    androidScheme: 'http',
    cleartext: true,
  },
  android: { allowMixedContent: true },
  plugins: {
    // Native HTTP for fetch(): no CORS, works with cleartext LAN addresses.
    CapacitorHttp: { enabled: true },
  },
}

export default config
