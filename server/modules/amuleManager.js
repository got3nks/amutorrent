/**
 * aMule Client Management Module
 * Handles aMule connection, reconnection, and request queuing
 */

const QueuedAmuleClient = require('./queuedAmuleClient');
const { CATEGORY_REASON } = require('amule-ec-node');
const config = require('./config');
const BaseClientManager = require('../lib/BaseClientManager');
const logger = require('../lib/logger');
const { parseEd2kLink } = require('../lib/torrentUtils');
const { normaliseQueryForm, adaptQueryForKad } = require('../lib/searchQuery');
const { abortableSleep } = require('../lib/FifoLock');
const { amuleSecurityOptions, amuleSecurityHint, describeAmuleSecurity } = require('../lib/amuleConnection');
const {
  normalizeAmuleDownload,
  normalizeAmuleSharedFile,
  normalizeAmuleUpload,
  normalizeAmuleDownloadSource
} = require('../lib/downloadNormalizer');

// Search options every path through this manager shares. groupByHash belongs
// here rather than at each call site: running a search and re-reading its
// cached results are separate handlers, and when they disagree the same search
// renders grouped or flat depending on which one served it (#82).
const SEARCH_DEFAULTS = Object.freeze({ groupByHash: true });

class AmuleManager extends BaseClientManager {
  constructor() {
    super();
    this.sharedFilesReloadInterval = null;  // Timer for automatic shared files reload
    this._lastSharedHashes = new Set();           // hashes seen in the previous successful getUpdate
    this._pendingSharedDeletions = new Map();     // hash → expiry timestamp; explains expected drops
    this._categorySlotCache = null;  // { at, categories } - see _getCategoriesForResolve()
    this._serverCapabilities = new Set();  // EC_TAG_CAN_* advertised on AUTH_OK
    this._tcpPort = null;   // ED2K TCP listen port (from connection preferences)
    this._udpPort = null;   // KAD UDP listen port (from connection preferences)
    this.setupGlobalErrorHandlers();
  }

  /**
   * Record an in-flight deletion so the next getUpdate's shared-file count drop is
   * recognized as our doing rather than misread as a state desync. Called from
   * deleteItem (the universal chokepoint for qBit-compat / WS / REST delete paths).
   */
  markSharedDeletion(hash, ttlMs = 120000) {
    if (!hash) return;
    this._pendingSharedDeletions.set(String(hash).toLowerCase(), Date.now() + ttlMs);
  }

  /**
   * Setup global error handlers to prevent ECProtocol errors from crashing the server
   */
  setupGlobalErrorHandlers() {
    // Catch uncaught exceptions from ECProtocol reconnection failures
    // IMPORTANT: This prevents the server from crashing when aMule disconnects
    const ecProtocolErrorHandler = (err) => {
      // Only handle ECProtocol errors
      if (err.message && err.message.includes('[ECProtocol]')) {
        logger.error('⚠️  ECProtocol error caught (prevented crash):', err.message);
        logger.error('Stack:', err.stack);

        this._dropClient(err, 10000);

        // Return true to indicate we handled this error
        return true;
      }

      // Return false for other errors
      return false;
    };

    // Use uncaughtException but check if we can handle it first
    process.on('uncaughtException', (err) => {
      const handled = ecProtocolErrorHandler(err);
      if (!handled) {
        // For non-ECProtocol errors, log and exit gracefully
        logger.error('❌ Uncaught exception:', err);
        logger.error(err.stack);
        process.exit(1);
      }
    });
  }

  /**
   * Retire the active client and schedule a fresh one.
   *
   * Always closes the old client: one that is only dropped stays connected to
   * aMule, and every outage used to leave one behind.
   * @param {Error} err - Why the connection is being dropped
   * @param {number} retryMs - Reconnect interval
   */
  _dropClient(err, retryMs) {
    const old = this.client;
    this.client = null;
    this._setConnectionError(err);
    if (old && typeof old.disconnect === 'function') {
      Promise.resolve(old.disconnect()).catch(() => {});
    }
    this.scheduleReconnect(retryMs);
  }

  /**
   * Initialize aMule client connection.
   * Creates a QueuedAmuleClient, connects, and sets up error/reconnection handlers.
   * @returns {Promise<boolean>} True if connection succeeded
   */
  async initClient() {
    // Check if aMule is enabled
    if (!this._clientConfig || !this._clientConfig.enabled) {
      this.log('ℹ️  aMule integration is disabled, skipping connection');
      return false;
    }

    // Prevent concurrent connection attempts
    if (this.connectionInProgress) {
      this.warn('⚠️  Connection attempt already in progress, skipping...');
      return false;
    }

    this.connectionInProgress = true;
    let newClient = null;

    try {
      // IMPORTANT: Always cleanup old client before creating a new one
      if (this.client) {
        this.log('🔄 Cleaning up old aMule client...');
        try {
          if (typeof this.client.disconnect === 'function') {
            // QueuedAmuleClient has disconnect() which internally calls close()
            await this.client.disconnect();
          }
        } catch (err) {
          // Ignore disconnect errors
          this.warn('⚠️  Error disconnecting old client:', logger.errorDetail(err));
        }
        this.client = null;
      }

      this.log(`🔌 Creating new aMule client (${this._clientConfig.host}:${this._clientConfig.port})...`);
      newClient = new QueuedAmuleClient(this._clientConfig.host, this._clientConfig.port, this._clientConfig.password, {
        requestTimeout: 60000, // 60s — large shared file lists (3000+) can take >30s for aMule to respond
        // We rebuild the client ourselves: getUpdate() state only resyncs on a
        // fresh connection. A library reconnect alongside ours would bring a
        // discarded client back as an extra EC connection per outage.
        autoReconnect: false,
        ...amuleSecurityOptions(this._clientConfig.security)
      });

      newClient.onError((err) => {
        this.error('❌ aMule client error:', logger.errorDetail(err));
        if (this.client === newClient) {
          this._dropClient(err, 10000);
        }
      });

      await newClient.connect();

      // Only set as active client if connection succeeded
      this.client = newClient;
      // Capabilities are advertised once, on the AUTH_OK reply, and hold for
      // the life of the connection - so snapshot them here rather than reaching
      // into the session on every check. Re-taken on each (re)connect, since a
      // daemon restarted onto a different build advertises a different set.
      this._serverCapabilities = new Set(newClient.session?.serverCapabilities || []);
      this.log(`🔌 aMule capabilities: ${[...this._serverCapabilities].join(', ') || '(none)'}`);
      this._clearConnectionError();

      this.log(`✅ Connected to aMule successfully (${describeAmuleSecurity(newClient.session)})`);

      // Notify listeners (e.g. qBittorrent API category sync)
      this._onConnectCallbacks.forEach(cb => cb());

      // Async: cache ED2K TCP and KAD UDP listen ports for footer display
      this.client.getConnectionPreferences().then(prefs => {
        this._tcpPort = prefs?.tcpPort || null;
        this._udpPort = prefs?.udpPort || null;
      }).catch(err => this.warn('⚠️  getConnectionPreferences failed:', err.message));

      // Start shared files auto-reload scheduler
      this.startSharedFilesReloadScheduler();

      // Stop reconnection attempts
      this.clearReconnect();

      return true;
    } catch (err) {
      this.error('❌ Failed to connect to aMule:', logger.errorDetail(err));
      const hint = amuleSecurityHint(err);
      if (hint) this.error(`❌ ${hint}`);
      this._setConnectionError(hint ? new Error(hint) : err);
      this.client = null;
      // TCP can succeed and auth fail (a daemon still starting, a bad
      // password). That socket is open, and nothing else will close it.
      if (newClient) {
        Promise.resolve(newClient.disconnect()).catch(() => {});
      }
      return false;
    } finally {
      this.connectionInProgress = false;
    }
  }

  // Start connection and auto-reconnect
  async startConnection() {
    // Don't start if not enabled
    if (!this._clientConfig || !this._clientConfig.enabled) {
      this.log('ℹ️  aMule integration is disabled, skipping connection');
      return;
    }

    const connected = await this.initClient();
    if (!connected) {
      this.scheduleReconnect(10000);
    }
  }

