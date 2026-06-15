(function () {
  "use strict";

  let sent = false;

  function log(message) {
    try { chrome.runtime.sendMessage({ type: "content_log", message }); } catch (e) {}
  }

  function sendManifest(url, source) {
    if (sent) return;
    sent = true;
    log("FOUND: " + source + " -> " + url.substring(0, 150));
    try {
      chrome.runtime.sendMessage({
        type: "stream_captured",
        data: {
          stream_id: "live-" + Date.now(),
          stream_type: "live",
          stream_manifest: url,
          manifest_format: "hls",
          timestamp: Date.now(),
        },
      });
    } catch (e) {
      log("Send error: " + e.message);
    }
  }

  // Auto-click play button on SBS page
  function tryClickPlay() {
    if (sent) return false;
    const selectors = [
      'button.bmpui-playback-toggle-play',
      'button.bmpui-playback-toggle',
      '.bmpui-playback-toggle-play',
      '.bmpui-playback-toggle',
      'button[aria-label="Play"]',
      'button[title="Play"]',
      '.bmpui-ui-playback-toggle',
      '.video-player button.play',
      'button[data-testid="play-button"]',
      '.jw-icon-play',
      '.jw-display-icon-play',
      'button.play-button',
      '.vjs-big-play-button',
      'video + button',
      '.bmpui-container button',
    ];

    for (const sel of selectors) {
      try {
        const btns = document.querySelectorAll(sel);
        for (const btn of btns) {
          if (btn.offsetParent !== null && !btn.disabled) {
            log("Clicking play button: " + sel);
            btn.click();
            return true;
          }
        }
      } catch (e) {}
    }

    // Fallback: look for any button with play-like text or aria
    try {
      const allBtns = document.querySelectorAll('button, [role="button"]');
      for (const btn of allBtns) {
        const label = (btn.getAttribute("aria-label") || btn.textContent || "").toLowerCase().trim();
        if ((label === "play" || label === "▶" || label.startsWith("play ") || label === "play video") && btn.offsetParent !== null && !btn.disabled) {
          log("Clicking play button by text: " + label.substring(0, 30));
          btn.click();
          return true;
        }
      }
    } catch (e) {}

    return false;
  }

  // Check performance entries for m3u8 URLs
  function checkPerformance() {
    if (sent) return;
    try {
      const entries = performance.getEntriesByType("resource");
      for (const entry of entries) {
        if (entry.name.includes("master.m3u8") && entry.name.includes("akamaized")) {
          sendManifest(entry.name, "performance-api");
          return;
        }
      }
      for (const entry of entries) {
        if (entry.name.includes(".m3u8") && entry.name.includes("akamaized")) {
          sendManifest(entry.name, "performance-api-variant");
          return;
        }
      }
    } catch (e) {}
  }

  // Check DOM for m3u8 URLs
  function checkDOM() {
    if (sent) return;
    try {
      const html = document.documentElement.innerHTML;
      const match = html.match(/https?:\/\/[^"'\s]+master\.m3u8[^"'\s]*/);
      if (match) {
        sendManifest(match[0], "dom-html");
        return;
      }
      const match2 = html.match(/https?:\/\/[^"'\s]+\.m3u8[^"'\s]*/);
      if (match2 && match2[0].includes("akamaized")) {
        sendManifest(match2[0], "dom-html-variant");
      }
    } catch (e) {}
  }

  function runChecks() {
    if (sent) return;
    tryClickPlay();
    checkDOM();
    checkPerformance();
  }

  // Poll for 60 seconds
  runChecks();
  const interval = setInterval(() => {
    if (sent) { clearInterval(interval); return; }
    runChecks();
  }, 1500);
  setTimeout(() => clearInterval(interval), 60000);

  window.addEventListener("load", () => {
    setTimeout(tryClickPlay, 1000);
    setTimeout(runChecks, 1000);
    setTimeout(runChecks, 2000);
    setTimeout(runChecks, 4000);
    setTimeout(runChecks, 6000);
    setTimeout(runChecks, 8000);
  });

  // MutationObserver to click play button when it appears
  const observer = new MutationObserver(() => {
    if (!sent) tryClickPlay();
  });
  observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

  log("Content script loaded: " + window.location.href);
})();
