document.addEventListener("DOMContentLoaded", () => {
  const statusDot = document.getElementById("statusDot");
  const statusText = document.getElementById("statusText");
  const streamType = document.getElementById("streamType");
  const streamInfo = document.getElementById("streamInfo");
  const streamId = document.getElementById("streamId");
  const manifestUrl = document.getElementById("manifestUrl");
  const noStream = document.getElementById("noStream");
  const openPlayer = document.getElementById("openPlayer");
  const manualUrl = document.getElementById("manualUrl");
  const submitManual = document.getElementById("submitManual");
  const manualError = document.getElementById("manualError");
  const manualSuccess = document.getElementById("manualSuccess");

  async function updateStatus() {
    try {
      const res = await fetch("https://watch.jpthub.com/api/store", {
        signal: AbortSignal.timeout(3000),
      });
      const data = await res.json();

      statusDot.classList.add("connected");
      statusText.textContent = "Connected to server";

      if (data.streamInfo && data.streamInfo.stream_manifest && !data.streamInfo.stream_manifest.includes("example.com")) {
        streamType.textContent = data.streamInfo.stream_type || "live";
        streamId.textContent = data.streamInfo.stream_id || "N/A";
        manifestUrl.textContent = (data.streamInfo.stream_manifest || "").substring(0, 80) + "...";
        streamInfo.classList.add("visible");
        noStream.style.display = "none";
      } else {
        streamInfo.classList.remove("visible");
        noStream.style.display = "block";
      }
    } catch (e) {
      statusDot.classList.remove("connected");
      statusText.textContent = "Server not running - run: cd sbs-proxy-server && npm run dev";
      streamInfo.classList.remove("visible");
      noStream.style.display = "block";
    }
  }

  updateStatus();
  setInterval(updateStatus, 3000);

  submitManual.addEventListener("click", async () => {
    const url = manualUrl.value.trim();
    manualError.style.display = "none";
    manualSuccess.style.display = "none";

    if (!url) {
      manualError.textContent = "Please paste a URL";
      manualError.style.display = "block";
      return;
    }

    if (!url.includes("m3u8")) {
      manualError.textContent = "URL should be an m3u8 manifest";
      manualError.style.display = "block";
      return;
    }

    try {
      const res = await fetch("https://watch.jpthub.com/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stream_id: "manual",
          stream_manifest: url,
          stream_type: "live",
          manifest_format: "hls",
          timestamp: Date.now(),
        }),
      });

      if (res.ok) {
        manualSuccess.style.display = "block";
        manualUrl.value = "";
        updateStatus();
      } else {
        manualError.textContent = "Server error";
        manualError.style.display = "block";
      }
    } catch (e) {
      manualError.textContent = "Could not reach server: " + e.message;
      manualError.style.display = "block";
    }
  });

  openPlayer.addEventListener("click", () => {
    chrome.tabs.create({ url: "https://watch.jpthub.com/player.html" });
  });
});