  // Check if client is connected
  isConnected() {
    return !!this.client;
  }

  // Search lock helpers
  //
  // The mutex itself (acquire/release/isSearchInProgress) lives in
  // BaseClientManager, shared by every searchable client. It doubles as the
  // UI's "search busy" signal: one holder, two transitions, no separate flag or
  // owner counting. The helpers below build a waiting / scoped acquire on top of
  // it for aMule's single ed2k search slot, where every path that starts a
  // search must hold it so the search box greys exactly when a search would be
  // refused.

  /**
   * Acquire the search lock, waiting for it rather than failing immediately.
   *
   * aMule keeps ONE ed2k search slot: every EC_OP_SEARCH_START clears the
   * previous result set, so a second search started before the first is read
   * back destroys those results. Until now the client library's monolithic
   * searchAndWaitResults() prevented that as a side effect of blocking the
   * whole EC queue for the duration of a search. Callers that drive the poll
   * loop themselves - which is the point, so the connection stays usable -
   * must take this lock instead.
   *
   * Polling rather than a queue on purpose: Torznab requests already queue in
   * order on their own lock, and web UI searches never wait, so the only waiter
   * here is the one Torznab request whose turn it is.
   *
   * @param {Object} [opts]
   * @param {number} [opts.timeoutMs] - Give up after this long
   * @param {number} [opts.pollMs] - How often to retry
   * @param {AbortSignal} [opts.signal] - Stop waiting when aborted
   * @returns {Promise<boolean>} False if the lock could not be taken in time
   * @throws {Error} AbortError when the signal fires first
   */
  async acquireSearchLockWaiting({ timeoutMs = 120000, pollMs = 250, signal } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (!this.acquireSearchLock()) {
      if (Date.now() >= deadline) return false;
      await abortableSleep(pollMs, signal);
    }
    return true;
  }

  /**
   * Run `fn` holding the search lock, releasing it however `fn` ends.
   * @param {Function} fn
   * @param {Object} [opts] - Passed to acquireSearchLockWaiting
   * @returns {Promise<*>} Whatever `fn` returns
   * @throws {Error} If the lock could not be acquired
   */
  async withSearchLock(fn, opts = {}) {
    if (!(await this.acquireSearchLockWaiting(opts))) {
      throw new Error('Timed out waiting for the aMule search lock');
    }
    try {
      return await fn();
    } finally {
      this.releaseSearchLock();
    }
  }


  // ============================================================================
  // SHARED FILES AUTO-RELOAD SCHEDULER
  // ============================================================================

  /**
   * Start the shared files auto-reload scheduler based on config
   * Called when aMule connects and when configuration changes
   */
  startSharedFilesReloadScheduler() {
    // Stop any existing scheduler first
    this.stopSharedFilesReloadScheduler();

    const intervalHours = this._clientConfig?.sharedFilesReloadIntervalHours ?? 0;

    // 0 means disabled
    if (!intervalHours || intervalHours <= 0) {
      this.log('ℹ️  Shared files auto-reload is disabled');
      return;
    }

    // Convert hours to milliseconds
    const intervalMs = intervalHours * 60 * 60 * 1000;

    this.log(`📂 Starting shared files auto-reload scheduler (every ${intervalHours} hour${intervalHours > 1 ? 's' : ''})`);

    this.sharedFilesReloadInterval = setInterval(async () => {
      await this.performSharedFilesReload();
    }, intervalMs);
  }

  /**
   * Stop the shared files auto-reload scheduler
   */
  stopSharedFilesReloadScheduler() {
    if (this.sharedFilesReloadInterval) {
      clearInterval(this.sharedFilesReloadInterval);
      this.sharedFilesReloadInterval = null;
      this.log('🛑 Stopped shared files auto-reload scheduler');
    }
  }

  /**
   * Perform the actual shared files reload
   */
  async performSharedFilesReload() {
    if (!this.client) {
      this.warn('⚠️  Cannot reload shared files: aMule client not connected');
      return;
    }

    try {
      // aMule owns the folder list now, so there is nothing to rewrite first -
      // a reload is just a rescan.
      if (await this.refreshSharedFilesIfUnwatched()) {
        this.log('✅ Shared files auto-reload completed');
      } else {
        this.log('ℹ️  Shared files auto-reload skipped: aMule watches its own folders');
      }
    } catch (err) {
      this.error('❌ Shared files auto-reload failed:', logger.errorDetail(err));
    }
  }

  /**
   * Reconfigure the scheduler (call when configuration changes)
   */
  reconfigureSharedFilesReloadScheduler() {
    // Only reconfigure if we're connected
    if (this.client) {
      this.startSharedFilesReloadScheduler();
    }
  }

  /**
   * Refresh the shared files list in aMule
   */
  async refreshSharedFiles() {
    if (!this.client) {
      throw new Error('aMule not connected');
    }
    await this.client.refreshSharedFiles();
  }

  /**
   * Does the core watch its own shared folders?
   *
   * aMule emits EC_TAG_DIRECTORIES_AUTO_RESCAN only while its directory
   * watcher is enabled, so absence covers both a user who turned it off and
   * a core too old to have one. Read on every call: aMule applies the
   * preference live, so a startup snapshot goes stale.
   * @returns {Promise<boolean>}
   */
  async isWatchingSharedDirs() {
    if (!this.client) return false;
    // Anything but a clear "yes" reads as "not watching": a redundant reload is
    // the cheaper error than a shared entry that never goes away. The queue
    // turns a failed call into null rather than throwing, but do not lean on
    // that - a throw has to land on the same side.
    let prefs = null;
    try {
      prefs = await this.client.getDirectoryPreferences();
    } catch (err) {
      this.warn('⚠️  Directory preferences read failed:', err.message);
    }
    if (!prefs) {
      this.warn('⚠️  Could not read directory preferences, assuming no watcher');
      return false;
    }
    return prefs.autoRescan === true;
  }

  /**
   * Rescan, unless aMule's own watcher already covers it.
   *
   * For automated callers only (after a delete or a move, and the scheduler).
   * The manual reload buttons call refreshSharedFiles() and always run.
   * @returns {Promise<boolean>} whether a reload was issued
   */
  async refreshSharedFilesIfUnwatched() {
    if (await this.isWatchingSharedDirs()) return false;
    await this.refreshSharedFiles();
    return true;
  }

  // ============================================================================
  // UNIFIED DATA FETCHING (same interface as all managers)
  // ============================================================================

