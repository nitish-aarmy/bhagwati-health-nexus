import http from 'http';

const getJSON = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => {
    let raw = '';
    res.on('data', (chunk) => (raw += chunk));
    res.on('end', () => {
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
  }).on('error', reject);
});

const list = await getJSON('http://127.0.0.1:9222/json');
const page = list.find((item) => item.type === 'page' && item.url && item.url !== 'about:blank');
if (!page) {
  console.log('No non-blank page found');
  process.exit(0);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 1;
const send = (method, params = {}) => {
  ws.send(JSON.stringify({ id: id++, method, params }));
};

ws.onopen = () => {
  send('Log.enable');
  send('Runtime.enable');
  send('Page.enable');
  send('Runtime.setAsyncCallStackDepth', { maxDepth: 32 });
  setTimeout(() => {
    send('Runtime.evaluate', {
      expression: 'document.documentElement.outerHTML.slice(0, 2000)',
      returnByValue: true,
    });
  }, 2000);
};

ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.method === 'Log.entryAdded') {
    console.log('LOG', JSON.stringify(msg.params.entry));
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    console.log('EXCEPTION', JSON.stringify(msg.params.exceptionDetails, null, 2));
  }
  if (msg.id && msg.result && msg.result.result) {
    console.log('RESULT', JSON.stringify(msg.result.result, null, 2));
  }
};

setTimeout(() => process.exit(0), 12000);
