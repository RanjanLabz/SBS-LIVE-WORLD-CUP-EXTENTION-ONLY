const LOCAL_SERVER = "https://watch.jpthub.com";
const SBS_URL = "https://www.sbs.com.au/ondemand/watch/1726824003663";
let streamInfo = null;
let ws = null;
let wsReconnectTimer = null;
let refreshTimer = null;
let noStreamTimer = null;

function debugLog(message, data) {
  console.log("[SBS Proxy]", message, data || "");
  fetch(`${LOCAL_SERVER}/api/debug`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "background", message, data }),
  }).catch(() => {});
}

async function sendToServer(data) {
  try {
    const res = await fetch(`${LOCAL_SERVER}/api/store`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (res.ok) {
      debugLog("Stream sent to store", { stream_id: data.stream_id, manifest: (data.stream_manifest || "").substring(0, 100) });
      streamInfo = data;
      chrome.storage.local.set({ streamInfo: data, isConnected: true });
      scheduleTokenRefresh(data.stream_manifest);
      return true;
    }
  } catch (e) {
    debugLog("Server error: " + e.message);
  }
  chrome.storage.local.set({ isConnected: false });
  return false;
}

function scheduleTokenRefresh(manifestUrl) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;

  if (!manifestUrl) return;

  try {
    const url = new URL(manifestUrl);
    const hdnea = url.searchParams.get("hdnea");
    if (!hdnea) return;

    const expMatch = hdnea.match(/exp=(\d+)/);
    if (!expMatch) return;

    const expTimestamp = parseInt(expMatch[1], 10);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const secondsUntilExpiry = expTimestamp - nowSeconds;

    if (secondsUntilExpiry <= 0) {
      debugLog("Token already expired, refreshing now");
      refreshSBSTab();
      return;
    }

    const refreshInSeconds = Math.max(secondsUntilExpiry - 30, 10);
    debugLog("Token refresh scheduled", { expiresIn: secondsUntilExpiry + "s", refreshingIn: refreshInSeconds + "s" });

    refreshTimer = setTimeout(() => {
      debugLog("Token expiring soon, refreshing SBS tab");
      refreshSBSTab();
    }, refreshInSeconds * 1000);
  } catch (e) {
    debugLog("Failed to parse token expiry: " + e.message);
  }
}

async function refreshSBSTab() {
  try {
    const tabs = await chrome.tabs.query({ url: "https://www.sbs.com.au/*" });
    if (tabs.length > 0) {
      debugLog("Refreshing SBS tab", { tabId: tabs[0].id });
      chrome.tabs.reload(tabs[0].id);
      for (let i = 1; i <= 10; i++) {
        setTimeout(() => injectPlayClicker(tabs[0].id), i * 2000);
      }
    } else {
      debugLog("No SBS tab found, opening new one");
      const tab = await chrome.tabs.create({ url: SBS_URL });
      for (let i = 1; i <= 10; i++) {
        setTimeout(() => injectPlayClicker(tab.id), 3000 + i * 2000);
      }
    }
    resetNoStreamTimer();
  } catch (e) {
    debugLog("Failed to refresh SBS tab: " + e.message);
  }
}

async function injectPlayClicker(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        if (window !== window.top) return null;

        const video = document.querySelector('video');
        const videoState = video ? {
          paused: video.paused,
          readyState: video.readyState,
          currentTime: video.currentTime,
          duration: video.duration,
          muted: video.muted,
          error: video.error ? video.error.code : null,
          networkState: video.networkState,
          src: (video.src || "").substring(0, 80),
        } : null;

        if (video && !video.paused && video.readyState >= 2 && video.currentTime > 0) {
          return { clicked: null, videoState, status: "ALREADY_PLAYING" };
        }

        // Dismiss overlays/popups first
        const dismissSelectors = [
          '[aria-label="Close"]',
          '[aria-label="close"]',
          'button.close',
          '.modal-close',
          '[class*="dismiss"]',
          '[class*="close-button"]',
        ];
        for (const sel of dismissSelectors) {
          try {
            const btn = document.querySelector(sel);
            if (btn && btn.offsetParent !== null) { btn.click(); }
          } catch (e) {}
        }

        // Try specific play button selectors
        const playSelectors = [
          'button.bmpui-playback-toggle-play',
          'button.bmpui-playback-toggle',
          '.bmpui-playback-toggle-play',
          '.bmpui-playback-toggle',
          'button[aria-label="Play"]',
          'button[aria-label="play"]',
          'button[aria-label="Play video"]',
          'button[aria-label="Start watching"]',
          '.jw-icon-play',
          '.jw-display-icon-play',
          '.vjs-big-play-button',
          '.bmp-ui-play-button',
        ];

        for (const sel of playSelectors) {
          try {
            const btns = document.querySelectorAll(sel);
            for (const btn of btns) {
              if (btn.offsetParent !== null && !btn.disabled) {
                btn.click();
                return { clicked: sel, videoState, status: "CLICKED" };
              }
            }
          } catch (e) {}
        }

        // Broad text match
        const allClick = document.querySelectorAll('button, [role="button"], [role="link"]');
        for (const el of allClick) {
          const label = (el.getAttribute("aria-label") || "").toLowerCase().trim();
          const text = (el.textContent || "").toLowerCase().trim();
          if ((label === "play" || text === "play" || label === "play video") && el.offsetParent !== null) {
            el.click();
            return { clicked: "text:" + (label || text), videoState, status: "CLICKED" };
          }
        }

        // Direct video play
        if (video && video.paused) {
          video.play().catch(() => {});
          return { clicked: "video.play()", videoState, status: "PLAY_COMMAND" };
        }

        return { clicked: null, videoState, status: "NOTHING_FOUND" };
      },
    }).then((results) => {
      if (results) {
        for (const r of results) {
          if (r.result) {
            debugLog("play[" + r.frameId + "]", JSON.stringify(r.result).substring(0, 300));
          }
        }
      }
    });
  } catch (e) {
    debugLog("Inject failed: " + e.message);
  }
}