  /**
   * Fetch and normalize all data from aMule.
   * Uses a single getUpdate() call for downloads, shared files, and uploading clients.
   * @param {Array} categories - Categories for normalizer (path-based derivation)
   * @returns {Promise<Object>} { downloads, sharedFiles, uploads }
   */
  async fetchData(categories = []) {
    if (!this.client) {
      return { downloads: [], sharedFiles: [] };
    }

    // EC_OP_GET_UPDATE is stateful on both sides — aMule's CValueMap only
    // diff-emits each field after it's been "sent" once. A timed-out response
    // still flips the server-side state to "delivered", permanently desyncing
    // us for any fields that changed in that cycle. A malformed/partial
    // response also triggers `_updateState` pruning in the library, collapsing
    // our cache to empty even though data exists on aMule's side. Either way,
    // the only clean recovery is a full reconnect so both sides' state reset.
    // DataFetchService reuses the last-known frame for the single failing
    // cycle so the UI doesn't flash empty during the reconnect window.
    const triggerReconnect = (err) => {
      this.error(`❌ getUpdate() failed: ${err.message} — reconnecting to resync state`);
      this._dropClient(err, 1000);
    };

    let updateData;
    try {
      updateData = await this.client.getUpdate();
      if (!updateData) {
        throw new Error('getUpdate() returned no data — aMule may be unresponsive');
      }
    } catch (err) {
      triggerReconnect(err);
      throw err;
    }

    // Desync detection: a 1→0 drop on the shared list normally means the user
    // deleted their last file — but it can also mean the lib's _updateState
    // got pruned by a partial response. We can't distinguish from the count
    // alone, so we match against the hashes we've recorded as "expected to
    // disappear" (set by deleteItem on every qBit-compat / WS / REST shared
    // delete). Anything missing that we *didn't* delete ourselves stays
    // suspicious and forces a reconnect.
    const sharedHashes = new Set(
      (updateData.sharedFiles || [])
        .map(f => (f.fileHash ? String(f.fileHash).toLowerCase() : null))
        .filter(Boolean)
    );
    // Reap expired pending deletions before matching.
    const now = Date.now();
    for (const [h, exp] of this._pendingSharedDeletions) {
      if (exp <= now) this._pendingSharedDeletions.delete(h);
    }
    // Disappeared = was in last frame, isn't in this one.
    const disappeared = [];
    for (const h of this._lastSharedHashes) {
      if (!sharedHashes.has(h)) disappeared.push(h);
    }
    // Each disappearance that matches a pending deletion is explained.
    const unexplained = disappeared.filter(h => !this._pendingSharedDeletions.has(h));
    // Drop pending entries we just observed disappear (their job is done).
    for (const h of disappeared) this._pendingSharedDeletions.delete(h);

    // Always update the previous-frame snapshot before potentially throwing,
    // so a one-shot reconnect can't grow into the 100+ failure loop from #49.
    this._lastSharedHashes = sharedHashes;
    this._lastSharedCount = sharedHashes.size;

    // Fire only on a full collapse (current = 0) with at least one unexplained
    // disappearance. Partial drops are treated as legitimate (user deleted some
    // via aMule's UI, etc.).
    if (sharedHashes.size === 0 && unexplained.length > 0) {
      const err = new Error(`shared files dropped ${disappeared.length}→0 (${unexplained.length} unexplained) — state desync detected`);
      triggerReconnect(err);
      throw err;
    }

    const rawDownloads = updateData?.downloads || [];
    const rawSharedFiles = updateData?.sharedFiles || [];
    const rawClients = updateData?.clients || [];

    // ── Normalize downloads ──────────────────────────────────────────────
    const categoryManager = require('../lib/CategoryManager');
    const resolveCategoryName = (catId) => categoryManager.getCategoryNameByClientCategoryId(this.instanceId, catId);
    const downloads = rawDownloads.map(d => normalizeAmuleDownload(d, resolveCategoryName));
    // aMule keeps finished downloads listed until cleared; deleteItem clears them.
    this._finishedEcidByHash = new Map(downloads
      .filter(d => d.isComplete && d.ecid != null && d.hash)
      .map(d => [String(d.hash).toLowerCase(), d.ecid]));

    // ── Derive uploading clients (for speed aggregation + peer embedding) ─
    // US_NONE = 8 — filter out clients that aren't uploading
    const uploadingClients = rawClients.filter(c =>
      c.uploadState !== undefined && c.uploadState !== 8 && c.ip
    );

    // ── Upload speed by file name, only for clients whose file ECID is not
    // a shared file. The rest is summed by ECID below, with the peers:
    // aMule's upload file name can differ from the shared file's name.
    const sharedEcids = new Set(rawSharedFiles.map(f => f.ecid).filter(e => e != null));
    const speedByFile = new Map();
    for (const client of uploadingClients) {
      if (sharedEcids.has(client.uploadFileEcid)) continue;
      const fileName = client.transferFileName || '';
      if (!fileName) continue;
      const speed = client.upSpeed || 0;
      if (speed > 0) {
        speedByFile.set(fileName, (speedByFile.get(fileName) || 0) + speed);
      }
    }

    // ── Normalize shared files (attach aggregated upload speed) ──────────
    const sharedFiles = rawSharedFiles.map(f => {
      const normalized = normalizeAmuleSharedFile(f, categories);
      return {
        ...normalized,
        uploadSpeed: speedByFile.get(normalized.name) || 0
      };
    });

    // ED2K chunk size — one "part" in aMule parlance. See aMule's
    // src/include/protocol/ed2k/Constants.h: `const uint64 PARTSIZE = 9728000ull;`
    const ED2K_PARTSIZE = 9728000;
    // Count set bits in a bit-packed buffer (LSB-first per byte, matching
    // aMule's BitVector layout — bit 0 of byte 0 is part 0, etc.).
    const countSetBits = (buf, totalParts) => {
      if (!buf || !buf.length) return 0;
      let count = 0;
      const limit = Math.min(totalParts, buf.length * 8);
      for (let i = 0; i < limit; i++) {
        if (buf[i >> 3] & (1 << (i & 7))) count++;
      }
      return count;
    };
    // Map a raw part count → 0–100 completion for a peer on a file of the
    // given size. Returns null when we don't have enough data to compute it.
    const computePeerPercent = (partsHeld, fileSize) => {
      if (partsHeld == null || !fileSize || fileSize <= 0) return null;
      const totalParts = Math.ceil(fileSize / ED2K_PARTSIZE);
      if (totalParts <= 0) return null;
      return Math.min(100, Math.round((partsHeld * 100) / totalParts));
    };
    // Resolve the numerator for a peer on a file of `fileSize`:
    //   - Download sources: aMule's `availableParts` is the canonical count.
    //   - Upload peers: `availableParts` is always 0 because aMule computes it
    //     from the download-side bitmap. Instead count set bits in the
    //     peer-reported `uploadPartStatus` bitmap (requires amule-ec-node
    //     df97f5e or later parsing EC_TAG_CLIENT_UPLOAD_PART_STATUS).
    const peerPartsHeld = (client, fileSize) => {
      if (client.uploadPartStatus && client.uploadPartStatus.length) {
        const totalParts = Math.ceil((fileSize || 0) / ED2K_PARTSIZE);
        return countSetBits(client.uploadPartStatus, totalParts);
      }
      return client.availableParts ?? null;
    };

    // ── Embed upload peers into their shared file objects ─────────────────
    // Link via ECID — mirrors download-source logic and avoids fragile name
    // matching (aMule emits the upload filename via GetPrintable() which can
    // diverge from the canonical KNOWNFILE name after mojibake correction).
    const sharedByEcid = new Map();
    for (const sf of sharedFiles) {
      if (sf.ecid != null) sharedByEcid.set(sf.ecid, sf);
    }
    for (const client of uploadingClients) {
      if (client.uploadFileEcid == null) continue;
      const sf = sharedByEcid.get(client.uploadFileEcid);
      if (!sf) continue;
      const normalized = normalizeAmuleUpload(client);
      normalized.completedPercent = computePeerPercent(peerPartsHeld(client, sf.size), sf.size);
      if (!sf.peers) sf.peers = [];
      sf.peers.push(normalized);
      sf.uploadSpeed += client.upSpeed || 0;
    }

    // ── Embed download sources into their download objects ────────────────
    // Link clients to downloads via requestFileEcid → download ecid
    const downloadsByEcid = new Map(rawDownloads.map((d, i) => [d.ecid, downloads[i]]));
    for (const client of rawClients) {
      if (!client.requestFileEcid || !client.ip) continue;
      const download = downloadsByEcid.get(client.requestFileEcid);
      if (!download) continue;
      const normalized = normalizeAmuleDownloadSource(client);
      normalized.completedPercent = computePeerPercent(peerPartsHeld(client, download.size), download.size);
      if (!download.peers) download.peers = [];
      download.peers.push(normalized);
    }

    // Stamp instanceId on all normalized items
    const instanceId = this.instanceId;
    downloads.forEach(d => { d.instanceId = instanceId; });
    sharedFiles.forEach(f => { f.instanceId = instanceId; });

    return { downloads, sharedFiles };
  }

  // ============================================================================
  // UNIFIED STATS & NETWORK STATUS (same interface as all managers)
  // ============================================================================

  /**
   * Get raw stats from aMule
   * @returns {Promise<Object>} Raw EC protocol stats
   */
  async getStats() {
    if (!this.client) {
      return {};
    }
    try {
      const stats = await this.client.getStats();
      return stats || {};
    } catch (err) {
      this.error('❌ Error fetching aMule stats:', logger.errorDetail(err));
      return {};
    }
  }

