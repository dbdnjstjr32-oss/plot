import { defineConfig } from '@apps-in-toss/web-framework/config';

export default defineConfig({
  appName: 'plot',
  permissions: [
    {
      name: 'geolocation',
      access: 'access',
    },
  ],
  navigationBar: {
    withBackButton: true,
    withHomeButton: false,
    withTitle: true,
    transparentBackground: false,
  },
  webView: {
    bounces: false,
    pullToRefreshEnabled: false,
    overScrollMode: 'never',
    allowsBackForwardNavigationGestures: false,
  },
  webBundleDir: 'dist-ait',
});