function resetNoStreamTimer() {
  if (noStreamTimer) clearTimeout(noStreamTimer);
  noStreamTimer = setTimeout(() => {
    debugLog("No stream captured after refresh, trying again");
    refreshSBSTab();
  }, 20000);
}

function cancelNoStreamTimer() {
  if (noStreamTimer) clearTimeout(noStreamTimer);
  noStreamTimer = null;
}

async function checkServer() {
  try {
    const res = await fetch(`${LOCAL_SERVER}/api/store`, { signal: AbortSignal.timeout(3000) });
    await res.json();
    chrome.storage.local.set({ isConnected: true });
    return true;
  } catch (e) {
    chrome.storage.local.set({ isConnected: false });
    return false;
  }
}

function connectWebSocket() {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;

  try {
    ws = new WebSocket("wss://watch.jpthub.com/api/ws");

    ws.onopen = () => {
      debugLog("WebSocket connected");
      ws.send(JSON.stringify({ type: "extension_hello" }));
      resetNoStreamTimer();
    };

    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);

        if (msg.type === "extension_ack") {
          debugLog("Extension acknowledged");
          return;
        }

        if (msg.type === "stream_update") {
          streamInfo = msg.data;
          chrome.storage.local.set({ streamInfo: msg.data });
          return;
        }

        if (msg.type === "relay_fetch") {
          debugLog("Relay fetch", { id: msg.id, url: msg.url.substring(0, 100), responseType: msg.responseType });

          try {
            const response = await fetch(msg.url, {
              headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
                "Referer": "https://www.sbs.com.au/",
                "Origin": "https://www.sbs.com.au",
              },
              redirect: "follow",
            });

            const contentType = response.headers.get("content-type") || "";
            const wantText = msg.responseType === "text";
            const respHeaders = {};
            response.headers.forEach((v, k) => { respHeaders[k] = v; });

            if (wantText) {
              const body = await response.text();
              ws.send(JSON.stringify({
                type: "relay_response", id: msg.id, status: response.status,
                body, contentType, bodySize: body.length, encoding: "text", headers: respHeaders,
              }));
              debugLog("Relay text sent", { id: msg.id, status: response.status, size: body.length });
            } else {
              const arrayBuffer = await response.arrayBuffer();
              const uint8 = new Uint8Array(arrayBuffer);
              let binary = "";
              for (let i = 0; i < uint8.length; i++) {
                binary += String.fromCharCode(uint8[i]);
              }
              const body = btoa(binary);
              ws.send(JSON.stringify({
                type: "relay_response", id: msg.id, status: response.status,
                body, contentType, bodySize: arrayBuffer.byteLength, encoding: "base64", headers: respHeaders,
              }));
              debugLog("Relay binary sent", { id: msg.id, status: response.status, size: arrayBuffer.byteLength });
            }
          } catch (e) {
            debugLog("Relay error", { id: msg.id, error: e.message });
            ws.send(JSON.stringify({ type: "relay_response", id: msg.id, error: e.message }));
          }
          return;
        }
      } catch (e) {
        debugLog("WS error: " + e.message);
      }
    };

    ws.onclose = () => {
      debugLog("WS disconnected, reconnecting in 3s...");
      ws = null;
      wsReconnectTimer = setTimeout(connectWebSocket, 3000);
    };

    ws.onerror = () => {};
  } catch (e) {
    debugLog("WS connect failed: " + e.message);
    wsReconnectTimer = setTimeout(connectWebSocket, 3000);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "stream_captured") {
    cancelNoStreamTimer();
    sendToServer(message.data).then((sent) => {
      sendResponse({ status: sent ? "sent" : "failed" });
    });
    return true;
  }

  if (message.type === "content_log") {
    debugLog("[content] " + message.message, message.data);
    sendResponse({ status: "ok" });
    return true;
  }

  if (message.type === "get_status") {
    checkServer().then((alive) => {
      sendResponse({ connected: alive, streamInfo, wsConnected: ws && ws.readyState === 1 });
    });
    return true;
  }

  if (message.type === "manual_url") {
    sendToServer({
      stream_id: "manual",
      stream_manifest: message.url,
      stream_type: "live",
      manifest_format: "hls",
      timestamp: Date.now(),
    }).then((sent) => {
      sendResponse({ status: sent ? "sent" : "failed" });
    });
    return true;
  }
});

checkServer();
connectWebSocket();
resetNoStreamTimer();

// On startup, find existing SBS tabs and inject play clicker
setTimeout(async () => {
  try {
    const tabs = await chrome.tabs.query({ url: "https://www.sbs.com.au/*" });
    for (const tab of tabs) {
      debugLog("Found existing SBS tab, injecting play clicker", { tabId: tab.id });
      for (let i = 0; i < 10; i++) {
        setTimeout(() => injectPlayClicker(tab.id), i * 2000);
      }
    }
  } catch (e) {}
}, 1000);

debugLog("Background script loaded v1.9.0");