  /**
   * Extract normalized metrics from raw aMule stats
   * @param {Object} rawStats - Raw EC protocol stats
   * @returns {Object} { uploadSpeed, downloadSpeed, uploadTotal, downloadTotal }
   */
  extractMetrics(rawStats) {
    return {
      uploadSpeed: rawStats.EC_TAG_STATS_UL_SPEED || 0,
      downloadSpeed: rawStats.EC_TAG_STATS_DL_SPEED || 0,
      uploadTotal: rawStats.EC_TAG_STATS_TOTAL_SENT_BYTES || 0,
      downloadTotal: rawStats.EC_TAG_STATS_TOTAL_RECEIVED_BYTES || 0
    };
  }

  /**
   * Compute network status from raw aMule stats
   * @param {Object} rawStats - Raw EC protocol stats
   * @returns {Object} { ed2k: { status, text, connected, serverName, serverPing }, kad: { status, text, connected } }
   */
  getNetworkStatus(rawStats) {
    // ED2K status
    const connState = rawStats.EC_TAG_CONNSTATE || {};
    const server = connState.EC_TAG_SERVER || {};
    const ed2kConnected = server?.EC_TAG_SERVER_PING > 0;
    const clientId = connState.EC_TAG_CLIENT_ID;
    const isHighId = clientId && clientId > 16777216;

    const ed2k = ed2kConnected
      ? { status: isHighId ? 'green' : 'yellow', text: isHighId ? 'High ID' : 'Low ID',
          connected: true, serverName: server.EC_TAG_SERVER_NAME || null, serverPing: server.EC_TAG_SERVER_PING || null, serverAddress: server._value || null, listenPort: this._tcpPort }
      : { status: 'red', text: 'Disconnected', connected: false, serverName: null, serverPing: null, serverAddress: null, listenPort: this._tcpPort };

    // KAD status. Two distinct firewall checks:
    //   - UDP firewall: exposed as a dedicated EC_TAG_STATS_KAD_FIREWALLED_UDP tag
    //   - TCP firewall (= Kademlia::CKademlia::IsFirewalled() — what aMule's GUI shows
    //     as "Firewalled"): packed as bit 0x08 of the EC_TAG_CONNSTATE value bitfield.
    //     Reference: ECSpecialCoreTags.cpp CEC_ConnState_Tag constructor in upstream
    //     aMule. Bits: 0x01 connED2K · 0x02 connecting · 0x04 connKad ·
    //     0x08 firewalled · 0x10 running.
    // Surface both individually so the footer tooltip can show per-port status;
    // headline flips to "Firewalled" if *either* is firewalled.
    const kadFirewalledUdpValue = rawStats.EC_TAG_STATS_KAD_FIREWALLED_UDP;
    const kadConnected = kadFirewalledUdpValue !== undefined && kadFirewalledUdpValue !== null;
    const kadFirewalledUdp = kadFirewalledUdpValue === 1;
    const kadFirewalledTcp = ((connState._value || 0) & 0x08) !== 0;
    const kadFirewalled = kadFirewalledUdp || kadFirewalledTcp;

    const kad = kadConnected
      ? {
          status: kadFirewalled ? 'yellow' : 'green',
          text: kadFirewalled ? 'Firewalled' : 'OK',
          connected: true,
          listenPort: this._udpPort,
          tcpPort: this._tcpPort,
          firewalledUdp: kadFirewalledUdp,
          firewalledTcp: kadFirewalledTcp
        }
      : {
          status: 'red',
          text: 'Disconnected',
          connected: false,
          listenPort: this._udpPort,
          tcpPort: this._tcpPort,
          firewalledUdp: false,
          firewalledTcp: false
        };

    return { ed2k, kad };
  }

  /**
   * Extract normalized history metadata from a raw aMule download or shared file item
   * @param {Object} item - Raw aMule download/shared file data
   * @returns {Object} Normalized metadata for history DB
   */
  extractHistoryMetadata(item) {
    // Single-file, source-based shape shared with Rucio; aMule's uploaded total
    // lives on transferredTotal/transferred.
    return this.sourceBasedHistoryMetadata(item, item.transferredTotal || item.transferred || 0);
  }

  // ============================================================================
  // UNIFIED DOWNLOAD CONTROL (same interface as all managers)
  // ============================================================================

  /**
   * Pause a download
   * @param {string} hash - File hash
   */
  async pause(hash) {
    if (!this.client) {
      throw new Error('aMule not connected');
    }
    return await this.client.pauseDownload(hash);
  }

  /**
   * Resume a download
   * @param {string} hash - File hash
   */
  async resume(hash) {
    if (!this.client) {
      throw new Error('aMule not connected');
    }
    return await this.client.resumeDownload(hash);
  }

  /**
   * Hard stop a download (aMule: same as pause, no separate hard-stop concept)
   * @param {string} hash - File hash
   */
  async stop(hash) {
    return await this.pause(hash);
  }

  /**
   * Rename a file (download or shared)
   * @param {string} hash - File hash
   * @param {string} newName - New file name
   * @returns {Object} { success, error? }
   */
  async renameFile(hash, newName) {
    if (!this.client) {
      throw new Error('aMule not connected');
    }
    return await this.client.renameFile(hash, newName);
  }

  /**
   * Set rating and comment on a shared file.
   * aMule's EC handler writes both fields together — missing tags are treated
   * as "clear". Callers must supply current values for any field to preserve.
   * @param {string} hash - File hash
   * @param {string} comment - Comment text (empty string clears)
   * @param {number} rating - Rating 0–5 (0 = not rated)
   * @returns {Promise<{success: boolean}>}
   */
  async setFileRatingComment(hash, comment, rating) {
    if (!this.client) {
      throw new Error('aMule not connected');
    }
    const success = await this.client.setFileRatingComment(hash, comment, rating);
    return { success };
  }

  /**
   * Update download directory (no-op for aMule — directory managed via categories)
   * @param {string} _hash - File hash (unused)
   * @param {string} _path - New directory path (unused)
   */
  async updateDirectory(_hash, _path) {
    // aMule manages directories automatically via categories
  }

  // ============================================================================
  // DOWNLOAD OPERATIONS
  // ============================================================================

  /**
   * Download a search result by hash
   * @param {string} fileHash - File hash
   * @param {number} categoryId - aMule category ID (0 = default)
   * @param {string|null} username - Username for history tracking
   * @param {Function|null} fileInfoCallback - async (hash) => { filename, size } for history
   * @returns {Promise<boolean>} Success
   */
  async addSearchResult(fileHash, categoryId = 0, username = null, fileInfoCallback = null) {
    if (!this.client) {
      throw new Error('aMule not connected');
    }

    const success = await this.client.downloadSearchResult(fileHash, categoryId);

    // Track in history
    if (success) {
      let filename = 'Unknown';
      let size = null;
      if (fileInfoCallback) {
        try {
          const info = await fileInfoCallback(fileHash);
          filename = info?.filename || 'Unknown';
          size = info?.size || null;
        } catch { /* use defaults */ }
      }
      const categoryName = this._resolveCategoryName(categoryId);
      this.trackDownload(fileHash, filename, size, username, categoryName);
    }

    return success;
  }

  /**
   * Add an ED2K link
   * @param {string} link - ED2K link
   * @param {number} categoryId - aMule category ID (0 = default)
   * @param {string|null} username - Username for history tracking
   * @returns {Promise<boolean>} Success
   */
  async addLink(link, categoryId = 0, username = null) {
    if (!this.client) {
      throw new Error('aMule not connected');
    }

    const success = await this.client.addEd2kLink(link, categoryId);

    // Track in history
    if (success) {
      const parsed = parseEd2kLink(link);
      const categoryName = this._resolveCategoryName(categoryId);
      this.trackDownload(
        parsed.hash, parsed.filename || 'Unknown', parsed.size, username, categoryName
      );
    }

    return success;
  }

