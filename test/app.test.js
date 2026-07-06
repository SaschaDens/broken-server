import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../src/app.js';

async function withListeningApp(callback) {
  const app = createApp();
  await app.listen({ host: '127.0.0.1', port: 0 });

  try {
    const address = app.server.address();
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await app.close();
  }
}

test('GET /ok returns baseline success', async () => {
  const app = createApp();
  const response = await app.inject('/ok');

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    ok: true,
    scenario: 'baseline'
  });
});

test('GET /health includes DNS blackhole status', async () => {
  const app = createApp({ dnsBlackholeEnabled: true });
  const response = await app.inject('/health');
  const body = response.json();

  assert.equal(response.statusCode, 200);
  assert.equal(body.ok, true);
  assert.equal(body.dnsBlackholeEnabled, true);
  assert.equal(body.service, 'broken-connectivity-server');
  assert.match(body.timestamp, /^\d{4}-\d{2}-\d{2}T/);
});

test('GET /500 returns intentional server error', async () => {
  const app = createApp();
  const response = await app.inject('/500');

  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.json(), {
    error: 'intentional server error',
    statusCode: 500
  });
});

test('GET /status/:code returns requested valid status code', async () => {
  const app = createApp();
  const response = await app.inject('/status/418');

  assert.equal(response.statusCode, 418);
  assert.deepEqual(response.json(), {
    ok: false,
    statusCode: 418
  });
});

test('GET /status/:code rejects invalid status code', async () => {
  const app = createApp();
  const response = await app.inject('/status/42');

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'status code must be an integer between 100 and 599');
});

test('GET /delay waits and responds', async () => {
  const app = createApp();
  const startedAt = Date.now();
  const response = await app.inject('/delay?ms=10');

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().delayedMs, 10);
  assert.ok(Date.now() - startedAt >= 8);
});

test('GET /delay validates query params', async () => {
  const app = createApp();
  const response = await app.inject('/delay?ms=abc');

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'ms must be an integer');
});

test('GET /slow validates query params', async () => {
  const app = createApp();
  const response = await app.inject('/slow?chunks=0');

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'chunks must be between 1 and 100');
});

test('GET /large validates query params', async () => {
  const app = createApp();
  const response = await app.inject('/large?mb=0');

  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, 'mb must be between 1 and 100');
});

test('GET /redirect-loop redirects to itself', async () => {
  const app = createApp();
  const response = await app.inject('/redirect-loop');

  assert.equal(response.statusCode, 302);
  assert.equal(response.headers.location, '/redirect-loop');
});

test('GET /reset destroys the connection', async () => {
  await withListeningApp(async (baseUrl) => {
    await assert.rejects(
      fetch(`${baseUrl}/reset`),
      (error) => error instanceof TypeError
    );
  });
});

test('GET /partial sends a truncated response', async () => {
  await withListeningApp(async (baseUrl) => {
    const request = http.get(`${baseUrl}/partial`);
    const [response] = await once(request, 'response');
    let body = '';

    response.setEncoding('utf8');
    response.on('data', (chunk) => {
      body += chunk;
    });

    await new Promise((resolve) => {
      response.once('close', resolve);
      response.once('error', resolve);
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.complete, false);
    assert.match(body, /intentionally truncated/);
  });
});
