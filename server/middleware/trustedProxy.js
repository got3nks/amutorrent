/**
 * Trusted Proxy SSO Middleware
 * Authenticates users via reverse proxy headers (e.g., Authelia, Authentik).
 * Runs after session middleware, before requireAuth.
 *
 * Flow:
 * 1. Check if trusted proxy is enabled and session is not already authenticated
 * 2. Validate source IP is from a trusted network (req.socket.remoteAddress only — never forwarded headers)
 * 3. Read username from configured header
 * 4. Look up or auto-provision user
 * 5. Create session with full user identity, capabilities, and ownership tracking
 */

const dns = require('node:dns/promises');
const os = require('node:os');
const ipaddr = require('ipaddr.js');
const config = require('../modules/config');
const response = require('../lib/responseFormatter');
const logger = require('../lib/logger');
const UserManager = require('../modules/userManager');
const ALL_CAPABILITIES = UserManager.ALL_CAPABILITIES;
const SSO_DEFAULT_CAPABILITIES = UserManager.SSO_DEFAULT_CAPABILITIES;

// Trusted-proxy log helpers — same source tag, level-aware so security
// events (rejected headers, session save failures) surface at the right
// severity rather than blending into INFO.
const log = {
  info: (...args) => logger.infoFor('TrustedProxy', ...args),
  warn: (...args) => logger.warnFor('TrustedProxy', ...args),
  error: (...args) => logger.errorFor('TrustedProxy', ...args)
};

/**
 * Default trusted CIDR ranges for SSO header acceptance.
 * Covers standard Docker, reverse proxy, and LAN setups.
 */
const DEFAULT_TRUSTED_CIDRS = [
  '127.0.0.0/8',     // IPv4 loopback
  '10.0.0.0/8',      // RFC 1918 private
  '172.16.0.0/12',   // RFC 1918 private (includes Docker default 172.17.x)
  '192.168.0.0/16',  // RFC 1918 private
  '::1/128',         // IPv6 loopback
  'fc00::/7',        // IPv6 ULA (includes fd00::/8)
  'fe80::/10',       // IPv6 link-local
];

/**
 * Parse a CIDR string into [parsedAddress, prefixLength].
 * Returns null if invalid.
 * @param {string} cidr - CIDR notation (e.g., '192.168.0.0/16') or bare IP
 * @returns {[Object, number]|null}
 */
function parseCIDR(cidr) {
  try {
    if (cidr.includes('/')) {
      return ipaddr.parseCIDR(cidr);
    }
    // Bare IP — treat as single host
    const addr = ipaddr.parse(cidr);
    const bits = addr.kind() === 'ipv6' ? 128 : 32;
    return [addr, bits];
  } catch {
    return null;
  }
}

function isServiceName(value) {
  // Don't send malformed addresses, CIDRs or URLs to DNS.
  return typeof value === 'string' && value.length <= 253 && /[a-z_]/i.test(value)
    && value.split('.').every(label => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label));
}

function matchesCIDR(addr, cidr) {
  const parsed = parseCIDR(cidr);
  if (!parsed) return false;
  const [range, bits] = parsed;
  return addr.kind() === range.kind() && addr.match(range, bits);
}

// Bound the wait for an unresponsive DNS server during SSO.
const resolver = new dns.Resolver({ timeout: 1000, tries: 2 });
const lastWarning = new Map();

async function matchesService(addr, name) {
  try {
    // Query only the peer's address family. Never retain a previous answer.
    const addresses = await resolver.resolve(name, addr.kind() === 'ipv4' ? 'A' : 'AAAA');
    if (addresses.length) {
      return addresses.some(address => ipaddr.process(address).toString() === addr.toString());
    }
  } catch {
    // Treat lookup failures like empty answers, without disabling other entries.
  }

  const now = Date.now();
  if (!lastWarning.has(name) || now - lastWarning.get(name) >= 60000) {
    lastWarning.set(name, now);
    log.warn(`Could not resolve trusted proxy ${name} for ${addr.kind()}`);
  }
  return false;
}