  /**
   * Cancel/remove an active download
   * @param {string} fileHash - File hash
   * @returns {Promise<boolean>} Success
   */
  async cancelDownload(fileHash) {
    if (!this.client) {
      throw new Error('aMule not connected');
    }

    const success = await this.client.cancelDownload(fileHash);
    this.trackDeletion(fileHash);
    return success;
  }

  /**
   * Delete an item (active download or shared file)
   * For active downloads: cancels via EC protocol (aMule cleans up .part temp file)
   * For shared files: returns path for caller to delete from disk (no client interaction needed)
   * @param {string} hash - File hash
   * @param {Object} options - { deleteFiles, isShared, filePath }
   * @returns {Promise<Object>} { success, pathsToDelete?, error? }
   */
  async deleteItem(hash, { deleteFiles, isShared, filePath } = {}) {
    if (isShared) {
      // Shared file deletion — filesystem operation only, no client connection needed
      if (!deleteFiles) {
        return { success: false, error: 'Shared files can only be removed by deleting the file' };
      }
      if (!filePath) {
        return { success: false, error: 'File path required for shared file deletion' };
      }
      this.trackDeletion(hash);
      this.markSharedDeletion(hash);  // suppress upcoming desync false-positive on this hash
      // Otherwise the finished entry stays listed after its file is gone.
      const ecid = this._finishedEcidByHash?.get(String(hash).toLowerCase());
      if (ecid != null && this.client) {
        await this.client.clearCompleted([ecid]).catch(err =>
          this.warn(`⚠️ Could not clear the finished entry of ${hash}: ${err.message}`));
      }
      return { success: true, pathsToDelete: [filePath] };
    }

    // Active download — cancelDownload handles .part cleanup + history tracking
    const result = await this.cancelDownload(hash);
    return result
      ? { success: true, pathsToDelete: [] }
      : { success: false, error: 'aMule rejected the cancel request' };
  }

  /**
   * Set category for a download (unified interface)
   * Resolves category name to aMule's internal amuleId, creating if needed.
   * @param {string} hash - File hash
   * @param {Object} options - { categoryName }
   * @returns {Promise<Object>} { success, error? }
   */
  async setCategoryOrLabel(hash, { categoryName } = {}) {
    if (!this.client) {
      throw new Error('aMule not connected');
    }
    const amuleId = await this.ensureCategoryId(categoryName);
    if (amuleId === null) {
      return { success: false, error: 'Could not resolve aMule category ID' };
    }
    const success = await this.client.setFileCategory(hash, amuleId);
    return success
      ? { success: true }
      : { success: false, error: 'aMule rejected the category change' };
  }

  /**
   * Resolve category name to aMule category ID, creating in aMule if needed.
   * Uses this manager's own client connection (no registry lookup).
   * @param {string} categoryName - Category name
   * @returns {Promise<number|null>} amuleId or null on failure
   */
  async ensureCategoryId(categoryName) {
    const categoryManager = require('../lib/CategoryManager');
    const { hexColorToAmule } = require('../lib/CategoryManager');
    const category = categoryManager.getByName(categoryName);
    if (!category) {
      throw new Error(`Category "${categoryName}" not found`);
    }

    if (!this.client) return null;

    // Re-check before setFileCategory: #1228 bounds-checks the update path only.
    // CPartFile::SetCategory guards with a bare wxASSERT, and a bad value is
    // persisted to the .met and later indexed on the file-completion path.
    const existingId = category.clientCategoryIds?.[this.instanceId];
    if (existingId != null) {
      const resolved = await this._resolveCategorySlot({ id: existingId, lookupName: category.name });
      if (resolved.ok) {
        if (resolved.id !== existingId) {
          categoryManager.linkClientCategoryId(category.name, this.instanceId, resolved.id);
          await categoryManager.save();
        }
        return resolved.id;
      }
      // Stale beyond repair — fall through and re-create/re-link below.
      this.warn(`⚠️ Cached aMule ID ${existingId} for category "${category.name}" is stale: ${resolved.reason}`);
    }

    try {
      const result = await this.ensureCategoryExists({
        name: category.name, path: category.path || '',
        comment: category.comment || '',
        color: hexColorToAmule(category.color), priority: category.priority || 0
      });
      if (result?.clientCategoryId != null) {
        categoryManager.linkClientCategoryId(category.name, this.instanceId, result.clientCategoryId);
        await categoryManager.save();
        return result.clientCategoryId;
      }
    } catch (err) {
      this.warn(`⚠️ Failed to ensure aMule category "${categoryName}": ${err.message}`);
    }
    return null;
  }

  // ============================================================================
  // CATEGORY ID RESOLUTION
  //
  // An aMule category ID is its index in `m_CatList`: deleting one shifts every
  // higher ID down, so a cached ID can point at the wrong category or past the
  // end. Names are unique on both sides — name is the identity, ID only a hint.
  // ============================================================================

  /**
   * Drop the memoized category list. Called by every mutation on this manager.
   * @private
   */
  _invalidateCategorySlotCache() {
    this._categorySlotCache = null;
  }

  /**
   * Category list for slot resolution, briefly memoized so a batch change
   * costs one EC round trip rather than one per item. Mutations drop it.
   * @returns {Promise<Array|null>}
   * @private
   */
  async _getCategoriesForResolve(maxAgeMs = 2000) {
    const cached = this._categorySlotCache;
    if (cached && Date.now() - cached.at < maxAgeMs) return cached.categories;
    const categories = await this.getCategories();
    if (categories) this._categorySlotCache = { at: Date.now(), categories };
    return categories;
  }

  /**
   * Resolve which aMule slot a write should target: name is the identity,
   * the cached ID only a fallback hint.
   * @param {Object} opts - { id, lookupName }
   * @returns {Promise<Object>} { ok: true, id } or { ok: false, reason }
   * @private
   */
  async _resolveCategorySlot({ id, lookupName }) {
    let amuleCategories;
    try {
      amuleCategories = await this._getCategoriesForResolve();
    } catch (err) {
      return { ok: false, reason: `could not read aMule categories: ${err.message}` };
    }
    if (!amuleCategories) return { ok: false, reason: 'aMule returned no category list' };

    // Name is authoritative.
    if (lookupName) {
      const byName = amuleCategories.find(c => c.title === lookupName);
      if (byName && byName.id != null) {
        if (id != null && byName.id !== id) {
          this.log(`🔗 Category "${lookupName}" moved in aMule: cached ID ${id} → ${byName.id}`);
        }
        return { ok: true, id: byName.id };
      }
    }

    // No name match: the cached ID is usable only if it exists and isn't now
    // owned by another category we manage — writing would rename a bystander.
    if (id == null) return { ok: false, reason: `no category named "${lookupName}" in aMule and no cached ID` };
    const bySlot = amuleCategories.find(c => c.id === id);
    if (!bySlot) {
      return { ok: false, reason: `stale aMule category ID ${id} (aMule has ${amuleCategories.length} categories)` };
    }

    const categoryManager = require('../lib/CategoryManager');
    if (bySlot.title !== lookupName && categoryManager.getByName(bySlot.title)) {
      return { ok: false, reason: `cached ID ${id} now belongs to category "${bySlot.title}"` };
    }
    return { ok: true, id };
  }

  /**
   * Re-resolve this instance's cached category IDs by name; drop dead ones.
   * Call after anything that shifts aMule's indices (notably a delete).
   * @returns {Promise<void>}
   */
  async refreshCategoryIds() {
    if (!this.client) return;
    const categoryManager = require('../lib/CategoryManager');

    let amuleCategories;
    try {
      this._invalidateCategorySlotCache();
      amuleCategories = await this.getCategories();
    } catch (err) {
      this.warn(`⚠️ Could not refresh aMule category IDs: ${err.message}`);
      return;
    }
    if (!amuleCategories) return;

    const idByTitle = new Map(amuleCategories.filter(c => c.id != null).map(c => [c.title, c.id]));
    let relinked = 0, dropped = 0;

    for (const [name, cat] of categoryManager.getCategoriesSnapshot().entries()) {
      const cached = cat.clientCategoryIds?.[this.instanceId];
      if (cached == null) continue;
      // "Default" is pinned to aMule's built-in slot 0 regardless of its title.
      const fresh = name === 'Default' ? 0 : idByTitle.get(name);

      if (fresh == null) {
        delete cat.clientCategoryIds[this.instanceId];
        dropped++;
        this.log(`🔗 Dropped stale aMule ID ${cached} for category "${name}" (no longer in aMule)`);
      } else if (fresh !== cached) {
        cat.clientCategoryIds[this.instanceId] = fresh;
        relinked++;
        this.log(`🔗 Re-linked category "${name}": aMule ID ${cached} → ${fresh}`);
      }
    }

    if (relinked > 0 || dropped > 0) {
      await categoryManager.save();
      this.log(`📊 Refreshed aMule category IDs: ${relinked} re-linked, ${dropped} dropped`);
    }
  }

