const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const dns = require('node:dns/promises');
const os = require('node:os');
const config = require('../modules/config');
const logger = require('../lib/logger');
const { isTrustedIP, createTrustedProxyMiddleware } = require('../middleware/trustedProxy');

function network(t, resolve) {
  t.mock.method(os, 'networkInterfaces', () => ({
    eth0: [{ cidr: '172.30.0.2/24' }, { cidr: null }],
    eth1: [{ cidr: 'fd00:1::2/64' }]
  }));
  return t.mock.method(dns.Resolver.prototype, 'resolve', resolve);
}

describe('trusted proxy addresses', () => {
  it('preserves defaults and explicit IP/CIDR rules without DNS', async t => {
    const lookup = network(t, async () => []);
    assert.equal(await isTrustedIP('192.168.1.1', []), true);
    assert.equal(await isTrustedIP('::1', null), true);
    assert.equal(await isTrustedIP('203.0.113.1'), false);
    assert.equal(await isTrustedIP('::ffff:192.168.1.1', ['proxy', '192.168.1.1']), true);
    assert.equal(await isTrustedIP('2001:db8::4', ['2001:db8::/32']), true);
    assert.equal(await isTrustedIP('172.30.0.4', ['invalid/24', '999.999.999.999', null]), false);
    assert.equal(await isTrustedIP('bad peer', ['proxy']), false);
    assert.equal(lookup.mock.callCount(), 0);
  });

  it('re-resolves after recreation and drops the former address immediately', async t => {
    let current = '172.30.0.5';
    const lookup = network(t, async () => ['172.30.0.3', current]);
    const rules = ['edge_proxy', '10.0.0.0/8'];
    assert.equal(await isTrustedIP('::ffff:172.30.0.5', rules), true);
    current = '172.30.0.6';
    assert.equal(await isTrustedIP('172.30.0.5', rules), false);
    assert.equal(await isTrustedIP(current, rules), true);
    assert.deepEqual(lookup.mock.calls.map(call => call.arguments), Array(3).fill(['edge_proxy', 'A']));
  });

  it('compares IPv6 addresses by value across interfaces', async t => {
    const lookup = network(t, async () => ['fd00:1:0:0:0:0:0:a']);
    assert.equal(await isTrustedIP('fd00:1::a', ['edge-proxy.internal']), true);
    assert.deepEqual(lookup.mock.calls[0].arguments, ['edge-proxy.internal', 'AAAA']);
    assert.equal(await isTrustedIP('fd00:1::b', ['edge-proxy.internal']), false);
  });

  it('rejects off-link peers even if DNS would return their address', async t => {
    network(t, async () => ['192.168.1.1', 'fd00:2::a']);
    for (const peer of ['192.168.1.1', 'fd00:2::a', '172.30.0.3']) {
      assert.equal(await isTrustedIP(peer, ['proxy']), false);
    }
  });

  it('fails closed without caching errors or flooding warnings', async t => {
    const warn = t.mock.method(logger, 'warnFor', () => {});
    const peer = '172.30.0.5';
    let up = true;
    network(t, async name => {
      if (name === 'empty') return [];
      if (name === 'missing' && !up) throw new Error('ENOTFOUND');
      return [peer];
    });
    const rules = ['missing', 'empty'];
    assert.equal(await isTrustedIP(peer, rules), true);
    up = false;
    assert.equal(await isTrustedIP(peer, rules), false);
    assert.equal(await isTrustedIP(peer, rules), false);
    assert.equal(warn.mock.callCount(), 2);
    assert.equal(await isTrustedIP(peer, [...rules, 'other']), true);
  });

  it('rejects timed-out names and still checks the remaining rules', async t => {
    const peer = '172.30.0.5';
    t.mock.method(logger, 'warnFor', () => {});
    network(t, async name => {
      if (name === 'slow') throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' });
      return [peer];
    });
    assert.equal(await isTrustedIP(peer, ['slow']), false);
    assert.equal(await isTrustedIP(peer, ['slow', 'proxy']), true);
  });

  it('uses the direct socket peer and skips DNS for existing sessions', async t => {
    const lookup = network(t, async () => ['172.30.0.5']);
    t.mock.method(logger, 'warnFor', () => {});
    t.mock.method(config, 'getTrustedProxyConfig', () => ({
      enabled: true, usernameHeader: 'Remote-User', trustedProxyIPs: ['proxy']
    }));
    const middleware = createTrustedProxyMiddleware({
      getUserByUsername: username => ({ id: 1, username }),
      resolveCapabilities: () => [],
      updateLastLogin: () => {}
    });
    const req = {
      headers: { 'remote-user': 'test', 'x-forwarded-for': '172.30.0.5' },
      ip: '172.30.0.5',
      socket: { remoteAddress: '172.30.0.7' },
      session: { save: done => done() }
    };
    const next = t.mock.fn(err => assert.ifError(err));
    await middleware(req, {}, next);
    assert.equal(req.session.authenticated, undefined);
    req.socket.remoteAddress = '172.30.0.5';
    await middleware(req, {}, next);
    assert.equal(req.session.sso, true);
    await middleware(req, {}, next);
    assert.equal(lookup.mock.callCount(), 2);
    assert.equal(next.mock.callCount(), 3);
  });
});
