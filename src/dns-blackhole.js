import dgram from 'node:dgram';

const DEFAULT_UPSTREAM_HOST = '1.1.1.1';
const DEFAULT_UPSTREAM_PORT = 53;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 5000;
const DEFAULT_MAX_TTL_SECONDS = 60;

export function parseBlackholeDomains(value = '') {
  return String(value)
    .split(',')
    .map((domain) => normalizeDomain(domain.trim()))
    .filter(Boolean);
}

export function normalizeDomain(domain) {
  return String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
}

export function domainMatches(domain, blackholeDomains = []) {
  const normalizedDomain = normalizeDomain(domain);

  return blackholeDomains.some((blackholeDomain) => {
    const normalizedBlackholeDomain = normalizeDomain(blackholeDomain);

    return (
      normalizedDomain === normalizedBlackholeDomain ||
      normalizedDomain.endsWith(`.${normalizedBlackholeDomain}`)
    );
  });
}

export function getQuestionName(message) {
  if (!Buffer.isBuffer(message) || message.length < 13) {
    return undefined;
  }

  const labels = [];
  let offset = 12;

  while (offset < message.length) {
    const length = message[offset];

    if (length === 0) {
      return labels.join('.');
    }

    // Compression pointers should not appear in the question name from a client.
    if ((length & 0xc0) !== 0) {
      return undefined;
    }

    offset += 1;

    if (length > 63 || offset + length > message.length) {
      return undefined;
    }

    labels.push(message.subarray(offset, offset + length).toString('ascii'));
    offset += length;
  }

  return undefined;
}

function readDnsName(message, startOffset, depth = 0) {
  if (!Buffer.isBuffer(message) || depth > 10) {
    return undefined;
  }

  const labels = [];
  let offset = startOffset;
  let bytesRead = 0;

  while (offset < message.length) {
    const length = message[offset];

    if (length === 0) {
      bytesRead += 1;
      return {
        name: labels.join('.'),
        bytesRead
      };
    }

    if ((length & 0xc0) === 0xc0) {
      if (offset + 1 >= message.length) {
        return undefined;
      }

      const pointerOffset = ((length & 0x3f) << 8) | message[offset + 1];
      const pointedName = readDnsName(message, pointerOffset, depth + 1);

      if (!pointedName) {
        return undefined;
      }

      labels.push(pointedName.name);
      bytesRead += 2;
      return {
        name: labels.filter(Boolean).join('.'),
        bytesRead
      };
    }

    if ((length & 0xc0) !== 0) {
      return undefined;
    }

    offset += 1;
    bytesRead += 1;

    if (length > 63 || offset + length > message.length) {
      return undefined;
    }

    labels.push(message.subarray(offset, offset + length).toString('ascii'));
    offset += length;
    bytesRead += length;
  }

  return undefined;
}

function getQuestionEndOffset(message) {
  const question = readDnsName(message, 12);

  if (!question) {
    return undefined;
  }

  const offset = 12 + question.bytesRead + 4;
  return offset <= message.length ? offset : undefined;
}

export function getDnsAnswers(message) {
  if (!Buffer.isBuffer(message) || message.length < 12) {
    return [];
  }

  const answerCount = message.readUInt16BE(6);
  let offset = getQuestionEndOffset(message);

  if (offset === undefined) {
    return [];
  }

  const answers = [];

  for (let index = 0; index < answerCount; index += 1) {
    const name = readDnsName(message, offset);

    if (!name) {
      return answers;
    }

    offset += name.bytesRead;

    if (offset + 10 > message.length) {
      return answers;
    }

    const type = message.readUInt16BE(offset);
    const recordClass = message.readUInt16BE(offset + 2);
    const ttl = message.readUInt32BE(offset + 4);
    const dataLength = message.readUInt16BE(offset + 8);
    offset += 10;

    if (offset + dataLength > message.length) {
      return answers;
    }

    const data = message.subarray(offset, offset + dataLength);

    if (recordClass === 1 && type === 1 && dataLength === 4) {
      answers.push({
        name: name.name,
        type: 'A',
        value: [...data].join('.'),
        ttl
      });
    } else if (recordClass === 1 && type === 28 && dataLength === 16) {
      const parts = [];

      for (let partIndex = 0; partIndex < 16; partIndex += 2) {
        parts.push(data.readUInt16BE(partIndex).toString(16));
      }

      answers.push({
        name: name.name,
        type: 'AAAA',
        value: parts.join(':'),
        ttl
      });
    } else if (recordClass === 1 && type === 5) {
      const cname = readDnsName(message, offset);

      if (cname) {
        answers.push({
          name: name.name,
          type: 'CNAME',
          value: cname.name,
          ttl
        });
      }
    }

    offset += dataLength;
  }

  return answers;
}