  // ============================================================================
  // CATEGORY CRUD (options-object pattern)
  // ============================================================================

  /**
   * Get categories from aMule
   * @returns {Promise<Array|null>} Array of { id, title, path, comment, color, priority }, or null if not connected
   */
  async getCategories() {
    if (!this.client) return null;
    return await this.client.getCategories();
  }

  /**
   * Create a category in aMule
   * @param {Object} opts - { name, path, comment, color, priority }
   * @returns {Promise<Object>} { success, categoryId }
   */
  async createCategory({ name, path = '', comment = '', color = 0xCCCCCC, priority = 0 } = {}) {
    if (!this.client) throw new Error('aMule not connected');
    this._invalidateCategorySlotCache();
    const result = await this.client.createCategory(name, path, comment, color, priority);
    // aMule EC protocol returns EC_OP_NOOP with no ID — discover it via re-fetch
    if (result.success && result.categoryId == null) {
      const cats = await this.getCategories();
      const created = cats?.find(c => c.title === name);
      if (created?.id != null) result.categoryId = created.id;
    }
    return result;
  }

  /**
   * Edit/update a category in aMule with read-back verification.
   * @param {Object} opts - { id, name, path, defaultPath, comment, color, priority }
   * @returns {Promise<Object>} { success, verified, mismatches }
   */
  async editCategory({ id, name, lookupName, path = '', defaultPath = '', comment = '', color = 0xCCCCCC, priority = 0 } = {}) {
    if (!this.client) throw new Error('aMule not connected');

    // Never write to a cached ID — re-resolve the slot first.
    const resolved = await this._resolveCategorySlot({ id, lookupName: lookupName || name });
    if (!resolved.ok) {
      this.warn(`⚠️ Refusing to update category "${name}" in aMule: ${resolved.reason}`);
      return { success: false, verified: false, mismatches: [resolved.reason] };
    }
    const targetId = resolved.id;

    // aMule doesn't accept empty path — use default directory
    const effectivePath = path || defaultPath || '';

    try {
      this._invalidateCategorySlotCache();
      const result = await this.client.updateCategory(targetId, name, effectivePath, comment, color, priority);
      const daemonMsg = result.message ? ` — aMule said: "${result.message}"` : '';

      if (result.reason === CATEGORY_REASON.NO_SUCH_CATEGORY) {
        // Nothing was applied; our cached IDs are stale.
        this.warn(`⚠️ aMule rejected the update of category "${name}" (ID: ${targetId})${daemonMsg}`);
        await this.refreshCategoryIds();
        return { success: false, verified: false, mismatches: [result.message || 'aMule: no such category'] };
      }
      if (!result.success) {
        this.warn(`⚠️ aMule refused the update of category "${name}" (ID: ${targetId})${daemonMsg}`);
        return { success: false, verified: false, mismatches: [result.message || 'aMule refused the category update'] };
      }
      if (result.reason === CATEGORY_REASON.PATH_REJECTED) {
        // Title/comment/colour/priority were applied; aMule could not create the
        // directory and kept its own (#1213).
        this.warn(`⚠️ aMule refused path "${effectivePath}" for category "${name}", kept "${result.keptPath || '(unknown)'}"${daemonMsg}`);
      } else {
        this.log(`📤 Updated category "${name}" in aMule (ID: ${targetId}, path: "${effectivePath}")`);
      }

      // Verify by reading back
      const amuleCategories = await this.getCategories();
      const savedCat = amuleCategories?.find(c => c.id === targetId);

      if (!savedCat) {
        this.warn(`⚠️ Verify: Category with ID ${targetId} not found after update`);
        await this.refreshCategoryIds();
        return { success: false, verified: false, mismatches: ['Category not found after update'] };
      }
      const mismatches = [];
      if (savedCat.title !== name) mismatches.push(`title: expected "${name}", got "${savedCat.title}"`);
      if ((savedCat.path || '') !== effectivePath) mismatches.push(`path: expected "${effectivePath}", got "${savedCat.path || ''}"`);
      if ((savedCat.comment || '') !== comment) mismatches.push(`comment: expected "${comment}", got "${savedCat.comment || ''}"`);
      if ((savedCat.color ?? 0xCCCCCC) !== color) mismatches.push(`color: expected ${color.toString(16)}, got ${(savedCat.color ?? 0xCCCCCC).toString(16)}`);
      if ((savedCat.priority ?? 0) !== priority) mismatches.push(`priority: expected ${priority}, got ${savedCat.priority ?? 0}`);

      if (mismatches.length > 0) {
        // A path mismatch after PATH_REJECTED is expected, not a discrepancy.
        const onlyExpectedPath = result.reason === CATEGORY_REASON.PATH_REJECTED
          && mismatches.every(m => m.startsWith('path:'));
        if (!onlyExpectedPath) {
          this.warn(`⚠️ Verify: Category "${name}" mismatches: ${mismatches.join(', ')}`);
        }
        return { success: true, verified: false, mismatches, pathRejected: result.reason === CATEGORY_REASON.PATH_REJECTED };
      }

      this.log(`✅ Verify: Category "${name}" saved correctly in aMule`);
      return { success: true, verified: true, mismatches: [] };
    } catch (err) {
      this.warn(`⚠️ Failed to update category in aMule: ${err.message}`);
      return { success: false, verified: false, mismatches: [err.message] };
    }
  }

  /**
   * Delete a category from aMule
   * @param {Object} opts - { id }
   */
  async deleteCategory({ id, name } = {}) {
    if (!this.client) throw new Error('aMule not connected');

    // Resolve by name — a stale ID would delete a different category outright.
    const resolved = await this._resolveCategorySlot({ id, lookupName: name });
    if (!resolved.ok) {
      this.log(`ℹ️  Nothing to delete in aMule for category "${name}": ${resolved.reason}`);
      return;
    }
    const result = await this.client.deleteCategory(resolved.id);
    if (!result.success) {
      // Unreachable until amule-org/amule#1231 lands — the handler answers
      // EC_OP_NOOP for every delete, including ones it discards.
      const why = result.message || result.reason || 'unknown reason';
      this.warn(`⚠️ aMule refused to delete category "${name}" (ID: ${resolved.id}): ${why}`);
    }
    // CategoryManager.delete() re-resolves across clients afterwards.
    this._invalidateCategorySlotCache();
  }

  /**
   * Rename a category in aMule — delegates to editCategory with new title.
   * @param {Object} opts - { id, newName, path, defaultPath, comment, color, priority }
   * @returns {Promise<Object>} { success, verified, mismatches }
   */
  async renameCategory({ id, oldName, newName, path = '', defaultPath = '', comment = '', color = 0xCCCCCC, priority = 0 } = {}) {
    // lookupName is the *current* title in aMule — newName isn't there yet.
    return await this.editCategory({ id, name: newName, lookupName: oldName, path, defaultPath, comment, color, priority });
  }

