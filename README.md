# Broken Connectivity Test Server

A small local Node.js server for testing client behavior when connectivity fails in predictable ways. It uses Fastify for HTTP routes and can optionally start a selective UDP DNS proxy that blackholes configured domains while passing everything else through to a real upstream resolver.

## Requirements

- Node.js 20 or newer

## Install

```sh
npm install
```

## Run

```sh
npm start
```

The HTTP server listens on `http://127.0.0.1:3000` by default.

Configuration lives in `config.js`:

| Config property | Default | Description |
| --- | --- | --- |
| `http.host` | `127.0.0.1` | HTTP bind address |
| `http.port` | `3000` | HTTP port |
| `dnsBlackhole.enabled` | `false` | Set to `true` to start the selective DNS listener |
| `dnsBlackhole.host` | `127.0.0.1` | DNS listener bind address |
| `dnsBlackhole.port` | `15353` | DNS listener UDP port |
| `dnsBlackhole.blackholeDomains` | `[]` | Domains to blackhole, including subdomains |
| `dnsBlackhole.upstream.host` | `1.1.1.1` | Upstream DNS server for pass-through queries |
| `dnsBlackhole.upstream.port` | `53` | Upstream DNS server port |
| `dnsBlackhole.upstream.timeoutMs` | `5000` | Upstream response timeout |
| `dnsBlackhole.maxTtlSeconds` | `60` | Maximum TTL returned for pass-through DNS records |

To run with selective DNS blackhole enabled, edit `config.js`:

```js
export default {
  http: {
    host: '127.0.0.1',
    port: 3000
  },
  dnsBlackhole: {
    enabled: true,
    host: '127.0.0.1',
    port: 15353,
    blackholeDomains: ['blocked.example', 'timeout.test'],
    upstream: {
      host: '1.1.1.1',
      port: 53,
      timeoutMs: 5000
    },
    maxTtlSeconds: 60
  }
};
```

Then start the server:

```sh
npm start
```

## HTTP Scenarios

| Endpoint | Behavior |
| --- | --- |
| `GET /ok` | Returns `200` JSON for baseline connectivity checks |
| `GET /health` | Returns server health and whether DNS blackhole mode is enabled |
| `GET /500` | Returns an intentional `500` response |
| `GET /status/:code` | Returns any valid HTTP status code from `100` through `599` |
| `GET /delay?ms=5000` | Waits before responding |
| `GET /timeout` | Accepts the request and never sends a response |
| `GET /reset` | Destroys the socket immediately |
| `GET /partial` | Sends a partial response and then closes the connection |
| `GET /slow?chunks=5&intervalMs=1000` | Streams chunks slowly |
| `GET /large?mb=10` | Returns a large binary payload |
| `GET /redirect-loop` | Redirects back to itself forever |

Query limits:

- `delay.ms`: `0` to `120000`
- `slow.chunks`: `1` to `100`
- `slow.intervalMs`: `0` to `30000`
- `large.mb`: `1` to `100`

## Manual Checks

Baseline:

```sh
curl -i http://127.0.0.1:3000/ok
```

Server error:

```sh
curl -i http://127.0.0.1:3000/500
```

Response timeout:

```sh
curl -i --max-time 2 http://127.0.0.1:3000/timeout
```

Delayed response:

```sh
curl -i --max-time 2 "http://127.0.0.1:3000/delay?ms=5000"
```

Connection reset:

```sh
curl -i http://127.0.0.1:3000/reset
```

Partial/truncated body:

```sh
curl -i http://127.0.0.1:3000/partial
```

Slow stream:

```sh
curl -i "http://127.0.0.1:3000/slow?chunks=5&intervalMs=1000"
```

Large payload:

```sh
curl -o /dev/null -w "%{http_code} %{size_download}\n" "http://127.0.0.1:3000/large?mb=10"
```

Redirect loop:

```sh
curl -i -L --max-redirs 3 http://127.0.0.1:3000/redirect-loop
```

Selective DNS timeout:

```sh
# In config.js, set dnsBlackhole.enabled to true and add 'blocked.example'
# to dnsBlackhole.blackholeDomains, then run:
npm start
dig @127.0.0.1 -p 15353 blocked.example +time=2 +tries=1
```

Pass-through DNS query:

```sh
dig @127.0.0.1 -p 15353 example.com +time=2 +tries=1
```

Domain matches include subdomains. For example, `blackholeDomains: ['example.test']` blackholes both `example.test` and `api.example.test`, while unrelated domains are forwarded to the configured upstream resolver.

Pass-through DNS responses have their record TTLs capped to `60` seconds by default, so test clients do not keep successful DNS results cached for long. Override this with `dnsBlackhole.maxTtlSeconds` in `config.js` if needed:

```js
dnsBlackhole: {
  enabled: true,
  blackholeDomains: ['blocked.example'],
  maxTtlSeconds: 10
}
```

To let other devices on your network use the DNS listener, bind to all interfaces and point the client at your machine's LAN IP:

```sh
# In config.js, set dnsBlackhole.host to '0.0.0.0', enable DNS blackhole,
# and add 'blocked.example' to dnsBlackhole.blackholeDomains.
npm start
dig @YOUR_LAN_IP -p 15353 blocked.example +time=2 +tries=1
```

For actual client testing where the app or device only accepts a DNS server IP and cannot configure a custom DNS port, run the DNS listener on port `53`:

```sh
# In config.js, set dnsBlackhole.host to '0.0.0.0',
# dnsBlackhole.port to 53, enable DNS blackhole,
# and add 'saschadens.be' to dnsBlackhole.blackholeDomains.
sudo npm start
```

Then configure the client device's DNS server to your machine's LAN IP. Queries for `saschadens.be` and its subdomains will time out, while other domains will pass through to the configured upstream resolver.

Stop the server when the test is done so your machine stops acting as a DNS server.

Real DNS timeout cannot be triggered by an HTTP endpoint because DNS resolution happens before an HTTP request reaches Fastify. Use the DNS listener with clients or tools that allow a custom DNS server. Many OS DNS settings only allow port `53`; using port `53` usually requires admin privileges and may conflict with existing system services.

## Test

```sh
npm test
```