/**
 * Only pass req.socket.remoteAddress, never forwarded headers.
 * @param {string} ip - Remote socket address
 * @param {string[]|null} entries - Explicit IPs, CIDRs or service names
 * @returns {Promise<boolean>}
 */
async function isTrustedIP(ip, entries) {
  if (!ip || typeof ip !== 'string') return false;

  let addr;
  try {
    addr = ipaddr.process(ip); // Normalize IPv4-mapped IPv6 peers.
  } catch {
    return false;
  }

  const rules = Array.isArray(entries) && entries.length ? entries : DEFAULT_TRUSTED_CIDRS;
  if (rules.some(rule => matchesCIDR(addr, rule))) return true;

  const names = rules.filter(rule => isServiceName(rule) && !ipaddr.isValid(rule));
  if (!names.length) return false;

  // Docker may forward a missing service name to the LAN resolver. Only
  // trust a DNS answer if the exact peer is also on a directly attached subnet.
  const interfaces = Object.values(os.networkInterfaces()).flat();
  if (!interfaces.some(iface => iface?.cidr && matchesCIDR(addr, iface.cidr))) return false;

  for (const name of names) {
    if (await matchesService(addr, name)) return true;
  }
  return false;
}

/**
 * Create trusted proxy SSO middleware.
 * @param {Object} userManager - UserManager instance for user lookup/creation
 * @returns {Function} Express middleware
 */
function createTrustedProxyMiddleware(userManager) {
  return (req, res, next) => {
    const proxyConfig = config.getTrustedProxyConfig();
    if (!proxyConfig.enabled) return next();
    if (req.session?.authenticated) return next();

    const headerName = (proxyConfig.usernameHeader || '').toLowerCase();
    if (!headerName) return next();

    const headerValue = req.headers[headerName];
    if (!headerValue) return next();

    // Validate source IP — only accept SSO header from trusted sources.
    // CRITICAL: Use req.socket.remoteAddress (actual TCP peer), never req.ip or forwarded headers.
    const remoteAddr = req.socket?.remoteAddress || '';
    return isTrustedIP(remoteAddr, proxyConfig.trustedProxyIPs).then(trusted => {
      if (!trusted) {
        log.warn(`⚠️ Rejected SSO header from untrusted IP: ${remoteAddr} (header: ${headerName}=${headerValue})`);
        return next(); // Fall through to normal login
      }
      return authenticate(req, res, next, proxyConfig, headerValue);
    }).catch(next);
  };

  function authenticate(req, res, next, proxyConfig, headerValue) {
    const username = headerValue.trim();
    if (!username) return next();

    let user = userManager.getUserByUsername(username);

    if (user && user.disabled) {
      return response.unauthorized(res, 'Account disabled');
    }

    if (!user && proxyConfig.autoProvision) {
      // Auto-create SSO-only user with default capabilities
      const caps = Array.isArray(proxyConfig.defaultCapabilities) && proxyConfig.defaultCapabilities.length > 0
        ? proxyConfig.defaultCapabilities
        : SSO_DEFAULT_CAPABILITIES;

      user = userManager.createUser(username, {
        passwordHash: null,
        isAdmin: false,
        capabilities: caps
      });
      userManager.setCapabilities(user.id, caps);
      log.info(`Auto-provisioned SSO user: ${username}`);
    }

    if (!user) return next();  // Fall through to normal login

    // Create session
    req.session.authenticated = true;
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.isAdmin = user.is_admin === 1 || user.is_admin === true;
    req.session.capabilities = userManager.resolveCapabilities(user);
    req.session.sso = true;
    userManager.updateLastLogin(user.id);

    req.session.save((err) => {
      if (err) log.error('Session save error:', err.message);
      next();
    });
  }
}

module.exports = { createTrustedProxyMiddleware, SSO_DEFAULT_CAPABILITIES, isTrustedIP, DEFAULT_TRUSTED_CIDRS };