  /**
   * Ensure a category exists in aMule (find existing by name or create).
   * @param {Object} opts - { name, path, color, comment, priority }
   * @returns {Promise<Object>} { clientCategoryId } or { clientCategoryId: null } on failure
   */
  async ensureCategoryExists({ name, path = '', color = 0xCCCCCC, comment = '', priority = 0 } = {}) {
    if (!this.client) throw new Error('aMule not connected');

    try {
      const amuleCategories = await this.getCategories();
      const existing = amuleCategories?.find(c => c.title === name);

      if (existing && existing.id != null) {
        this.log(`🔗 Linked to existing aMule category "${name}" (ID: ${existing.id})`);
        return { clientCategoryId: existing.id };
      }

      const result = await this.createCategory({ name, path, comment, color, priority });
      if (result.success && result.categoryId != null) {
        this.log(`📤 Created category "${name}" in aMule (ID: ${result.categoryId})`);
        return { clientCategoryId: result.categoryId };
      }
      if (result.success) {
        this.warn(`⚠️ Category "${name}" created in aMule but ID not found`);
      }
    } catch (err) {
      this.warn(`⚠️ Failed to ensure category in aMule: ${err.message}`);
    }
    return { clientCategoryId: null };
  }

  /**
   * Ensure multiple categories exist in aMule (batch-aware: fetches existing list once).
   * @param {Array<Object>} categories - Array of { name, path, color, comment, priority }
   * @returns {Promise<Array<Object>>} Results per created/linked category: [{ name, clientCategoryId }]
   */
  async ensureCategoriesBatch(categories) {
    if (!this.client || !categories?.length) return [];

    const results = [];
    try {
      const amuleCategories = await this.getCategories();
      const existingByName = new Map((amuleCategories || []).map(c => [c.title, c]));

      for (const cat of categories) {
        const existing = existingByName.get(cat.name);
        if (existing && existing.id != null) {
          results.push({ name: cat.name, clientCategoryId: existing.id });
          continue;
        }

        try {
          const result = await this.createCategory(cat);
          if (result.success && result.categoryId != null) {
            results.push({ name: cat.name, clientCategoryId: result.categoryId });
            this.log(`📤 Propagated category "${cat.name}" to aMule (ID: ${result.categoryId})`);
          }
        } catch (err) {
          this.warn(`⚠️ Failed to propagate "${cat.name}" to aMule: ${err.message}`);
        }
      }
    } catch (err) {
      this.warn(`⚠️ Failed to fetch aMule categories for batch propagation: ${err.message}`);
    }
    return results;
  }

  // ============================================================================
  // EC PROTOCOL WRAPPERS (thin pass-through to this.client)
  // ============================================================================

  /**
   * Run a search and wait for results
   * @param {string} query - Search query, normalised to NFC before it is sent
   * @param {string} type - Search type (e.g. 'global')
   * @param {string} extension - File extension filter
   * @param {Object} [options] - Passed to the client, e.g. { groupByHash }
   * @returns {Promise<Object>} { results, resultsLength }
   */
  async search(query, type, extension, options = {}) {
    if (!this.client) throw new Error('aMule not connected');

    // A typed query is sent as typed, bar the two rewrites the user cannot see:
    // NFC, because a decomposed accent looks identical but matches nothing, and
    // on Kad the keyword promotion, which only picks the node to ask (#96).
    const composed = normaliseQueryForm(query);
    if (composed !== query) {
      this.log(`Search query composed to NFC: "${query}" -> "${composed}"`);
    }
    // Debug: the reorder changes no result, and reading it as one alarms users.
    const sent = type === 'kad'
      ? adaptQueryForKad(composed, { stem: false, log: m => this.debug(m) })
      : composed;

    return await this.client.searchAndWaitResults(sent, type, extension, { ...SEARCH_DEFAULTS, ...options });
  }

  // ============================================================================
  // SHARED FOLDERS (amule-org/amule#530)
  // ============================================================================

  /**
   * Whether this daemon can have its shared folders configured over EC.
   * Cores predating #530 do not advertise it, and must never be sent the
   * opcode: it reaches the tail of ProcessRequest2, which hits wxFAIL and
   * aborts a debug build.
   * @returns {boolean}
   */
  supportsSharedDirsConfig() {
    return this.hasServerCapability('EC_TAG_CAN_SHAREDDIRS_CONFIG');
  }

  /**
   * Whether the connected daemon advertised a capability at authentication.
   * Reads the connect-time snapshot: stable for the connection, and cheap
   * enough to call from a render path. Returns false when disconnected.
   * @param {string} tagName - e.g. "EC_TAG_CAN_SHAREDDIRS_CONFIG"
   * @returns {boolean}
   */
  hasServerCapability(tagName) {
    return !!this.client && this._serverCapabilities.has(tagName);
  }

  /**
   * Shared folders as aMule holds them.
   * @returns {Promise<Array<{path: string, recursive: boolean}>>}
   */
  async getSharedDirs() {
    if (!this.client) throw new Error('aMule not connected');
    // Guard here, outside the request queue: QueuedAmuleClient catches every
    // error and resolves null, so the library's own refusal would be swallowed
    // and read as an empty folder list.
    if (!this.supportsSharedDirsConfig()) {
      throw new Error('This aMule build cannot report its shared folders over EC');
    }
    const dirs = await this.client.getSharedDirs();
    if (!Array.isArray(dirs)) {
      throw new Error('aMule did not return a shared folder list');
    }
    return dirs;
  }

  /**
   * Replace the shared-folder configuration. aMule has no add or remove, so
   * this is always the complete list, and an empty one shares nothing.
   * @param {Array<{path: string, recursive: boolean}>} dirs
   * @returns {Promise<Object>} { success, rejected: [{ path, error }] }
   */
  async setSharedDirs(dirs) {
    if (!this.client) throw new Error('aMule not connected');
    if (!this.supportsSharedDirsConfig()) {
      throw new Error('This aMule build cannot be sent a shared folder list over EC');
    }
    const result = await this.client.setSharedDirs(dirs);
    // A null here means the queue caught something - a dropped connection, or
    // the library refusing because the daemon changed under a reconnect. It
    // must not be read as "applied with nothing rejected".
    if (!result || typeof result !== 'object') {
      throw new Error('aMule did not confirm the shared folder update');
    }
    return result;
  }

  /**
   * Get cached search results
   * @returns {Promise<Object>} { results }
   */
  async getSearchResults(options = {}) {
    if (!this.client) throw new Error('aMule not connected');
    return await this.client.getSearchResults({ ...SEARCH_DEFAULTS, ...options });
  }

  /**
   * Get the ED2K server list
   * @returns {Promise<Array>} Array of server objects
   */
  async getServerList() {
    if (!this.client) throw new Error('aMule not connected');
    return await this.client.getServerList();
  }

  /**
   * Connect to an ED2K server
   * @param {string} ip - Server IP
   * @param {number} port - Server port
   * @returns {Promise<boolean>} Success
   */
  async connectServer(ip, port) {
    if (!this.client) throw new Error('aMule not connected');
    return await this.client.connectServer(ip, port);
  }

  /**
   * Disconnect from an ED2K server
   * @param {string} ip - Server IP
   * @param {number} port - Server port
   * @returns {Promise<boolean>} Success
   */
  async disconnectServer(ip, port) {
    if (!this.client) throw new Error('aMule not connected');
    return await this.client.disconnectServer(ip, port);
  }

  /**
   * Remove an ED2K server
   * @param {string} ip - Server IP
   * @param {number} port - Server port
   * @returns {Promise<boolean>} Success
   */
  async removeServer(ip, port) {
    if (!this.client) throw new Error('aMule not connected');
    return await this.client.removeServer(ip, port);
  }

  /**
   * Get the aMule statistics tree
   * @returns {Promise<Object>} Stats tree data
   */
  async getStatsTree() {
    if (!this.client) throw new Error('aMule not connected');
    return await this.client.getStatsTree();
  }

  /**
   * Get ED2K server info text
   * @returns {Promise<string>} Server info
   */
  async getServerInfo() {
    if (!this.client) throw new Error('aMule not connected');
    return await this.client.getServerInfo();
  }

  /**
   * Get aMule log
   * @returns {Promise<string>} Log text
   */
  async getLog() {
    if (!this.client) throw new Error('aMule not connected');
    return await this.client.getLog();
  }

