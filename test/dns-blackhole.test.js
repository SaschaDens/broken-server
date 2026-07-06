import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  clampDnsResponseTtl,
  domainMatches,
  getDnsAnswers,
  getQuestionName,
  parseBlackholeDomains
} from '../src/dns-blackhole.js';

function buildDnsQuery(domain) {
  const labels = domain.split('.');
  const question = labels.flatMap((label) => [
    label.length,
    ...Buffer.from(label, 'ascii')
  ]);

  return Buffer.from([
    0x12,
    0x34,
    0x01,
    0x00,
    0x00,
    0x01,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    ...question,
    0x00,
    0x00,
    0x01,
    0x00,
    0x01
  ]);
}

function buildDnsResponseWithARecord(domain, address) {
  const query = buildDnsQuery(domain);
  const addressBytes = address.split('.').map(Number);

  return Buffer.from([
    query[0],
    query[1],
    0x81,
    0x80,
    0x00,
    0x01,
    0x00,
    0x01,
    0x00,
    0x00,
    0x00,
    0x00,
    ...query.subarray(12),
    0xc0,
    0x0c,
    0x00,
    0x01,
    0x00,
    0x01,
    0x00,
    0x00,
    0x01,
    0x2c,
    0x00,
    0x04,
    ...addressBytes
  ]);
}

test('parseBlackholeDomains normalizes comma-separated domain list', () => {
  assert.deepEqual(parseBlackholeDomains(' Example.com., api.test.local ,,LOCAL '), [
    'example.com',
    'api.test.local',
    'local'
  ]);
});

test('getQuestionName extracts DNS query name', () => {
  assert.equal(getQuestionName(buildDnsQuery('api.example.com')), 'api.example.com');
});

test('domainMatches matches exact domains and subdomains', () => {
  const blackholeDomains = ['example.com', 'blocked.test'];

  assert.equal(domainMatches('example.com', blackholeDomains), true);
  assert.equal(domainMatches('api.example.com', blackholeDomains), true);
  assert.equal(domainMatches('blocked.test.', blackholeDomains), true);
  assert.equal(domainMatches('notexample.com', blackholeDomains), false);
  assert.equal(domainMatches('example.org', blackholeDomains), false);
});

test('getDnsAnswers extracts A records from DNS response', () => {
  assert.deepEqual(getDnsAnswers(buildDnsResponseWithARecord('example.com', '93.184.216.34')), [
    {
      name: 'example.com',
      type: 'A',
      value: '93.184.216.34',
      ttl: 300
    }
  ]);
});

test('clampDnsResponseTtl caps answer TTL values', () => {
  const clampedResponse = clampDnsResponseTtl(
    buildDnsResponseWithARecord('example.com', '93.184.216.34'),
    60
  );

  assert.deepEqual(getDnsAnswers(clampedResponse), [
    {
      name: 'example.com',
      type: 'A',
      value: '93.184.216.34',
      ttl: 60
    }
  ]);
});
