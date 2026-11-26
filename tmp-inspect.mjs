const serverModule = await import('file://' + process.cwd().replace(/\\/g, '/') + '/dist-electron/server/index.mjs');
const fetchHandler = serverModule.default.fetch.bind(serverModule.default);
const response = await fetchHandler(
  new Request('http://127.0.0.1/'),
  {
    ASSETS: {
      async fetch() {
        return new Response('asset fallback', { status: 404 });
      },
    },
  },
  { waitUntil() {} },
);
console.log('status=' + response.status);
const html = await response.text();
console.log(html.slice(0, 2000));