  /**
   * Resolve aMule category ID to category name for history tracking
   * @param {number} categoryId - aMule category ID
   * @returns {string|null} Category name or null
   * @private
   */
  _resolveCategoryName(categoryId) {
    if (categoryId <= 0) return null;
    try {
      // Lazy require to avoid circular dependency (CategoryManager requires amuleManager)
      return require('../lib/CategoryManager').getCategoryNameByClientCategoryId(this.instanceId, categoryId);
    } catch {
      return null;
    }
  }

  /**
   * Perform category sync when this aMule instance connects.
   * Imports aMule categories into app, pushes app categories to aMule,
   * and pushes app-wins updates back to aMule.
   * @param {Object} categoryManager - CategoryManager instance
   * @param {Object} deps - { qbittorrentAPI }
   */
  async onConnectSync(categoryManager, { qbittorrentAPI } = {}) {
    // Sync qBittorrent categories first (so aMule import sees them)
    if (qbittorrentAPI?.handler?.syncCategories) {
      try {
        await qbittorrentAPI.handler.syncCategories();
      } catch (err) {
        this.warn(`⚠️ Failed to sync qBittorrent categories on connect: ${err.message}`);
      }
    }

    const amuleCategories = await this.getCategories();
    if (!amuleCategories) return;

    const { amuleColorToHex, hexColorToAmule } = require('../lib/CategoryManager');

    // Set default path from aMule's Default category (id 0)
    const defaultCat = amuleCategories.find(c => c.id === 0);
    if (defaultCat?.path) {
      categoryManager.setClientDefaultPath(this.instanceId, defaultCat.path);
    }

    const snapshot = categoryManager.getCategoriesSnapshot();
    let imported = 0, updated = 0, linked = 0;
    const toUpdateInAmule = [];

    // Phase 1: Compare aMule categories against app state
    for (const amuleCat of amuleCategories) {
      const amuleId = amuleCat.id;
      const amuleTitle = amuleCat.title || 'Untitled';

      // aMule ID 0 is always the built-in default — map to our "Default" regardless of aMule's name
      if (amuleId === 0) {
        const existingLink = snapshot.getByClientCategoryId(this.instanceId, 0);
        if (!existingLink || existingLink.name === 'Default') {
          // Not linked yet, or already correct
          if (!existingLink) {
            categoryManager.linkClientCategoryId('Default', this.instanceId, 0);
            linked++;
          }
        } else {
          // Linked to wrong category (e.g., "all" from old sync) — migrate to "Default"
          this.log(`🔄 Migrating aMule default category link from "${existingLink.name}" to "Default"`);
          delete existingLink.clientCategoryIds[this.instanceId];
          categoryManager.linkClientCategoryId('Default', this.instanceId, 0);
          linked++;
        }
        continue;
      }

      // Name first — trusting the shifted ID is what made drift survive a reconnect.
      let appCat = snapshot.getByName(amuleTitle);
      // "Default" is pinned to slot 0 above — never re-link it by title.
      if (appCat && appCat.name !== 'Default') {
        if (this.isCategorySyncOut()) categoryManager.addSource(amuleTitle, this.instanceId);
        if (appCat.clientCategoryIds?.[this.instanceId] !== amuleId) {
          categoryManager.linkClientCategoryId(amuleTitle, this.instanceId, amuleId);
          linked++;
        }
      }
      if (!appCat) appCat = snapshot.getByClientCategoryId(this.instanceId, amuleId);

      if (appCat) {
        // Category exists — check if params differ (app wins)
        const appColor = hexColorToAmule(appCat.color);
        const amuleColor = amuleCat.color ?? 0xCCCCCC;
        const amuleDefaultPath = categoryManager.getClientDefaultPath(this.instanceId) || '';
        const appEffectivePath = appCat.path || amuleDefaultPath;
        const amulePath = amuleCat.path || '';

        const diffs = [];
        if (appCat.name !== amuleTitle) diffs.push(`title: "${amuleTitle}" → "${appCat.name}"`);
        if (appColor !== amuleColor) diffs.push(`color: ${amuleColor.toString(16)} → ${appColor.toString(16)}`);
        if (appEffectivePath !== amulePath) diffs.push(`path: "${amulePath}" → "${appEffectivePath}"`);
        if ((appCat.comment || '') !== (amuleCat.comment || '')) diffs.push(`comment`);
        if ((appCat.priority ?? 0) !== (amuleCat.priority ?? 0)) diffs.push(`priority`);

        if (diffs.length > 0) {
          toUpdateInAmule.push({
            // lookupName differs from name when the app renamed while offline.
            id: amuleId, name: appCat.name, lookupName: amuleTitle, path: appEffectivePath,
            comment: appCat.comment || '', color: appColor, priority: appCat.priority ?? 0
          });
          updated++;
          this.log(`🔄 Category "${appCat.name}" differs from aMule: ${diffs.join(', ')}`);
        }
      } else {
        if (this.isCategorySyncOut()) {
          // Only IMPORT this instance's local categories into the central
          // registry when sync-out is enabled. Linking (above) is always
          // allowed since it doesn't share data outward.
          categoryManager.importCategory({
            source: this.instanceId,
            name: amuleTitle, color: amuleColorToHex(amuleCat.color),
            path: amuleCat.path || null, comment: amuleCat.comment || 'Imported from aMule',
            priority: amuleCat.priority ?? 0, clientCategoryIds: { [this.instanceId]: amuleId }
          });
          imported++;
        }
      }
    }

    if (imported > 0 || linked > 0) await categoryManager.save();

    // Phase 2 + 3 modify this aMule instance — both gated by sync-in.
    let pushed = 0;
    if (this.isCategorySyncIn()) {
      // Phase 2: Push app-only categories (no amuleId for this instance) to this aMule instance
      for (const unlinkedCat of categoryManager.getCategoriesSnapshot().getUnlinkedFor(this.instanceId)) {
        try {
          const result = await this.createCategory({
            name: unlinkedCat.name, path: unlinkedCat.path || '',
            comment: unlinkedCat.comment || '',
            color: hexColorToAmule(unlinkedCat.color), priority: unlinkedCat.priority || 0
          });
          if (result.success && result.categoryId != null) {
            categoryManager.linkClientCategoryId(unlinkedCat.name, this.instanceId, result.categoryId);
            pushed++;
            this.log(`📤 Pushed category "${unlinkedCat.name}" to aMule (ID: ${result.categoryId})`);
          }
        } catch (err) {
          this.warn(`⚠️ Failed to push category "${unlinkedCat.name}" to aMule: ${err.message}`);
        }
      }
      if (pushed > 0) await categoryManager.save();

      // Phase 3: Push app-wins updates back to aMule
      for (const catUpdate of toUpdateInAmule) {
        await this.editCategory(catUpdate);
      }
    }

    this.log(`📊 aMule sync complete: ${imported} imported, ${updated} to update, ${linked} linked, ${pushed} pushed`);

    // Only broadcast central state outward if we actually shared anything inward.
    if (this.isCategorySyncOut()) {
      await categoryManager.propagateToOtherClients(this.instanceId);
    }
    await categoryManager.validateAllPaths();
  }

  // Graceful shutdown
  async shutdown() {
    this.log('🛑 Shutting down aMule connection...');

    // Stop shared files auto-reload scheduler
    this.stopSharedFilesReloadScheduler();

    // Stop reconnection attempts
    this.clearReconnect();

    // Wait for any ongoing connection attempts to finish
    let waitAttempts = 0;
    while (this.connectionInProgress && waitAttempts < 50) {
      await new Promise(resolve => setTimeout(resolve, 100));
      waitAttempts++;
    }

    // Disconnect client
    if (this.client) {
      try {
        if (typeof this.client.disconnect === 'function') {
          await this.client.disconnect();
        }
      } catch (err) {
        this.warn('⚠️  Error during aMule client shutdown:', logger.errorDetail(err));
      }
      this.client = null;
    }

    this.connectionInProgress = false;
    this.log('✅ aMule connection shutdown complete');
  }
}

module.exports = { AmuleManager };