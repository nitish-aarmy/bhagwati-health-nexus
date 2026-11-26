const { WebSocket } = require('ws');
(async () => {
  const res = await fetch('http://127.0.0.1:9223/json');
  const pages = await res.json();
  const page = pages.find((p) => p.type === 'page' && p.url && p.url.startsWith('http://127.0.0.1:'));
  if (!page) {
    console.log('No page found');
    return;
  }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 1;
  const send = (method, params = {}) => ws.send(JSON.stringify({ id: id++, method, params }));

  ws.on('open', () => {
    send('Runtime.enable');
    send('Log.enable');
    send('Runtime.runIfWaitingForDebugger');
  });

  ws.on('message', (msg) => {
    const data = JSON.parse(msg.toString());
    if (data.method === 'Runtime.exceptionThrown') {
      console.log('EXCEPTION_RAW:', JSON.stringify(data.params, null, 2));
    }
    if (data.method === 'Log.entryAdded') {
      console.log('LOG_RAW:', JSON.stringify(data.params, null, 2));
    }
    if (data.method === 'Runtime.consoleAPICalled') {
      console.log('CONSOLE_RAW:', JSON.stringify(data.params, null, 2));
    }
  });

  setTimeout(() => ws.close(), 20000);
})();
