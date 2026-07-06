import Fastify from 'fastify';

const DEFAULT_DELAY_MS = 5000;
const DEFAULT_SLOW_CHUNKS = 5;
const DEFAULT_SLOW_INTERVAL_MS = 1000;
const DEFAULT_LARGE_MB = 10;
const MAX_DELAY_MS = 120000;
const MAX_SLOW_CHUNKS = 100;
const MAX_SLOW_INTERVAL_MS = 30000;
const MAX_LARGE_MB = 100;

function parseInteger(value, { name, defaultValue, min, max }) {
  if (value === undefined) {
    return defaultValue;
  }

  if (Array.isArray(value) || value === '' || !/^\d+$/.test(String(value))) {
    throw new Error(`${name} must be an integer`);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be between ${min} and ${max}`);
  }

  return parsed;
}

function writeRawResponse(reply, head, body, { closeAfterBody = false, destroyAfterBody = false } = {}) {
  reply.hijack();

  const socket = reply.raw.socket;
  socket.write(head);

  if (body && destroyAfterBody) {
    socket.write(body, () => {
      socket.destroy();
    });
    return;
  }

  if (body) {
    socket.write(body);
  }

  if (closeAfterBody) {
    socket.end();
  }
}

export function createApp(options = {}) {
  const app = Fastify({
    logger: options.logger ?? false
  });

  app.get('/ok', async () => ({
    ok: true,
    scenario: 'baseline'
  }));

  app.get('/health', async () => ({
    ok: true,
    service: 'broken-connectivity-server',
    dnsBlackholeEnabled: Boolean(options.dnsBlackholeEnabled),
    timestamp: new Date().toISOString()
  }));

  app.get('/status/:code', async (request, reply) => {
    const code = Number(request.params.code);

    if (!Number.isInteger(code) || code < 100 || code > 599) {
      return reply.code(400).send({
        error: 'status code must be an integer between 100 and 599'
      });
    }

    return reply.code(code).send({
      ok: code < 400,
      statusCode: code
    });
  });

  app.get('/500', async (_request, reply) => {
    return reply.code(500).send({
      error: 'intentional server error',
      statusCode: 500
    });
  });

  app.get('/delay', async (request, reply) => {
    let ms;

    try {
      ms = parseInteger(request.query.ms, {
        name: 'ms',
        defaultValue: DEFAULT_DELAY_MS,
        min: 0,
        max: MAX_DELAY_MS
      });
    } catch (error) {
      return reply.code(400).send({ error: error.message });
    }

    await new Promise((resolve) => setTimeout(resolve, ms));

    return {
      ok: true,
      delayedMs: ms
    };
  });

  app.get('/timeout', async (_request, reply) => {
    reply.hijack();
  });

  app.get('/reset', async (_request, reply) => {
    reply.hijack();
    reply.raw.socket.destroy();
  });

  app.get('/partial', async (_request, reply) => {
    writeRawResponse(
      reply,
      [
        'HTTP/1.1 200 OK',
        'Content-Type: application/json',
        'Content-Length: 1024',
        'Connection: close',
        '',
        ''
      ].join('\r\n'),
      '{"ok":false,"message":"this response is intentionally truncated"',
      { destroyAfterBody: true }
    );
  });

  app.get('/slow', async (request, reply) => {
    let chunks;
    let intervalMs;

    try {
      chunks = parseInteger(request.query.chunks, {
        name: 'chunks',
        defaultValue: DEFAULT_SLOW_CHUNKS,
        min: 1,
        max: MAX_SLOW_CHUNKS
      });
      intervalMs = parseInteger(request.query.intervalMs, {
        name: 'intervalMs',
        defaultValue: DEFAULT_SLOW_INTERVAL_MS,
        min: 0,
        max: MAX_SLOW_INTERVAL_MS
      });
    } catch (error) {
      return reply.code(400).send({ error: error.message });
    }

    reply.hijack();

    const socket = reply.raw.socket;
    socket.write([
      'HTTP/1.1 200 OK',
      'Content-Type: text/plain; charset=utf-8',
      'Transfer-Encoding: chunked',
      'Connection: close',
      '',
      ''
    ].join('\r\n'));

    for (let index = 1; index <= chunks; index += 1) {
      socket.write(`chunk ${index} of ${chunks}\n`);

      if (index < chunks) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    }

    socket.end();
  });

  app.get('/large', async (request, reply) => {
    let mb;

    try {
      mb = parseInteger(request.query.mb, {
        name: 'mb',
        defaultValue: DEFAULT_LARGE_MB,
        min: 1,
        max: MAX_LARGE_MB
      });
    } catch (error) {
      return reply.code(400).send({ error: error.message });
    }

    const bytes = mb * 1024 * 1024;
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Length', bytes);

    return Buffer.alloc(bytes, 'x');
  });

  app.get('/redirect-loop', async (_request, reply) => {
    return reply.redirect('/redirect-loop', 302);
  });

  return app;
}