function clampResourceRecordTtls(message, startOffset, recordCount, maxTtlSeconds) {
  let offset = startOffset;

  for (let index = 0; index < recordCount; index += 1) {
    const name = readDnsName(message, offset);

    if (!name) {
      return undefined;
    }

    offset += name.bytesRead;

    if (offset + 10 > message.length) {
      return undefined;
    }

    const ttlOffset = offset + 4;
    const dataLength = message.readUInt16BE(offset + 8);
    const ttl = message.readUInt32BE(ttlOffset);

    if (ttl > maxTtlSeconds) {
      message.writeUInt32BE(maxTtlSeconds, ttlOffset);
    }

    offset += 10 + dataLength;

    if (offset > message.length) {
      return undefined;
    }
  }

  return offset;
}

export function clampDnsResponseTtl(message, maxTtlSeconds = DEFAULT_MAX_TTL_SECONDS) {
  if (!Buffer.isBuffer(message) || message.length < 12) {
    return message;
  }

  const clamped = Buffer.from(message);
  const safeMaxTtlSeconds = Math.max(0, Math.min(Number(maxTtlSeconds) || 0, 2147483647));
  const questionCount = clamped.readUInt16BE(4);
  const answerCount = clamped.readUInt16BE(6);
  const authorityCount = clamped.readUInt16BE(8);
  const additionalCount = clamped.readUInt16BE(10);

  let offset = 12;

  for (let index = 0; index < questionCount; index += 1) {
    const question = readDnsName(clamped, offset);

    if (!question) {
      return clamped;
    }

    offset += question.bytesRead + 4;

    if (offset > clamped.length) {
      return clamped;
    }
  }

  offset = clampResourceRecordTtls(clamped, offset, answerCount, safeMaxTtlSeconds);

  if (offset === undefined) {
    return clamped;
  }

  offset = clampResourceRecordTtls(clamped, offset, authorityCount, safeMaxTtlSeconds);

  if (offset === undefined) {
    return clamped;
  }

  clampResourceRecordTtls(clamped, offset, additionalCount, safeMaxTtlSeconds);

  return clamped;
}

function forwardDnsQuery({
  message,
  remote,
  socket,
  questionName,
  upstreamHost,
  upstreamPort,
  upstreamTimeoutMs,
  maxTtlSeconds,
  logger
}) {
  const upstreamSocket = dgram.createSocket('udp4');
  const timeout = setTimeout(() => {
    logger.warn?.(
      `dns upstream timeout after ${upstreamTimeoutMs}ms for ${
        questionName || 'unknown'
      } from ${remote.address}:${remote.port}`
    );
    upstreamSocket.close();
  }, upstreamTimeoutMs);

  upstreamSocket.once('message', (response) => {
    clearTimeout(timeout);
    const clampedResponse = clampDnsResponseTtl(response, maxTtlSeconds);
    logger.info?.({
      domain: questionName || 'unknown',
      answers: getDnsAnswers(clampedResponse)
    }, 'dns passthrough resolved');
    socket.send(clampedResponse, remote.port, remote.address);
    upstreamSocket.close();
  });

  upstreamSocket.once('error', (error) => {
    clearTimeout(timeout);
    logger.error?.({ error }, 'dns upstream socket error');
    upstreamSocket.close();
  });

  upstreamSocket.send(message, upstreamPort, upstreamHost);
}

export function startDnsBlackhole({
  host = '127.0.0.1',
  port = 15353,
  upstreamHost = DEFAULT_UPSTREAM_HOST,
  upstreamPort = DEFAULT_UPSTREAM_PORT,
  upstreamTimeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  maxTtlSeconds = DEFAULT_MAX_TTL_SECONDS,
  blackholeDomains = [],
  logger = console
} = {}) {
  const socket = dgram.createSocket('udp4');
  const normalizedBlackholeDomains = blackholeDomains.map(normalizeDomain).filter(Boolean);

  socket.on('message', (message, remote) => {
    const questionName = getQuestionName(message);

    if (questionName && domainMatches(questionName, normalizedBlackholeDomains)) {
      logger.info?.(
        `dns blackhole swallowed query for ${questionName} from ${remote.address}:${remote.port}`
      );
      return;
    }

    logger.debug?.(
      `dns passthrough forwarding query for ${questionName || 'unknown'} from ${remote.address}:${
        remote.port
      } to ${upstreamHost}:${upstreamPort}`
    );
    forwardDnsQuery({
      message,
      remote,
      socket,
      questionName,
      upstreamHost,
      upstreamPort,
      upstreamTimeoutMs,
      maxTtlSeconds,
      logger
    });
  });

  socket.on('error', (error) => {
    logger.error?.({ error }, 'dns blackhole socket error');
  });

  const ready = new Promise((resolve, reject) => {
    socket.once('listening', resolve);
    socket.once('error', reject);
  });

  socket.bind(port, host);

  return {
    socket,
    ready,
    close: () =>
      new Promise((resolve, reject) => {
        socket.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      })
  };
}
