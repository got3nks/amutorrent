/**
 * WebSocketContext
 *
 * Manages WebSocket connection and message handling
 * Routes incoming messages to appropriate context setters
 */

import React, { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo } from 'https://esm.sh/react@18.2.0';
import { useAppState } from './AppStateContext.js';
import { useLiveData } from './LiveDataContext.js';
import { useStaticData } from './StaticDataContext.js';
import { useSearch } from './SearchContext.js';
import { useAuth } from './AuthContext.js';

const { createElement: h } = React;

const WebSocketContext = createContext(null);

export const WebSocketProvider = ({ children }) => {
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const handleMessageRef = useRef(null);

  // Dynamic message handlers - allows components to subscribe to specific message types
  const dynamicHandlersRef = useRef(new Set());

  // Add a dynamic message handler
  const addMessageHandler = useCallback((handler) => {
    dynamicHandlersRef.current.add(handler);
  }, []);

  // Remove a dynamic message handler
  const removeMessageHandler = useCallback((handler) => {
    dynamicHandlersRef.current.delete(handler);
  }, []);

  // Get auth state
  const { authEnabled, isAuthenticated, checkAuthStatus } = useAuth();

  // Get setters from other contexts
  const {
    setAppCurrentView,
    setAppPage,
    addAppError,
    addAppSuccess
  } = useAppState();

  // Get setters from LiveDataContext (frequently changing)
  const {
    setDataStats,
    setDataItems,
    setDataItemsFull,
    applyDelta,
    markDataLoaded: markLiveDataLoaded
  } = useLiveData();

  // Delta sequence tracking for gap detection
  const lastSeqRef = useRef(0);

  // Get setters from StaticDataContext (less frequently changing)
  const {
    setDataServers,
    setDataCategories,
    setClientDefaultPaths,
    setProwlarrEnabled,
    setKnownTrackers,
    setHistoryTrackUsername,
    setHasCategoryPathWarnings,
    setInstances,
    hasMultiInstance,
    setDataLogs,
    setDataServerInfo,
    setDataAppLogs,
    setDataAppLogSources,
    setDataQbittorrentLogs,
    setDataStatsTree,
    setDataServersEd2kLinks,
    markDataLoaded: markStaticDataLoaded,
    resetDataLoaded: resetStaticDataLoaded,
    lastEd2kWasServerListRef,
    setDataDownloadedFiles,
    downloadedAliasRef
  } = useStaticData();

  const {
    setSearchPreviousResults,
    setSearchPreviousResultsLoaded,
    setSearchLocked,
    setSearchLockSnapshot,
    setSearchResults,
    setSearchNoResultsError,
    setSearchInstanceId,
    setSearchResultsInstanceId
  } = useSearch();

  // Reference-counted subscriptions: multiple components can subscribe to the same channel
  const subscriptionCountsRef = useRef(new Map());

  // Send message through WebSocket
  const sendMessage = useCallback((message) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(message));
    } else {
      console.warn('WebSocket is not connected. Message not sent:', message);
    }
  }, []);

  // Subscribe to a data channel (e.g. 'segmentData')
  const subscribe = useCallback((channel) => {
    const counts = subscriptionCountsRef.current;
    const prev = counts.get(channel) || 0;
    counts.set(channel, prev + 1);
    if (prev === 0) {
      // First subscriber — tell server
      sendMessage({ action: 'subscribe', channel });
    }
  }, [sendMessage]);

  // Unsubscribe from a data channel
  const unsubscribe = useCallback((channel) => {
    const counts = subscriptionCountsRef.current;
    const prev = counts.get(channel) || 0;
    if (prev <= 1) {
      counts.delete(channel);
      // Last subscriber gone — tell server
      sendMessage({ action: 'unsubscribe', channel });
    } else {
      counts.set(channel, prev - 1);
    }
  }, [sendMessage]);

  // Handle incoming WebSocket messages
  const handleMessage = useCallback((data) => {
    // Only process messages if authenticated or auth is disabled
    if (authEnabled && !isAuthenticated) {
      return;
    }

    // Helper for batch operation completion (success and error handling)
    const handleBatchComplete = (actionName) => {
      const results = data.results || [];
      const failures = results.filter(r => !r.success);
      const successes = results.filter(r => r.success);

      if (failures.length > 0) {
        const truncate = (s, max = 35) => s && s.length > max ? s.slice(0, max) + '…' : s;
        const details = failures.map(f => {
          const instanceLabel = hasMultiInstance && f.instanceName ? ` (${f.instanceName})` : '';
          return f.fileName
            ? `• ${truncate(f.fileName)}${instanceLabel}: "${f.error || 'unknown error'}"`
            : `• ${f.error}`;
        }).filter(Boolean);
        const msg = details.length > 0
          ? `Failed ${failures.length} ${actionName} action(s) on:\n${details.join('\n')}`
          : `Failed ${failures.length} ${actionName} action(s)`;
        addAppError(msg);
      }

      if (successes.length > 0) {
        const actionVerb = actionName === 'delete' ? 'Deleted' :
                          actionName === 'pause' ? 'Paused' :
                          actionName === 'resume' ? 'Resumed' :
                          actionName === 'stop' ? 'Stopped' :
                          actionName === 'download' ? 'Downloading' :
                          actionName === 'category change' ? 'Changed category for' :
                          actionName === 'label change' ? 'Changed label for' : 'Completed';
        const instanceIds = new Set(successes.map(r => r.instanceId).filter(Boolean));
        const suffix = hasMultiInstance && instanceIds.size > 1
          ? ` across ${instanceIds.size} instances`
          : '';
        addAppSuccess(`${actionVerb} ${successes.length} file${successes.length > 1 ? 's' : ''}${suffix}`);
      }
    };

    const messageHandlers = {
      // Batch update - single message with multiple data types (reduces re-renders)
      // Supports two formats:
      //   Full snapshot: data.items (array) — initial load or fallback
      //   Delta:         data.delta (object with seq, added, removed, changed)
      'batch-update': () => {
        const batch = data.data;
        if (!batch) return;

        // Update all available data in one handler call
        // React 18 batches these setState calls within the same event
        if (batch.stats !== undefined) {
          setDataStats(batch.stats);
          // Update prowlarr enabled status (rarely changes)
          if (batch.stats.prowlarrEnabled !== undefined) {
            setProwlarrEnabled(prev => {
              const next = batch.stats.prowlarrEnabled === true;
              return prev === next ? prev : next;
            });
          }
          // Update per-instance metadata (includes networkStatus)
          if (batch.stats.instances) {
            setInstances(prev => {
              const next = batch.stats.instances;
              const prevKeys = Object.keys(prev);
              const nextKeys = Object.keys(next);
              if (prevKeys.length === nextKeys.length &&
                  nextKeys.every(k => prev[k]?.order === next[k]?.order &&
                                      prev[k]?.connected === next[k]?.connected &&
                                      prev[k]?.name === next[k]?.name &&
                                      prev[k]?.color === next[k]?.color &&
                                      prev[k]?.networkType === next[k]?.networkType &&
                                      prev[k]?.error === next[k]?.error &&
                                      prev[k]?.errorTime === next[k]?.errorTime &&
                                      JSON.stringify(prev[k]?.networkStatus) === JSON.stringify(next[k]?.networkStatus))) {
                return prev; // Keep same reference
              }
              return next;
            });
          }
          // Update historyTrackUsername if present in stats
          if (batch.stats.historyTrackUsername !== undefined) {
            setHistoryTrackUsername(prev => {
              if (prev === batch.stats.historyTrackUsername) return prev;
              return batch.stats.historyTrackUsername;
            });
          }
        }
        if (batch.categories !== undefined) {
          // Only update if categories actually changed (prevents unnecessary re-renders)
          setDataCategories(prev => {
            const newCats = batch.categories || [];
            if (prev.length === newCats.length &&
                prev.every((cat, i) => cat.name === newCats[i]?.name && cat.title === newCats[i]?.title)) {
              return prev;
            }
            return newCats;
          });
          markStaticDataLoaded('categories');
        }
        if (batch.clientDefaultPaths !== undefined) {
          setClientDefaultPaths(prev => {
            const newPaths = batch.clientDefaultPaths || {};
            const prevKeys = Object.keys(prev);
            const nextKeys = Object.keys(newPaths);
            if (prevKeys.length === nextKeys.length && prevKeys.every(k => prev[k] === newPaths[k])) {
              return prev;
            }
            return newPaths;
          });
        }
        if (batch.hasPathWarnings !== undefined) {
          setHasCategoryPathWarnings(prev => {
            if (prev === batch.hasPathWarnings) return prev;
            return batch.hasPathWarnings;
          });
        }

        // Handle items: full snapshot vs delta
        if (batch.items !== undefined) {
          // Full snapshot — replace all items
          setDataItemsFull(batch.items || []);
          markLiveDataLoaded('items');
          lastSeqRef.current = batch.seq || 0; // Pick up seq for delta continuity
        } else if (batch.delta) {
          const delta = batch.delta;

          // Seq gap detection — request full snapshot if we missed updates
          // Skip for supplemental deltas (no seq) like segment data pushes
          if (delta.seq != null) {
            if (lastSeqRef.current > 0 && delta.seq !== lastSeqRef.current + 1) {
              console.warn(`Delta seq gap: expected ${lastSeqRef.current + 1}, got ${delta.seq}. Requesting full snapshot.`);
              sendMessage({ action: 'requestFullSnapshot' });
              lastSeqRef.current = delta.seq;
              return;
            }
            lastSeqRef.current = delta.seq;
          }

          applyDelta(delta);
          markLiveDataLoaded('items');
        }

        // Extract unique trackers from items (full snapshot or delta added/changed)
        const trackerSet = new Set();
        const scanItems = batch.items || [
          ...(batch.delta?.added || []),
          ...(batch.delta?.changed || [])
        ];
        scanItems.forEach(item => { if (item.tracker) trackerSet.add(item.tracker); });

        if (trackerSet.size > 0) {
          setKnownTrackers(prev => {
            const merged = new Set([...prev, ...Array.from(trackerSet)]);
            const mergedArray = Array.from(merged).sort();
            if (mergedArray.length === prev.length &&
                mergedArray.every((t, i) => t === prev[i])) {
              return prev;
            }
            return mergedArray;
          });
        }
      },
      'previous-search-results': () => {
        setSearchPreviousResults(data.data || []);
        setSearchPreviousResultsLoaded(true);
        // Remember which instance produced these so a batch download routes back
        // to it even after the source selection changes.
        if (data.instanceId) { setSearchInstanceId(data.instanceId); setSearchResultsInstanceId(data.instanceId); }
      },
      'search-lock': () => setSearchLocked(data.locked, data.instanceId),
      'search-lock-snapshot': () => setSearchLockSnapshot(data.lockedInstances),
      'search-results': () => {
        if (data.instanceId) { setSearchInstanceId(data.instanceId); setSearchResultsInstanceId(data.instanceId); }
        if (!data.data || data.data.length === 0) {
          setSearchNoResultsError();
        } else {
          setSearchResults(data.data);
          setAppCurrentView('search-results');
          setAppPage(0);
        }
      },
      // Batch operation completion handlers - show error only on partial failure
      'batch-download-complete': () => handleBatchComplete('download'),
      // Format: "Failed X action(s) on:\n• file1 - error1\n• file2 - error2"
      'batch-pause-complete': () => handleBatchComplete('pause'),
      'batch-resume-complete': () => handleBatchComplete('resume'),
      'batch-stop-complete': () => handleBatchComplete('stop'),
      'batch-delete-complete': () => {
        handleBatchComplete('delete');
        // Remove successfully deleted hashes from downloaded files set
        // so search results can be re-downloaded
        const deleted = (data.results || []).filter(r => r.success);
        if (deleted.length > 0) {
          setDataDownloadedFiles(prev => {
            const next = new Map(prev);
            const aliases = downloadedAliasRef.current;
            deleted.forEach(({ fileHash, instanceId }) => {
              // Try direct hash, then aliased key (Prowlarr GUID)
              const alias = aliases.get(fileHash);
              const keysToCheck = [fileHash, alias].filter(Boolean);
              for (const key of keysToCheck) {
                const instances = next.get(key);
                if (instances) {
                  if (instanceId) {
                    const updated = new Set(instances);
                    updated.delete(instanceId);
                    if (updated.size === 0) {
                      next.delete(key);
                    } else {
                      next.set(key, updated);
                    }
                  } else {
                    next.delete(key);
                  }
                }
              }
              // Clean up alias if both keys removed
              if (alias && !next.has(fileHash) && !next.has(alias)) {
                aliases.delete(fileHash);
              }
            });
            return next;
          });
        }
      },
      'batch-category-changed': () => handleBatchComplete('category change'),
      'batch-move-complete': () => {
        const successCount = data.results?.filter(r => r.success && !r.skipped).length || 0;
        if (successCount > 0) addAppSuccess(`Moving ${successCount} file${successCount !== 1 ? 's' : ''}`);
      },
      'batch-label-changed': () => handleBatchComplete('label change'),
      'servers-update': () => {
        setDataServers(data.data?.EC_TAG_SERVER || []);
        markStaticDataLoaded('servers');
      },
      'server-action': () => {
        // Refresh servers list after server action (same instance)
        resetStaticDataLoaded('servers');
        sendMessage({ action: 'getServersList', ...(data.instanceId && { instanceId: data.instanceId }) });
      },
      'log-update': () => {
        setDataLogs(data.data?.EC_TAG_STRING || '');
        markStaticDataLoaded('logs');
      },
      'server-info-update': () => {
        setDataServerInfo(data.data?.EC_TAG_STRING || '');
        markStaticDataLoaded('serverInfo');
      },
      'app-log-update': () => {
        // Structured records: [{ ts, level, source, message }, ...]
        setDataAppLogs(data.data || []);
        setDataAppLogSources(data.sources || []);
        markStaticDataLoaded('appLogs');
      },
      'qbittorrent-log-update': () => {
        setDataQbittorrentLogs(data.data || '');
        markStaticDataLoaded('qbittorrentLogs');
      },
      'stats-tree-update': () => {
        setDataStatsTree(data.data);
      },
      'categories-update': () => {
        setDataCategories(data.data || []);
        if (data.clientDefaultPaths) {
          // Only update if paths actually changed (generic shallow equality for per-instance keys)
          setClientDefaultPaths(prev => {
            const newPaths = data.clientDefaultPaths;
            const prevKeys = Object.keys(prev);
            const nextKeys = Object.keys(newPaths);
            if (prevKeys.length === nextKeys.length && prevKeys.every(k => prev[k] === newPaths[k])) {
              return prev;
            }
            return newPaths;
          });
        }
        // Update path warnings flag
        setHasCategoryPathWarnings(data.hasPathWarnings || false);
        markStaticDataLoaded('categories');
      },
      'ed2k-added': () => {
        const results = Array.isArray(data.results) ? data.results : [];
        const successCount = results.filter(r => r && r.success).length;
        const failureCount = results.length - successCount;
        // Use ref to get current value (avoids stale closure)
        const wasServerList = lastEd2kWasServerListRef.current;

        if (successCount > 0) {
          addAppSuccess(wasServerList
            ? 'Servers added from ED2K server list'
            : `Added ${successCount} ED2K link${successCount > 1 ? 's' : ''}`);
          // Clear server links input if this was a server list add
          if (wasServerList) {
            setDataServersEd2kLinks("");
          }
        }
        if (failureCount > 0) {
          addAppError(`Failed to add ${failureCount} link${failureCount > 1 ? 's' : ''}`);
        }

        if (wasServerList) {
          setTimeout(() => {
            resetStaticDataLoaded('servers');
            sendMessage({ action: 'getServersList' });
          }, 500);
          // Reset flag
          lastEd2kWasServerListRef.current = false;
        }
        // Note: Server broadcasts batch-update with items after adding ED2K links
      },
      'magnet-added': () => {
        const results = Array.isArray(data.results) ? data.results : [];
        const successCount = results.filter(r => r && r.success).length;
        const failureCount = results.length - successCount;

        if (successCount > 0) {
          addAppSuccess(`Added ${successCount} magnet${successCount > 1 ? 's' : ''}`);
        }
        if (failureCount > 0) {
          addAppError(`Failed to add ${failureCount} magnet${failureCount > 1 ? 's' : ''}`);
        }
        // Note: Server broadcasts batch-update with items after adding magnet links
      },
      'torrent-added': () => {
        if (data.success) {
          addAppSuccess('Added torrent file');
        }
        // Note: Server broadcasts batch-update with items after adding torrent files
      },
      'error': () => {
        addAppError(data.message || 'An error occurred');
      }
    };

    const handler = messageHandlers[data.type];
    if (handler) {
      handler();
    }

    // Call dynamic handlers (for components that need to listen to specific messages)
    dynamicHandlersRef.current.forEach(h => {
      try {
        h(data);
      } catch (err) {
        console.error('Error in dynamic message handler:', err);
      }
    });
  }, [
    authEnabled, isAuthenticated, sendMessage,
    setAppCurrentView, setAppPage, addAppError, addAppSuccess,
    // Live data setters
    setDataStats, setDataItems, setDataItemsFull, applyDelta,
    markLiveDataLoaded,
    // Static data setters
    setDataServers, setDataCategories, setClientDefaultPaths, setProwlarrEnabled,
    setKnownTrackers, setHistoryTrackUsername, setInstances, setDataLogs, setDataServerInfo, setDataAppLogs, setDataAppLogSources, setDataQbittorrentLogs,
    setDataStatsTree, setDataServersEd2kLinks,
    markStaticDataLoaded, resetStaticDataLoaded,
    // Search setters
    setSearchPreviousResults, setSearchPreviousResultsLoaded, setSearchLocked, setSearchLockSnapshot, setSearchResults, setSearchNoResultsError, setSearchInstanceId, setSearchResultsInstanceId,
    hasMultiInstance
  ]); // lastEd2kWasServerListRef accessed via ref, no dep needed

  // Keep ref updated with latest handler (avoids stale closures in WebSocket)
  useEffect(() => {
    handleMessageRef.current = handleMessage;
  }, [handleMessage]);

  // Connect to WebSocket
  const connect = useCallback(function open() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try {
      ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    } catch (error) {
      console.error('Error creating WebSocket:', error);
      return;
    }
    wsRef.current = ws;

    // Events from a socket that a newer one replaced must not touch state.
    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      console.log('WebSocket connected');
      setWsConnected(true);
      for (const channel of subscriptionCountsRef.current.keys()) {
        ws.send(JSON.stringify({ action: 'subscribe', channel }));
      }
    };

    ws.onclose = (event) => {
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      console.log('WebSocket disconnected, code:', event.code);
      setWsConnected(false);

      // 4001 = session invalidated by server (capability change, password change, user disabled/deleted)
      if (event.code === 4001) {
        console.log('Session invalidated, refreshing auth status...');
        checkAuthStatus();
        return;
      }

      reconnectTimeoutRef.current = setTimeout(reconnectWhenReachable, 2000);
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
      ws.close();
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        // Use ref to always call latest handler (avoids stale closure)
        handleMessageRef.current?.(data);
      } catch (error) {
        console.error('Error parsing WebSocket message:', error);
      }
    };

    // Firefox delays a new WebSocket to a host after failed connects, up to
    // 60s. Probe over HTTP so no connect fails while the server is down.
    async function reconnectWhenReachable() {
      reconnectTimeoutRef.current = null;
      let reachable = false;
      try {
        const res = await fetch('/health', { cache: 'no-store', redirect: 'manual' });
        reachable = res.status < 500; // a proxy answers 502-504 while we are down
      } catch {
        // network error: server down
      }
      if (document.hidden || wsRef.current) return;
      if (reachable) {
        console.log('Attempting to reconnect...');
        open();
      } else {
        reconnectTimeoutRef.current = setTimeout(reconnectWhenReachable, 2000);
      }
    }
  }, []); // No dependencies - connect only runs once

  // Initialize WebSocket connection on mount
  // Disconnect when tab becomes hidden to prevent stale connections after sleep/wake
  useEffect(() => {
    const disconnect = () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close(4000, 'tab-hidden');
      setWsConnected(false);
    };

    connect();

    const handleVisibilityChange = () => {
      if (document.hidden) {
        disconnect();
      } else if (!wsRef.current) {
        connect();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      disconnect();
    };
  }, [connect]); // connect is stable (no deps)

  // Memoize context value to prevent unnecessary re-renders of consumers
  const value = useMemo(() => ({
    wsConnected,
    sendMessage,
    subscribe,
    unsubscribe,
    addMessageHandler,
    removeMessageHandler
  }), [wsConnected, sendMessage, subscribe, unsubscribe, addMessageHandler, removeMessageHandler]);

  return h(WebSocketContext.Provider, { value }, children);
};

export const useWebSocketConnection = () => {
  const context = useContext(WebSocketContext);
  if (!context) {
    throw new Error('useWebSocketConnection must be used within WebSocketProvider');
  }
  return context;
};
