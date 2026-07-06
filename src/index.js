import { createApp } from './app.js';
import { parseBlackholeDomains, startDnsBlackhole } from './dns-blackhole.js';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const dnsHost = process.env.DNS_HOST || '127.0.0.1';
const dnsPort = Number(process.env.DNS_PORT || 15353);
const dnsBlackholeEnabled = process.env.ENABLE_DNS_BLACKHOLE === 'true';
const dnsBlackholeDomains = parseBlackholeDomains(process.env.DNS_BLACKHOLE_DOMAINS);
const dnsUpstreamHost = process.env.DNS_UPSTREAM_HOST || '1.1.1.1';
const dnsUpstreamPort = Number(process.env.DNS_UPSTREAM_PORT || 53);
const dnsUpstreamTimeoutMs = Number(process.env.DNS_UPSTREAM_TIMEOUT_MS || 5000);
const dnsMaxTtlSeconds = Number(process.env.DNS_MAX_TTL_SECONDS || 60);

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
