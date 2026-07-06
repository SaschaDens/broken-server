import { createApp } from './app.js';
import { parseBlackholeDomains, startDnsBlackhole } from './dns-blackhole.js';
import config from '../config.js';

function parseDomainConfig(value) {
  if (Array.isArray(value)) {
    return value.flatMap((domain) => parseBlackholeDomains(domain));
  }

  return parseBlackholeDomains(value);
}

const httpConfig = config.http ?? {};
const dnsConfig = config.dnsBlackhole ?? {};
const upstreamConfig = dnsConfig.upstream ?? {};

const host = httpConfig.host ?? '127.0.0.1';
const port = Number(httpConfig.port ?? 3000);
const dnsHost = dnsConfig.host ?? '127.0.0.1';
const dnsPort = Number(dnsConfig.port ?? 15353);
const dnsBlackholeEnabled = dnsConfig.enabled === true;
const dnsBlackholeDomains = parseDomainConfig(dnsConfig.blackholeDomains);
const dnsUpstreamHost = upstreamConfig.host ?? '1.1.1.1';
const dnsUpstreamPort = Number(upstreamConfig.port ?? 53);
const dnsUpstreamTimeoutMs = Number(upstreamConfig.timeoutMs ?? 5000);
const dnsMaxTtlSeconds = Number(dnsConfig.maxTtlSeconds ?? 60);

const app = createApp({
  logger: true,
  dnsBlackholeEnabled
});

let dnsBlackhole;

async function start() {
  if (dnsBlackholeEnabled) {
    dnsBlackhole = startDnsBlackhole({
      host: dnsHost,
      port: dnsPort,
      upstreamHost: dnsUpstreamHost,
      upstreamPort: dnsUpstreamPort,
      upstreamTimeoutMs: dnsUpstreamTimeoutMs,
      maxTtlSeconds: dnsMaxTtlSeconds,
      blackholeDomains: dnsBlackholeDomains,
      logger: app.log
    });
    await dnsBlackhole.ready;
    app.log.info(
      {
        blackholeDomains: dnsBlackholeDomains,
        maxTtlSeconds: dnsMaxTtlSeconds,
        upstream: `${dnsUpstreamHost}:${dnsUpstreamPort}`
      },
      `DNS selective blackhole listening on udp://${dnsHost}:${dnsPort}`
    );
  }

  await app.listen({ host, port });
}

async function shutdown(signal) {
  app.log.info({ signal }, 'shutting down');

  await app.close();

  if (dnsBlackhole) {
    await dnsBlackhole.close();
  }
}

process.on('SIGINT', () => {
  shutdown('SIGINT').then(
    () => process.exit(0),
    () => process.exit(1)
  );
});

process.on('SIGTERM', () => {
  shutdown('SIGTERM').then(
    () => process.exit(0),
    () => process.exit(1)
  );
});

start().catch((error) => {
  app.log.error(error);
  process.exit(1);
});
