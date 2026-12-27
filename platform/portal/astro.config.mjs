import tailwindcss from '@tailwindcss/vite';

// The portal server (platform/lib/portal-server.js) calls render() in src/server.ts, so the build needs no other server adapter.
const adapter = {
  name: 'ojak-portal',
  hooks: {
    'astro:config:done': ({ setAdapter }) =>
      setAdapter({
        name: 'ojak-portal',
        entrypointResolution: 'auto',
        serverEntrypoint: new URL('./src/server.ts', import.meta.url),
        supportedAstroFeatures: {
          serverOutput: 'stable',
          sharpImageService: { support: 'unsupported', suppress: 'all' },
        },
      }),
  },
};

export default {
  output: 'server',
  adapter,
  image: { service: { entrypoint: 'astro/assets/services/noop' } },
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  // Scripts stay in files so that the Content Security Policy in Page.astro can refuse inline scripts.
  // Packages go into the build, so the server image needs no node_modules of the portal.
  vite: { plugins: [tailwindcss()], build: { assetsInlineLimit: 0 }, ssr: { noExternal: true } },
};
