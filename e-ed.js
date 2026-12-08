// ==UserScript==
// @name         E-ED Skipper by Real
// @namespace    http://tampermonkey.net/
// @version      9.0
// @description  Improved UI, Change from algorithm to Local AI for answering questions.
// @match        https://e-ed.e-tech.ac.th/*
// @require      https://cdn.jsdelivr.net/npm/mathjs@13.2.0/lib/browser/math.min.js
// @require      https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      *
// ==/UserScript==

(function () {
  "use strict";

  // #region Constants & Configuration
  const pageWindow =
    typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  
  const STORAGE_KEY_AUTH = "EED_USER_AUTH_TOKEN";
  const STORAGE_KEY_XSRF = "EED_USER_XSRF_TOKEN";
  const STORAGE_KEY_SELECTED_MAIN = "EED_SELECTED_MAIN_MODEL";
  const STORAGE_KEY_OCR_CACHED = "EED_TESSERACT_OCR_CACHED";
  const AUTO_RUN_KEY = "EED_AUTO_RUN_ACTIVE";
  const TASKS_KEY = "EED_BACKGROUND_TASKS";
  const WIDGET_POS_KEY = "EED_WIDGET_POS";
  const WIDGET_MIN_KEY = "EED_WIDGET_MINIMIZED";
  const VIDEO_RELOAD_RETRY_KEY = "EED_VIDEO_RELOAD_RETRY";
  const CLEAR_COMPLETED_DELAY_MS = 10000;
  const MAX_VIDEO_REGISTER_ATTEMPTS = 5;
  const MAX_PAGE_RELOAD_RETRIES = 2;

  const AI_CONFIG = {
    transformersCdnUrls: [
      "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.0.0/dist/transformers.min.js",
      "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js",
    ],
    modelCatalog: [
      {
        repoId: "onnx-community/Qwen3-0.6B-ONNX",
        label: "Qwen3-0.6B",
        category: "main",
        roleTag: "Light • Fast",
        approxBytes: 520 * 1024 * 1024,
      },
      {
        repoId: "onnx-community/Qwen3-1.7B-ONNX",
        label: "Qwen3-1.7B",
        category: "main",
        roleTag: "Balanced",
        approxBytes: 1150 * 1024 * 1024,
      },
      {
        repoId: "onnx-community/Qwen3-4B-ONNX",
        label: "Qwen3-4B",
        category: "main",
        roleTag: "High Accuracy",
        approxBytes: 2550 * 1024 * 1024,
      },
      {
        repoId: "onnx-community/Qwen3.5-0.8B-ONNX",
        label: "Qwen3.5-0.8B",
        category: "misc",
        engine: "vision",
        roleTag: "Diagram & Visual",
        approxBytes: 680 * 1024 * 1024,
      },
      {
        repoId: "onnx-community/Qwen2.5-VL-3B-Instruct-ONNX",
        label: "Qwen2.5-VL-3B",
        category: "misc",
        engine: "vision",
        roleTag: "Complex Diagram",
        approxBytes: 2350 * 1024 * 1024,
      },
      {
        repoId: "tesseract/tha+eng",
        label: "Tesseract OCR",
        category: "misc",
        engine: "ocr",
        roleTag: "Text in Picture",
        approxBytes: 22 * 1024 * 1024,
      },
    ],
    tiers: {
      low: {
        textModel: "onnx-community/Qwen3-0.6B-ONNX",
        textLabel: "Qwen3-0.6B",
        visionModel: "onnx-community/Qwen3.5-0.8B-ONNX",
        visionLabel: "Qwen3.5-0.8B",
      },
      mid: {
        textModel: "onnx-community/Qwen3-1.7B-ONNX",
        textLabel: "Qwen3-1.7B",
        visionModel: "onnx-community/Qwen2.5-VL-3B-Instruct-ONNX",
        visionLabel: "Qwen2.5-VL-3B",
      },
      high: {
        textModel: "onnx-community/Qwen3-4B-ONNX",
        textLabel: "Qwen3-4B",
        visionModel: "onnx-community/Qwen2.5-VL-3B-Instruct-ONNX",
        visionLabel: "Qwen2.5-VL-3B",
      },
    },
    fallbackVisionModel: "onnx-community/Qwen2.5-VL-3B-Instruct-ONNX",
    fallbackVisionLabel: "Qwen2.5-VL-3B",
    ocrLangs: "tha+eng",
    ocrMinConfidence: 65,
    ocrMinChars: 8,
    maxMathSteps: 3,
    stepDelayMs: 350,
  };
  // #endregion

  // #region Runtime State
  let isTaskRunning = false;
  let sniffedHeartbeatPayload = null;
  let courseLessons = [];
  let lessonsLoaded = false;
  let lessonsPromise = null;

  let capturedRecId = null;
  let capturedOpenId = null;
  const capturedHeaders = {};

  let syncCountdownSec = 30;

  let activeModelProfile = {
    tier: "detecting",
    device: "wasm",
    dtype: "q4",
    gpuName: "Detecting GPU...",
    cores: navigator.hardwareConcurrency || 0,
    ramGb: navigator.deviceMemory || 0,
    textModel: AI_CONFIG.tiers.mid.textModel,
    textLabel: AI_CONFIG.tiers.mid.textLabel,
    visionModel: AI_CONFIG.tiers.mid.visionModel,
    visionLabel: AI_CONFIG.tiers.mid.visionLabel,
    activeLabel: "Detecting...",
    isManualMain: false,
  };

  let deviceDetectionPromise = null;
  let transformersLibPromise = null;
  let textPipelinePromise = null;
  let visionBundlePromise = null;
  let ocrWorkerPromise = null;

  let activeDownloadState = null;
  let downloadedModelsMap = new Map();
  // #endregion

  // #region Page Reload Recovery
  function getReloadRetryCount(topicId) {
    try {
      const data = JSON.parse(
        sessionStorage.getItem(VIDEO_RELOAD_RETRY_KEY) || "{}",
      );
      return Number(data[String(topicId)] || 0);
    } catch (_) {
      return 0;
    }
  }

  function setReloadRetryCount(topicId, count) {
    try {
      const data = JSON.parse(
        sessionStorage.getItem(VIDEO_RELOAD_RETRY_KEY) || "{}",
      );
      if (count <= 0) {
        delete data[String(topicId)];
      } else {
        data[String(topicId)] = count;
      }
      sessionStorage.setItem(VIDEO_RELOAD_RETRY_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  async function tryReloadForVideoRecovery(topicId, reasonText) {
    const currentRetries = getReloadRetryCount(topicId);
    if (currentRetries >= MAX_PAGE_RELOAD_RETRIES) {
      setReloadRetryCount(topicId, 0);
      return false;
    }
    const nextRetry = currentRetries + 1;
    setReloadRetryCount(topicId, nextRetry);
    setAutoBtnText(
      `Auto: ${reasonText} — Reloading (${nextRetry}/${MAX_PAGE_RELOAD_RETRIES})...`,
    );
    await new Promise((r) => setTimeout(r, 1200));
    location.reload();
    return true;
  }
  // #endregion

  // #region Network Interceptors & Credential Sniffing
  function parseObjectForCredentials(obj) {
    if (!obj || typeof obj !== "object") return;
    if (Array.isArray(obj)) {
      obj.forEach(parseObjectForCredentials);
      return;
    }
    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (val === null || val === undefined) continue;

      const k = key.toLowerCase();
      if (
        (k === "recid" || k === "rec_id" || k === "tracking_id") &&
        !isNaN(val)
      ) {
        const num = Number(val);
        if (num > 1) capturedRecId = num;
      }
      if (
        (k === "openid" || k === "open_id") &&
        (typeof val === "string" || typeof val === "number")
      ) {
        const strVal = String(val).trim();
        if (strVal.length > 0) capturedOpenId = strVal;
      }
      if (typeof val === "object") {
        parseObjectForCredentials(val);
      }
    }
  }

  function captureHeadersFromConfig(headersObj) {
    if (!headersObj) return;
    const entries =
      headersObj instanceof Headers
        ? [...headersObj.entries()]
        : Object.entries(headersObj);
    for (const [k, v] of entries) {
      const key = k.toLowerCase();
      if (
        [
          "authorization",
          "x-csrf-token",
          "x-xsrf-token",
          "app-no",
          "app-time",
        ].includes(key)
      ) {
        capturedHeaders[key] = v;
      }
    }
  }

  function handleInterceptedCourseItems(urlStr, resData = null) {
    if (!urlStr || !urlStr.includes("/v2Items")) return;
    try {
      const parsedUrl = new URL(urlStr, location.origin);
      const urlRecId = Number(parsedUrl.searchParams.get("recid"));
      if (urlRecId > 1) {
        capturedRecId = urlRecId;
      }

      const subjectId = getSubjectId();
      if (subjectId && Array.isArray(resData)) {
        courseLessons = mapLessons(resData, subjectId);
        lessonsLoaded = true;
      }
    } catch (_) {}
  }

  const _origFetch = pageWindow.fetch.bind(pageWindow);
  pageWindow.fetch = async function (...args) {
    const [resource, config] = args;
    const urlStr =
      typeof resource === "string" ? resource : resource?.url || "";

    handleInterceptedCourseItems(urlStr);
    if (config?.headers) captureHeadersFromConfig(config.headers);
    if (config?.body && typeof config.body === "string") {
      try {
        const payload = JSON.parse(config.body);
        parseObjectForCredentials(payload);
        if (urlStr.includes("/heartbeat")) {
          sniffedHeartbeatPayload = payload;
        }
      } catch (_) {}
    }

    const response = await _origFetch.apply(this, args);
    try {
      const clone = response.clone();
      const resData = await clone.json();
      parseObjectForCredentials(resData);
      handleInterceptedCourseItems(urlStr, resData);
    } catch (_) {}
    return response;
  };

  const _xhrProto = pageWindow.XMLHttpRequest.prototype;
  const _xhrOpen = _xhrProto.open;
  const _xhrSend = _xhrProto.send;
  const _xhrSetHdr = _xhrProto.setRequestHeader;

  _xhrProto.setRequestHeader = function (k, v) {
    if (
      [
        "authorization",
        "x-csrf-token",
        "x-xsrf-token",
        "app-no",
        "app-time",
      ].includes(k.toLowerCase())
    ) {
      capturedHeaders[k.toLowerCase()] = v;
    }
    if (k.toLowerCase() === "authorization") {
      saveTokens(v.replace(/^bearer\s+/i, "").trim(), getCookie("XSRF-TOKEN"));
    }
    return _xhrSetHdr.apply(this, arguments);
  };

  _xhrProto.open = function (method, url) {
    this._eedUrl = url || "";
    handleInterceptedCourseItems(this._eedUrl);
    return _xhrOpen.apply(this, arguments);
  };

  _xhrProto.send = function (body) {
    if (body && typeof body === "string") {
      try {
        const payload = JSON.parse(body);
        parseObjectForCredentials(payload);
        if (this._eedUrl.includes("/heartbeat")) {
          sniffedHeartbeatPayload = payload;
        }
      } catch (_) {}
    }
    this.addEventListener("load", function () {
      try {
        const resData = JSON.parse(this.responseText);
        parseObjectForCredentials(resData);
        handleInterceptedCourseItems(this._eedUrl, resData);
      } catch (_) {}
    });
    return _xhrSend.call(this, body);
  };
  // #endregion

  // #region Auth, Tokens & Task Storage
  function getCookie(name) {
    const v = ("; " + document.cookie).split("; " + name + "=");
    return v.length === 2
      ? decodeURIComponent(v.pop().split(";").shift())
      : null;
  }

  function getSavedAuth() {
    const t = localStorage.getItem(STORAGE_KEY_AUTH);
    return t
      ? t
          .replace(/^bearer\s+/i, "")
          .replace(/['"]/g, "")
          .trim()
      : null;
  }

  function saveTokens(auth, xsrf) {
    if (auth) localStorage.setItem(STORAGE_KEY_AUTH, auth);
    if (xsrf) localStorage.setItem(STORAGE_KEY_XSRF, xsrf);
  }

  function getTokens() {
    const auth = getSavedAuth();
    const xsrf =
      localStorage.getItem(STORAGE_KEY_XSRF) || getCookie("XSRF-TOKEN");
    if (auth && xsrf) return { auth, xsrf };
    throw new Error(
      "No token yet. Please manually start the video for 1 second to register your session.",
    );
  }

  function getOpenIdFromToken(token) {
    try {
      if (!token) return null;
      const cleanToken = token
        .replace(/^bearer\s+/i, "")
        .replace(/['"]/g, "")
        .trim();
      const parts = cleanToken.split(".");
      if (parts.length < 2) return null;
      let base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (base64.length % 4) base64 += "=";
      const jsonPayload = decodeURIComponent(
        atob(base64)
          .split("")
          .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
          .join(""),
      );
      const parsed = JSON.parse(jsonPayload);
      return parsed.sub ? Number(parsed.sub) : null;
    } catch (_) {
      return null;
    }
  }

  async function registerDocumentHeartbeat(topicId) {
    const exactLessonId = sniffedHeartbeatPayload?.lessonid || topicId;
    const exactRecId = sniffedHeartbeatPayload?.recid || capturedRecId;
    const docPosition = Number(sniffedHeartbeatPayload?.position ?? 1);
    let tokens = {};
    try {
      tokens = getTokens();
    } catch (_) {}

    let docCompleted = false;
    let retryCount = 0;

    while (!docCompleted) {
      if (!sessionStorage.getItem(AUTO_RUN_KEY)) break;
      retryCount++;

      try {
        const reqHeaders = {
          accept: "application/json, text/plain, */*",
          "content-type": "application/json",
          authorization: `Bearer ${tokens.auth || ""}`,
          "x-xsrf-token": tokens.xsrf || "",
          "x-csrf-token":
            capturedHeaders["x-csrf-token"] ||
            document
              .querySelector('meta[name="csrf-token"]')
              ?.getAttribute("content") ||
            "",
          "app-time": String(Math.floor(Date.now() / 1000)),
        };

        const appNoHeader =
          capturedHeaders["app-no"] ||
          document
            .querySelector('meta[name="app-no"]')
            ?.getAttribute("content");
        if (appNoHeader) reqHeaders["app-no"] = appNoHeader;

        const hbRes = await _origFetch(
          "https://e-ed.e-tech.ac.th/api/heartbeat",
          {
            method: "POST",
            headers: reqHeaders,
            body: JSON.stringify({
              lessonid: Number(exactLessonId),
              itemid: String(topicId),
              recid: Number(exactRecId || 0),
              position: docPosition,
            }),
          },
        );

        const hbData = await hbRes.json().catch(() => null);

        if (
          hbRes.status === 429 ||
          (hbData &&
            hbData.message &&
            hbData.message.includes("Too Many Attempts"))
        ) {
          setAutoBtnText(`Too Many Attempts | (Attempt #${retryCount})`);
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }

        if (hbRes.ok && (hbData?.success || hbData?.item_complete === "Y")) {
          docCompleted = true;
          markItemCompletedInDOM(topicId);
        } else {
          await new Promise((r) => setTimeout(r, 1000));
          docCompleted = true;
        }
      } catch (_) {
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  function getStoredTasks() {
    try {
      return JSON.parse(sessionStorage.getItem(TASKS_KEY) || "{}");
    } catch (_) {
      return {};
    }
  }

  function saveStoredTasks(tasks) {
    sessionStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
  }

  function clearAllTasks() {
    sessionStorage.removeItem(TASKS_KEY);
    renderProgressionWidget();
  }
  // #endregion

  // #region Floating UI, Styles & Modals
  const EED_CSS = `
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
button { font: inherit; color: inherit; cursor: pointer; border: 0; background: none; padding: 0; }
:focus-visible { outline: 2px solid #b4befe; outline-offset: 2px; }

.panel, .orb, .auto, .overlay {
  font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
  color: #cdd6f4; pointer-events: auto; font-variant-numeric: tabular-nums;
}

.panel {
  position: fixed; display: flex; flex-direction: column;
  min-width: 290px; max-height: calc(100vh - 16px);
  background: rgba(30, 30, 46, 0.94); border: 1px solid rgba(205, 214, 244, 0.10);
  border-radius: 16px; box-shadow: 0 16px 48px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(10px); overflow: hidden; font-size: 12.5px;
}
.head {
  display: flex; align-items: center; gap: 8px; padding: 12px 12px 10px 14px;
  cursor: grab; touch-action: none; user-select: none;
}
.head:active { cursor: grabbing; }
.head-text { flex: 1; min-width: 0; }
.head-title { font-weight: 700; font-size: 13.5px; }
.head-sub { color: #a6adc8; font-size: 11.5px; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.model-pill {
  flex: none; font-size: 11px; font-weight: 600; color: #cba6f7;
  background: rgba(203, 166, 247, 0.14); border: 1px solid rgba(203, 166, 247, 0.24);
  padding: 2px 8px; border-radius: 999px; max-width: 118px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  transition: background 0.15s ease;
}
.model-pill:hover { background: rgba(203, 166, 247, 0.24); }
.sync { flex: none; font-size: 11px; color: #89b4fa; background: rgba(137, 180, 250, 0.12); padding: 3px 8px; border-radius: 999px; }
.icon-btn { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; color: #a6adc8; flex: none; }
.icon-btn:hover { background: #313244; color: #cdd6f4; }

.ring {
  --p: 0; --c: #89b4fa; position: relative; flex: none; width: 40px; height: 40px;
  border-radius: 50%; display: grid; place-items: center; font-weight: 700; font-size: 10.5px;
  background: conic-gradient(var(--c) calc(var(--p) * 1%), #313244 0);
}
.ring::before { content: ""; position: absolute; inset: 4px; border-radius: 50%; background: #1e1e2e; }
.ring > span { position: relative; }

.tabs { display: flex; align-items: center; gap: 4px; padding: 0 10px 8px 12px; overflow-x: auto; scrollbar-width: none; }
.tabs::-webkit-scrollbar { display: none; }
.tab { flex: none; padding: 5px 8px; border-radius: 8px; color: #a6adc8; font-weight: 600; font-size: 12px; }
.tab b { font-weight: 600; margin-left: 4px; color: #6c7086; }
.tab:hover { background: rgba(49, 50, 68, 0.6); }
.tab[aria-selected="true"] { background: #313244; color: #cdd6f4; }
.tab[aria-selected="true"] b { color: #a6adc8; }
.tab-models { margin-left: auto; }
.clear { flex: none; padding: 5px 8px; border-radius: 8px; color: #a6adc8; font-weight: 600; font-size: 11.5px; }
.clear:hover { background: rgba(243, 139, 168, 0.14); color: #f38ba8; }
.clear.armed { background: #f38ba8; color: #11111b; }

.list {
  flex: 1; min-height: 0; overflow-y: auto; padding: 2px 10px 16px;
  display: flex; flex-direction: column; gap: 6px;
  scrollbar-width: thin; scrollbar-color: #45475a transparent;
}
.panel:not(.sized) .list { max-height: 380px; }
.empty { padding: 22px 16px 26px; text-align: center; color: #a6adc8; line-height: 1.5; }

.row {
  --c: #89b4fa; --cb: rgba(137, 180, 250, 0.14); flex: none;
  background: #181825; border: 1px solid #313244; border-radius: 10px;
  padding: 9px 11px 9px 13px; box-shadow: inset 3px 0 0 var(--c);
}
.row[data-state="done"] { --c: #a6e3a1; --cb: rgba(166, 227, 161, 0.14); }
.row[data-state="blocked"] { --c: #f38ba8; --cb: rgba(243, 139, 168, 0.14); border-color: rgba(243, 139, 168, 0.45); }
.row[data-state="model"] { --c: #cba6f7; --cb: rgba(203, 166, 247, 0.14); }
.row[data-state="uncached"] { --c: #6c7086; --cb: rgba(108, 112, 134, 0.16); }
.row[data-selected="true"] { border-color: rgba(166, 227, 161, 0.45); }

.row-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.name-wrap { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
.name { min-width: 0; text-align: left; font-weight: 600; color: #cdd6f4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.name:hover { color: #b4befe; }
.role-tag {
  flex: none; font-size: 10px; font-weight: 600; color: #a6adc8;
  background: #24273a; padding: 1px 6px; border-radius: 5px;
}
.pct { flex: none; font-weight: 700; color: var(--c); font-size: 11.5px; }
.bar { height: 6px; background: #11111b; border-radius: 3px; overflow: hidden; margin: 7px 0 6px; }
.bar > i { display: block; height: 100%; width: 0; background: var(--c); border-radius: 3px; transition: width 0.3s ease; }
.row-bot { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.chip { font-size: 10.5px; font-weight: 600; color: var(--c); background: var(--cb); padding: 2px 7px; border-radius: 999px; max-width: 56%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.time { flex: none; font-size: 11px; color: #a6adc8; }

.model-actions { display: flex; align-items: center; gap: 5px; flex: none; }
.act-btn {
  flex: none; font-size: 10.5px; font-weight: 600; padding: 2px 8px; border-radius: 6px;
  transition: background 0.15s ease, opacity 0.15s ease;
}
.act-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.use-model { color: #a6e3a1; background: rgba(166, 227, 161, 0.14); }
.use-model:hover:not(:disabled) { background: rgba(166, 227, 161, 0.26); }
.use-model.active { color: #11111b; background: #a6e3a1; cursor: default; }
.dl-model { color: #89b4fa; background: rgba(137, 180, 250, 0.14); }
.dl-model:hover:not(:disabled) { background: rgba(137, 180, 250, 0.26); }
.del-model { color: #f38ba8; background: rgba(243, 139, 168, 0.12); }
.del-model:hover:not(:disabled) { background: rgba(243, 139, 168, 0.25); }

.cat-head {
  flex: none; display: flex; align-items: center; justify-content: space-between;
  padding: 6px 2px 2px; margin-top: 2px;
  font-size: 11px; font-weight: 700; letter-spacing: 0.4px; text-transform: uppercase; color: #a6adc8;
}
.cat-head span:last-child { font-weight: 500; text-transform: none; letter-spacing: 0; color: #6c7086; font-size: 10.5px; }

.hw-banner {
  flex: none; background: rgba(49, 50, 68, 0.55); border: 1px solid #313244;
  border-radius: 10px; padding: 8px 10px; font-size: 11px; color: #bac2de; line-height: 1.45;
  display: flex; flex-direction: column; gap: 4px;
}
.hw-banner-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.hw-banner strong { color: #cba6f7; }
.auto-tier-btn {
  font-size: 10.5px; font-weight: 600; color: #89b4fa;
  background: rgba(137, 180, 250, 0.14); padding: 2px 7px; border-radius: 6px;
}
.auto-tier-btn:hover { background: rgba(137, 180, 250, 0.25); }

.grip { position: absolute; right: 0; bottom: 0; width: 20px; height: 20px; cursor: nwse-resize; touch-action: none; }
.grip::after { content: ""; position: absolute; right: 5px; bottom: 5px; width: 9px; height: 9px; border-right: 2px solid #89b4fa; border-bottom: 2px solid #89b4fa; border-bottom-right-radius: 3px; opacity: 0.8; }

.orb {
  --p: 0; --c: #89b4fa; position: fixed; left: 24px; bottom: 24px; width: 60px; height: 60px;
  border-radius: 50%; display: grid; place-items: center;
  background: conic-gradient(var(--c) calc(var(--p) * 1%), #313244 0);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4); transition: transform 0.12s ease;
}
.orb::before { content: ""; position: absolute; inset: 5px; border-radius: 50%; background: #1e1e2e; }
.orb:hover { transform: scale(1.06); }
.orb:active { transform: scale(0.96); }
.orb-body { position: relative; display: flex; flex-direction: column; align-items: center; line-height: 1.15; }
.orb-pct { font-size: 13px; font-weight: 700; color: var(--c); }
.orb-sub { font-size: 9.5px; color: #a6adc8; }
.orb-dot { position: absolute; top: 0; right: 0; width: 15px; height: 15px; border-radius: 50%; background: #f38ba8; border: 2px solid #1e1e2e; }

.auto {
  --dl-p: 0%;
  position: fixed; right: 24px; bottom: 24px; display: flex; align-items: center; gap: 10px;
  padding: 10px 18px; border-radius: 14px; font-weight: 700; font-size: 14px; letter-spacing: 0.2px;
  color: #cdd6f4; background: rgba(30, 30, 46, 0.94); border: 2px solid rgba(205, 214, 244, 0.14);
  backdrop-filter: blur(10px); box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35); user-select: none;
  overflow: hidden; transition: transform 0.12s ease, border-color 0.12s ease;
}
.auto::before {
  content: ""; position: absolute; left: 0; bottom: 0; height: 3px; width: var(--dl-p);
  background: linear-gradient(90deg, #cba6f7, #89b4fa); transition: width 0.2s ease;
}
.auto:hover { transform: translateY(-2px); border-color: rgba(205, 214, 244, 0.28); }
.auto:active { transform: scale(0.97); }
.auto.running { border-color: #89b4fa; animation: eed-border-pulse 1.6s ease-in-out infinite; }
.auto.downloading { border-color: #cba6f7; }
.auto-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; opacity: 0.35; position: relative; }
.auto.running .auto-dot { background: #89b4fa; opacity: 1; animation: eed-pulse 1.4s ease-in-out infinite; }
.auto.downloading .auto-dot { background: #cba6f7; opacity: 1; }
.auto-label { position: relative; }
@keyframes eed-pulse { 50% { transform: scale(1.6); opacity: 0.4; } }
@keyframes eed-border-pulse {
  0%, 100% { border-color: #89b4fa; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35), 0 0 0 0 rgba(137, 180, 250, 0.45); }
  50% { border-color: rgba(137, 180, 250, 0.3); box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35), 0 0 0 7px rgba(137, 180, 250, 0); }
}

.overlay { position: fixed; inset: 0; display: grid; place-items: center; padding: 16px; background: rgba(17, 17, 27, 0.7); backdrop-filter: blur(6px); }
.modal {
  --c: #a6e3a1; --cb: rgba(166, 227, 161, 0.14); width: min(420px, 100%);
  background: #1e1e2e; border: 1px solid #313244; border-radius: 18px; padding: 26px 26px 22px;
  text-align: center; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5); animation: eed-pop 0.22s ease-out;
}
.modal[data-tone="warn"] { --c: #f38ba8; --cb: rgba(243, 139, 168, 0.14); }
.modal-icon { width: 48px; height: 48px; margin: 0 auto 14px; border-radius: 50%; display: grid; place-items: center; background: var(--cb); color: var(--c); font-size: 24px; font-weight: 700; }
.modal h2 { margin: 0 0 8px; font-size: 19px; }
.modal p { margin: 0 0 8px; color: #a6adc8; font-size: 13.5px; line-height: 1.55; }
.modal p strong { color: #cdd6f4; }
.modal-btn { margin-top: 14px; padding: 10px 26px; border-radius: 10px; font-weight: 700; font-size: 14px; color: #11111b; background: var(--c); }
@keyframes eed-pop { from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: scale(1); } }

@media (max-width: 480px) {
  .auto { right: 12px; bottom: 12px; padding: 10px 16px; }
  .orb { left: 12px; bottom: 12px; }
}
`;

  let eedHost = null;
  let eedRoot = null;
  const eedUI = {
    panel: null,
    orb: null,
    auto: null,
    rows: new Map(),
    titles: new Map(),
    filter: "all",
    clearTimer: null,
  };

  const eedClamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  function eedEl(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function eedSetText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function eedFmtTime(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const p = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
  }

  function eedFmtBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b <= 0) return "0 MB";
    if (b >= 1024 * 1024 * 1024) {
      return (b / (1024 * 1024 * 1024)).toFixed(2) + " GB";
    }
    return Math.round(b / (1024 * 1024)) + " MB";
  }

  function eedTaskState(task) {
    if (task.status && String(task.status).includes("Unfinishable"))
      return "blocked";
    if (Number(task.percent) >= 100) return "done";
    return "active";
  }

  function eedStats(tasks, ids) {
    let done = 0,
      blocked = 0,
      sum = 0;
    ids.forEach((id) => {
      const t = tasks[id] || {};
      const s = eedTaskState(t);
      if (s === "done") done++;
      else if (s === "blocked") blocked++;
      sum += Math.min(100, Number(t.percent) || 0);
    });
    const count = ids.length;
    return {
      count,
      done,
      blocked,
      active: count - done - blocked,
      overall: count ? Math.round(sum / count) : 0,
    };
  }

  function eedReadPos() {
    try {
      return JSON.parse(sessionStorage.getItem(WIDGET_POS_KEY) || "{}") || {};
    } catch (_) {
      return {};
    }
  }

  function eedWritePos(patch) {
    try {
      sessionStorage.setItem(
        WIDGET_POS_KEY,
        JSON.stringify({ ...eedReadPos(), ...patch }),
      );
    } catch (_) {}
  }

  function injectStyles() {
    if (eedHost) return;
    eedHost = document.createElement("div");
    eedHost.id = "eedRoot";
    eedHost.style.cssText =
      "all: initial; position: fixed; inset: 0; z-index: 2147483000; pointer-events: none;";
    eedRoot = eedHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = EED_CSS;
    eedRoot.appendChild(style);
    (document.body || document.documentElement).appendChild(eedHost);
  }

  function getLessonTitleFromDOM(itemId) {
    try {
      if (!itemId) return null;
      const link = document.querySelector(
        `#sidebar a[href*="/${itemId}"], a[href*="/${itemId}"]`,
      );
      if (!link) return null;

      const itemSpan = link.querySelector("span");
      const itemTitle = (
        itemSpan ? itemSpan.textContent : link.textContent
      ).trim();

      const sidebarItem = link.closest(".sidebar-item");
      let unitTitle = "";
      if (sidebarItem) {
        const mainHeader = sidebarItem.querySelector(".menu-main");
        if (mainHeader) unitTitle = mainHeader.textContent.trim();
      }
      return unitTitle ? `${unitTitle} - ${itemTitle}` : itemTitle;
    } catch (_) {
      return null;
    }
  }

  function eedTitleFor(id, task) {
    let title = eedUI.titles.get(id);
    if (!title) {
      title = getLessonTitleFromDOM(id);
      if (title) eedUI.titles.set(id, title);
    }
    return title || task.title || "Lesson " + id;
  }

  function eedRevealLesson(id) {
    try {
      const link = document.querySelector(`a[href*="/${id}"]`);
      if (link) link.scrollIntoView({ block: "center", behavior: "smooth" });
    } catch (_) {}
  }

  function eedClampPanel() {
    const p = eedUI.panel;
    const left = eedClamp(
      p.offsetLeft,
      8,
      Math.max(8, window.innerWidth - p.offsetWidth - 8),
    );
    const top = eedClamp(
      p.offsetTop,
      8,
      Math.max(8, window.innerHeight - p.offsetHeight - 8),
    );
    p.style.left = left + "px";
    p.style.top = top + "px";
  }

  function eedPlacePanel() {
    const p = eedUI.panel;
    const saved = eedReadPos();
    const w = eedClamp(
      parseInt(saved.width, 10) || 400,
      290,
      Math.max(290, window.innerWidth - 16),
    );
    p.style.width = w + "px";

    const savedH = parseInt(saved.height, 10);
    p.classList.toggle("sized", Number.isFinite(savedH));
    p.style.height = Number.isFinite(savedH)
      ? eedClamp(savedH, 200, window.innerHeight - 16) + "px"
      : "";

    const h = p.offsetHeight;
    const left = Number.isFinite(parseInt(saved.left, 10))
      ? parseInt(saved.left, 10)
      : 24;
    const top = Number.isFinite(parseInt(saved.top, 10))
      ? parseInt(saved.top, 10)
      : window.innerHeight - h - 24;
    p.style.left = left + "px";
    p.style.top = top + "px";
    eedClampPanel();
  }

  function eedBindDrag(panel, handle) {
    let dragging = false,
      sx = 0,
      sy = 0,
      ox = 0,
      oy = 0;
    handle.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      ox = panel.offsetLeft;
      oy = panel.offsetTop;
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const left = eedClamp(
        ox + e.clientX - sx,
        0,
        Math.max(0, window.innerWidth - panel.offsetWidth),
      );
      const top = eedClamp(
        oy + e.clientY - sy,
        0,
        Math.max(0, window.innerHeight - panel.offsetHeight),
      );
      panel.style.left = left + "px";
      panel.style.top = top + "px";
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      eedWritePos({ left: panel.offsetLeft, top: panel.offsetTop });
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  function eedBindResize(panel, grip) {
    let resizing = false,
      sx = 0,
      sy = 0,
      sw = 0,
      sh = 0;
    grip.addEventListener("pointerdown", (e) => {
      resizing = true;
      sx = e.clientX;
      sy = e.clientY;
      sw = panel.offsetWidth;
      sh = panel.offsetHeight;
      grip.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    grip.addEventListener("pointermove", (e) => {
      if (!resizing) return;
      const maxW = Math.max(290, window.innerWidth - panel.offsetLeft - 8);
      const maxH = Math.max(200, window.innerHeight - panel.offsetTop - 8);
      panel.classList.add("sized");
      panel.style.width = eedClamp(sw + e.clientX - sx, 290, maxW) + "px";
      panel.style.height = eedClamp(sh + e.clientY - sy, 200, maxH) + "px";
    });
    const end = () => {
      if (!resizing) return;
      resizing = false;
      eedWritePos({ width: panel.offsetWidth, height: panel.offsetHeight });
    };
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  }

  function eedEnsureUI() {
    injectStyles();
    if (eedUI.panel) return;

    const panel = eedEl("section", "panel");
    panel.hidden = true;
    panel.setAttribute("aria-label", "Video progress");
    panel.innerHTML = `
    <header class="head">
      <div class="ring"><span class="ring-pct">0%</span></div>
      <div class="head-text">
        <div class="head-title">Video progress</div>
        <div class="head-sub"></div>
      </div>
      <button class="model-pill" type="button" title="Selected AI model"></button>
      <span class="sync" title="Time until next sync"></span>
      <button class="icon-btn min" type="button" aria-label="Minimize" title="Minimize">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
    </header>
    <div class="tabs" role="tablist">
      <button class="tab" role="tab" type="button" data-f="all"><span>All</span><b>0</b></button>
      <button class="tab" role="tab" type="button" data-f="active"><span>Running</span><b>0</b></button>
      <button class="tab" role="tab" type="button" data-f="done"><span>Done</span><b>0</b></button>
      <button class="tab" role="tab" type="button" data-f="blocked"><span>Blocked</span><b>0</b></button>
      <button class="clear" type="button">Clear all</button>
      <button class="tab tab-models" role="tab" type="button" data-f="models"><span>Models</span><b>0/6</b></button>
    </div>
    <div class="empty" hidden></div>
    <div class="list"></div>
    <div class="grip" title="Drag to resize"></div>
  `;
    eedRoot.appendChild(panel);

    const orb = eedEl("button", "orb");
    orb.type = "button";
    orb.hidden = true;
    orb.innerHTML = `
    <span class="orb-body"><span class="orb-pct">0%</span><span class="orb-sub">0 vid</span></span>
    <span class="orb-dot" hidden></span>
  `;
    eedRoot.appendChild(orb);

    Object.assign(eedUI, {
      panel,
      orb,
      ring: panel.querySelector(".ring"),
      ringPct: panel.querySelector(".ring-pct"),
      sub: panel.querySelector(".head-sub"),
      modelPill: panel.querySelector(".model-pill"),
      sync: panel.querySelector(".sync"),
      list: panel.querySelector(".list"),
      empty: panel.querySelector(".empty"),
      clearBtn: panel.querySelector(".clear"),
      tabs: Object.fromEntries(
        [...panel.querySelectorAll(".tab")].map((b) => [b.dataset.f, b]),
      ),
      orbPct: orb.querySelector(".orb-pct"),
      orbSub: orb.querySelector(".orb-sub"),
      orbDot: orb.querySelector(".orb-dot"),
    });

    eedBindDrag(panel, panel.querySelector(".head"));
    eedBindResize(panel, panel.querySelector(".grip"));

    eedUI.modelPill.addEventListener("click", (e) => {
      e.stopPropagation();
      eedUI.filter = "models";
      refreshDownloadedModelsList();
      renderProgressionWidget();
    });

    panel.querySelector(".min").addEventListener("click", () => {
      sessionStorage.setItem(WIDGET_MIN_KEY, "1");
      renderProgressionWidget();
    });
    orb.addEventListener("click", () => {
      sessionStorage.setItem(WIDGET_MIN_KEY, "0");
      renderProgressionWidget();
    });

    Object.values(eedUI.tabs).forEach((btn) =>
      btn.addEventListener("click", () => {
        eedUI.filter = btn.dataset.f;
        if (eedUI.filter === "models") {
          refreshDownloadedModelsList();
        }
        renderProgressionWidget();
      }),
    );

    eedUI.clearBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = eedUI.clearBtn;
      if (btn.classList.contains("armed")) {
        clearTimeout(eedUI.clearTimer);
        btn.classList.remove("armed");
        btn.textContent = "Clear all";
        clearAllTasks();
        return;
      }
      btn.classList.add("armed");
      btn.textContent = "Click to confirm";
      eedUI.clearTimer = setTimeout(() => {
        btn.classList.remove("armed");
        btn.textContent = "Clear all";
      }, 3000);
    });

    window.addEventListener("resize", () => {
      if (!eedUI.panel.hidden) eedClampPanel();
    });
  }

  function eedCreateRow(id) {
    const row = eedEl("article", "row");
    const top = eedEl("div", "row-top");
    const name = eedEl("button", "name");
    name.type = "button";
    const pct = eedEl("span", "pct");
    top.append(name, pct);

    const bar = eedEl("div", "bar");
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    const fill = document.createElement("i");
    bar.appendChild(fill);

    const bot = eedEl("div", "row-bot");
    const chip = eedEl("span", "chip");
    const time = eedEl("span", "time");
    bot.append(chip, time);

    row.append(top, bar, bot);
    name.addEventListener("click", () => eedRevealLesson(id));
    row._r = { name, pct, bar, fill, chip, time };
    return row;
  }

  function eedUpdateRow(row, id, task, state) {
    const r = row._r;
    const percent = Math.min(100, Math.max(0, Number(task.percent) || 0));
    const title = eedTitleFor(id, task);

    if (row.dataset.state !== state) row.dataset.state = state;
    eedSetText(r.name, title);
    if (r.name.title !== title) r.name.title = title;
    eedSetText(r.pct, Math.round(percent) + "%");
    r.fill.style.width = percent + "%";
    r.bar.setAttribute("aria-valuenow", String(Math.round(percent)));
    eedSetText(r.chip, task.status || "Waiting");
    eedSetText(
      r.time,
      `${eedFmtTime(task.viewTime)} / ${eedFmtTime(task.fullTime)}`,
    );
  }

  function eedBuildModelCard(item) {
    const cacheInfo = downloadedModelsMap.get(item.repoId);
    const isDownloaded = Boolean(cacheInfo?.isDownloaded);
    const isDownloading =
      activeDownloadState && activeDownloadState.repoId === item.repoId;
    const isAnyDownloading = Boolean(activeDownloadState);
    const isMain = item.category === "main";
    const isSelectedMain =
      isMain && activeModelProfile.textModel === item.repoId;
    const isActiveVision =
      !isMain &&
      item.engine === "vision" &&
      activeModelProfile.visionModel === item.repoId;

    const pct = isDownloading
      ? activeDownloadState.percent
      : isDownloaded
        ? 100
        : 0;

    const sizeDisplay = isDownloading
      ? `${pct}%`
      : isDownloaded && cacheInfo.totalBytes > 0
        ? eedFmtBytes(cacheInfo.totalBytes)
        : `~${eedFmtBytes(item.approxBytes)}`;

    const row = eedEl("article", "row");
    row.dataset.state = isDownloading
      ? "active"
      : isSelectedMain
        ? "done"
        : isDownloaded
          ? "model"
          : "uncached";
    if (isSelectedMain) row.dataset.selected = "true";

    const top = eedEl("div", "row-top");
    const nameWrap = eedEl("div", "name-wrap");
    const name = eedEl("span", "name", item.label);
    name.title = item.repoId;
    const roleTag = eedEl("span", "role-tag", item.roleTag);
    nameWrap.append(name, roleTag);

    const pctEl = eedEl("span", "pct", sizeDisplay);
    pctEl.title = isDownloaded
      ? `Cached size (${sizeDisplay}) • Approx: ~${eedFmtBytes(item.approxBytes)}`
      : `Approximate download size: ~${eedFmtBytes(item.approxBytes)}`;
    top.append(nameWrap, pctEl);

    const bar = eedEl("div", "bar");
    const fill = document.createElement("i");
    fill.style.width = `${pct}%`;
    bar.appendChild(fill);

    const bot = eedEl("div", "row-bot");
    let badgeText = "Not Downloaded";
    if (isDownloading) {
      badgeText = activeDownloadState.compiling
        ? `Compiling (${activeModelProfile.device.toUpperCase()})...`
        : `Downloading (${eedFmtBytes(activeDownloadState.loadedBytes)})`;
    } else if (isSelectedMain) {
      badgeText = isDownloaded ? "Active Main • Cached" : "Active Main";
    } else if (isActiveVision) {
      badgeText = isDownloaded ? "Active Vision • Cached" : "Active Vision";
    } else if (item.engine === "ocr") {
      badgeText = isDownloaded ? "OCR Ready • Cached" : "Built-in OCR";
    } else if (isDownloaded) {
      badgeText = "Cached";
    }
    const chip = eedEl("span", "chip", badgeText);

    const actions = eedEl("div", "model-actions");

    if (isMain) {
      const useBtn = eedEl(
        "button",
        "act-btn use-model" + (isSelectedMain ? " active" : ""),
        isSelectedMain ? "Selected" : "Use",
      );
      useBtn.type = "button";
      useBtn.disabled = isSelectedMain;
      useBtn.title = isSelectedMain
        ? "Currently selected Main model"
        : `Set ${item.label} as the Main quiz model`;
      useBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        selectMainModel(item.repoId);
      });
      actions.appendChild(useBtn);
    }

    if (!isDownloading) {
      if (!isDownloaded) {
        const dlBtn = eedEl("button", "act-btn dl-model", "Download");
        dlBtn.type = "button";
        dlBtn.disabled = isAnyDownloading;
        dlBtn.title = `Download ${item.label} (~${eedFmtBytes(item.approxBytes)})`;
        dlBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          downloadModelById(item.repoId);
        });
        actions.appendChild(dlBtn);
      } else {
        const delBtn = eedEl("button", "act-btn del-model", "Delete");
        delBtn.type = "button";
        delBtn.disabled = isAnyDownloading;
        delBtn.title = `Delete ${item.label} from browser cache`;
        delBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          delBtn.textContent = "...";
          delBtn.disabled = true;
          await deleteCachedModel(item.repoId);
        });
        actions.appendChild(delBtn);
      }
    }

    bot.append(chip, actions);
    row.append(top, bar, bot);
    return row;
  }

  function eedRenderModelsTab(ui) {
    for (const [id, row] of ui.rows) {
      row.remove();
      ui.rows.delete(id);
    }

    ui.empty.hidden = true;
    ui.list.hidden = false;
    ui.list.innerHTML = "";

    const banner = eedEl("div", "hw-banner");
    const bannerTop = eedEl("div", "hw-banner-top");
    const hwInfo = eedEl("span");
    hwInfo.innerHTML = `Tier: <strong>${activeModelProfile.tier.toUpperCase()}</strong> (${activeModelProfile.device.toUpperCase()} • ${activeModelProfile.cores}c • ${activeModelProfile.ramGb || "?"}GB)`;
    bannerTop.appendChild(hwInfo);

    if (activeModelProfile.isManualMain) {
      const resetBtn = eedEl("button", "auto-tier-btn", "Auto-detect");
      resetBtn.type = "button";
      resetBtn.title = "Reset Main model back to automatic hardware selection";
      resetBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        resetMainModelToAuto();
      });
      bannerTop.appendChild(resetBtn);
    }

    const activeLine = eedEl("div");
    activeLine.innerHTML = `Main: <strong>${activeModelProfile.textLabel}</strong>${activeModelProfile.isManualMain ? " (Manual)" : " (Auto)"} • Vision: <strong>${activeModelProfile.visionLabel}</strong>`;
    banner.append(bannerTop, activeLine);
    ui.list.appendChild(banner);

    const mainHead = eedEl("div", "cat-head");
    mainHead.innerHTML = `<span>Main Models</span><span>Quiz reasoning & math</span>`;
    ui.list.appendChild(mainHead);

    AI_CONFIG.modelCatalog
      .filter((m) => m.category === "main")
      .forEach((item) => ui.list.appendChild(eedBuildModelCard(item)));

    const miscHead = eedEl("div", "cat-head");
    miscHead.innerHTML = `<span>Misc Models</span><span>Diagram, chart & text in picture</span>`;
    ui.list.appendChild(miscHead);

    AI_CONFIG.modelCatalog
      .filter((m) => m.category === "misc")
      .forEach((item) => ui.list.appendChild(eedBuildModelCard(item)));
  }

  function eedRenderOrb(stats) {
    const o = eedUI.orb;
    const allDone = stats.count > 0 && stats.done === stats.count;
    o.style.setProperty("--p", stats.overall);
    o.style.setProperty("--c", allDone ? "#a6e3a1" : "#89b4fa");
    eedSetText(eedUI.orbPct, stats.overall + "%");
    eedSetText(eedUI.orbSub, stats.count + " vid");
    eedUI.orbDot.hidden = stats.blocked === 0;
    const label =
      `Show video progress: ${stats.overall}% across ${stats.count} videos` +
      (stats.blocked ? `, ${stats.blocked} blocked` : "");
    o.setAttribute("aria-label", label);
    o.title = label;
  }

  function eedRenderPanel(tasks, ids, stats) {
    const ui = eedUI;
    const allDone = stats.count > 0 && stats.done === stats.count;

    ui.ring.style.setProperty("--p", stats.overall);
    ui.ring.style.setProperty("--c", allDone ? "#a6e3a1" : "#89b4fa");
    eedSetText(ui.ringPct, stats.overall + "%");

    eedSetText(
      ui.sub,
      stats.count === 0
        ? "Queue is empty"
        : `${stats.active} running, ${stats.done} done` +
            (stats.blocked ? `, ${stats.blocked} blocked` : ""),
    );

    const modelBadgeText = activeDownloadState
      ? activeDownloadState.compiling
        ? `${activeDownloadState.label} Init...`
        : `${activeDownloadState.label} ${activeDownloadState.percent}%`
      : activeModelProfile.activeLabel;
    eedSetText(ui.modelPill, modelBadgeText);
    ui.modelPill.title = `Tier: ${activeModelProfile.tier.toUpperCase()} (${activeModelProfile.device}) | Main: ${activeModelProfile.textLabel} | Vision: ${activeModelProfile.visionLabel}`;

    eedSetText(
      ui.sync,
      typeof syncCountdownSec !== "undefined"
        ? `Sync ${syncCountdownSec}s`
        : "",
    );
    ui.sync.hidden = typeof syncCountdownSec === "undefined";

    if (ui.filter === "blocked" && stats.blocked === 0) ui.filter = "all";
    const downloadedCount = AI_CONFIG.modelCatalog.filter(
      (m) => downloadedModelsMap.get(m.repoId)?.isDownloaded,
    ).length;

    const counts = {
      all: String(stats.count),
      active: String(stats.active),
      done: String(stats.done),
      blocked: String(stats.blocked),
      models: `${downloadedCount}/${AI_CONFIG.modelCatalog.length}`,
    };
    for (const [f, btn] of Object.entries(ui.tabs)) {
      eedSetText(btn.querySelector("b"), counts[f] ?? "0");
      btn.setAttribute("aria-selected", String(ui.filter === f));
    }
    ui.tabs.blocked.hidden = stats.blocked === 0;
    ui.clearBtn.hidden = stats.count === 0 || ui.filter === "models";

    if (ui.filter === "models") {
      eedRenderModelsTab(ui);
      return;
    }

    if (ui.rows.size === 0 && ui.list.children.length > 0) {
      ui.list.innerHTML = "";
    }

    const rank = { active: 0, blocked: 1, done: 2 };
    const entries = ids
      .map((id, i) => ({ id, i, task: tasks[id] || {} }))
      .map((e) => ({ ...e, state: eedTaskState(e.task) }))
      .filter((e) => ui.filter === "all" || e.state === ui.filter)
      .sort((a, b) => rank[a.state] - rank[b.state] || a.i - b.i);

    const keep = new Set(entries.map((e) => e.id));
    for (const [id, row] of ui.rows) {
      if (!keep.has(id)) {
        row.remove();
        ui.rows.delete(id);
      }
    }

    const isEmpty = entries.length === 0;
    ui.empty.hidden = !isEmpty;
    ui.list.hidden = isEmpty;
    if (isEmpty) {
      eedSetText(
        ui.empty,
        stats.count === 0
          ? "No videos in the queue. Start auto-run and they will show up here."
          : "No videos in this view.",
      );
    }

    entries.forEach((e, idx) => {
      let row = ui.rows.get(e.id);
      if (!row) {
        row = eedCreateRow(e.id);
        ui.rows.set(e.id, row);
      }
      eedUpdateRow(row, e.id, e.task, e.state);
      if (ui.list.children[idx] !== row) {
        ui.list.insertBefore(row, ui.list.children[idx] || null);
      }
    });
  }

  function renderProgressionWidget() {
    eedEnsureUI();
    const tasks = getStoredTasks() || {};
    const ids = Object.keys(tasks);
    const stats = eedStats(tasks, ids);
    const minimized = sessionStorage.getItem(WIDGET_MIN_KEY) === "1";

    eedRenderOrb(stats);
    eedRenderPanel(tasks, ids, stats);

    if (minimized) {
      eedUI.panel.hidden = true;
      eedUI.orb.hidden = false;
    } else {
      const wasHidden = eedUI.panel.hidden;
      eedUI.orb.hidden = true;
      eedUI.panel.hidden = false;
      if (wasHidden) eedPlacePanel();
    }
  }

  function markItemCompletedInDOM(itemId) {
    try {
      const el = document.querySelector(`a[href*="${itemId}"]`);
      if (el) {
        el.style.opacity = "0.75";
        el.style.borderLeft = "4px solid #a6e3a1";
      }
    } catch (_) {}
  }

  function setAutoBtnText(text) {
    const label = eedUI.auto && eedUI.auto.querySelector(".auto-label");
    if (label) label.textContent = text;
  }

  function setAutoBtnDownloadProgress(percent, labelText) {
    const btn = eedUI.auto;
    if (!btn) return;
    if (percent === null || percent === undefined) {
      btn.classList.remove("downloading");
      btn.style.setProperty("--dl-p", "0%");
      return;
    }
    btn.classList.add("downloading");
    btn.style.setProperty("--dl-p", `${eedClamp(percent, 0, 100)}%`);
    if (labelText) setAutoBtnText(labelText);
  }

  function updateAutoBtnUI() {
    const btn = eedUI.auto;
    if (!btn) return;
    const isAuto = !!sessionStorage.getItem(AUTO_RUN_KEY);
    btn.classList.toggle("running", isAuto);
    btn.setAttribute("aria-pressed", String(isAuto));
    if (activeDownloadState) {
      if (activeDownloadState.compiling) {
        setAutoBtnDownloadProgress(
          100,
          `Compiling ${activeDownloadState.label} (${activeModelProfile.device.toUpperCase()})...`,
        );
      } else {
        const sizeText =
          activeDownloadState.totalBytes > 0
            ? ` (${eedFmtBytes(activeDownloadState.loadedBytes)} / ${eedFmtBytes(activeDownloadState.totalBytes)})`
            : "";
        setAutoBtnDownloadProgress(
          activeDownloadState.percent,
          `Downloading ${activeDownloadState.label}: ${activeDownloadState.percent}%${sizeText}`,
        );
      }
    } else {
      setAutoBtnDownloadProgress(null);
      setAutoBtnText(isAuto ? "Stop auto-run" : "Auto-complete course");
    }
  }

  function addAutoButton() {
    injectStyles();
    if (eedUI.auto) return;
    const btn = eedEl("button", "auto");
    btn.type = "button";
    btn.innerHTML = `<span class="auto-dot" aria-hidden="true"></span><span class="auto-label"></span><span class="auto-dot" aria-hidden="true"></span>`;
    eedRoot.appendChild(btn);
    eedUI.auto = btn;
    updateAutoBtnUI();

    btn.addEventListener("click", () => {
      if (sessionStorage.getItem(AUTO_RUN_KEY)) {
        sessionStorage.removeItem(AUTO_RUN_KEY);
        isTaskRunning = false;
        activeDownloadState = null;
        updateAutoBtnUI();
      } else {
        sessionStorage.setItem(AUTO_RUN_KEY, "1");
        updateAutoBtnUI();
        executeCurrentTask();
      }
    });
  }

  function eedShowModal({ tone, icon, title, bodyNodes, button }) {
    injectStyles();
    const overlay = eedEl("div", "overlay");
    const modal = eedEl("div", "modal");
    modal.dataset.tone = tone;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");

    const heading = eedEl("h2", null, title);
    heading.id = "eedModalTitle";
    modal.setAttribute("aria-labelledby", "eedModalTitle");

    const ico = eedEl("div", "modal-icon", icon);
    ico.setAttribute("aria-hidden", "true");
    const btn = eedEl("button", "modal-btn", button);
    btn.type = "button";

    modal.append(ico, heading, ...bodyNodes, btn);
    overlay.appendChild(modal);
    eedRoot.appendChild(overlay);

    const onKey = (e) => {
      if (e.key === "Escape") close();
    };
    const close = () => {
      overlay.remove();
      document.removeEventListener("keydown", onKey, true);
    };
    btn.addEventListener("click", close);
    overlay.addEventListener("pointerdown", (e) => {
      if (e.target === overlay) close();
    });
    document.addEventListener("keydown", onKey, true);
    btn.focus();
  }

  function showUnfinishablePopup(lessonTitle) {
    const p1 = eedEl("p");
    p1.append(
      "The video in ",
      eedEl("strong", null, lessonTitle || "the current lesson"),
      " is missing, broken, or unavailable on the server, so auto-run can\u2019t continue.",
    );
    const p2 = eedEl(
      "p",
      null,
      "Open the lesson to check the video, then start auto-run again.",
    );
    eedShowModal({
      tone: "warn",
      icon: "!",
      title: "Can\u2019t finish this course automatically",
      bodyNodes: [p1, p2],
      button: "Dismiss",
    });
  }

  function showCompletionPopup() {
    eedShowModal({
      tone: "ok",
      icon: "\u2713",
      title: "Course completed",
      bodyNodes: [],
      button: "Done",
    });
  }
  // #endregion

  // #region Background Heartbeat Pulse Loop
  function startGlobalBackgroundPulseLoop() {
    setInterval(() => {
      const tasks = getStoredTasks();
      const hasActiveVideos = Object.values(tasks).some(
        (t) =>
          t &&
          t.percent < 100 &&
          t.status !== "Completed" &&
          !t.status.includes("Unfinishable"),
      );

      if (!hasActiveVideos) {
        syncCountdownSec = 30;
        return;
      }

      syncCountdownSec--;
      if (syncCountdownSec < 0) syncCountdownSec = 30;
      renderProgressionWidget();
    }, 1000);

    setInterval(async () => {
      const tasks = getStoredTasks();
      const taskKeys = Object.keys(tasks);
      if (taskKeys.length === 0) return;

      const activeTasks = Object.values(tasks).filter(
        (t) =>
          t &&
          t.percent < 100 &&
          t.status !== "Completed" &&
          !t.status.includes("Unfinishable"),
      );

      if (activeTasks.length === 0) return;

      syncCountdownSec = 30;

      let tokens = {};
      try {
        tokens = getTokens();
      } catch (_) {}

      if (!tokens.auth) return;

      const now = Date.now();
      let modified = false;

      for (const id of taskKeys) {
        const task = tasks[id];
        if (
          task.percent >= 100 &&
          task.completedAt &&
          now - task.completedAt >= CLEAR_COMPLETED_DELAY_MS
        ) {
          delete tasks[id];
          modified = true;
        }
      }

      if (modified) {
        saveStoredTasks(tasks);
        renderProgressionWidget();
      }

      const remainingKeys = Object.keys(tasks);

      for (const id of remainingKeys) {
        const task = tasks[id];
        if (
          task.percent >= 100 ||
          task.status === "Completed" ||
          task.status.includes("Unfinishable")
        )
          continue;

        const targetLessonId =
          task.lessonid || sniffedHeartbeatPayload?.lessonid || id;
        if (!targetLessonId || isNaN(Number(targetLessonId))) {
          task.status = "Skipped (Bad Lesson ID)";
          tasks[id] = task;
          continue;
        }

        try {
          const reqHeaders = {
            accept: "application/json, text/plain, */*",
            "content-type": "application/json",
            authorization: `Bearer ${tokens.auth}`,
            "x-xsrf-token": tokens.xsrf,
            "x-csrf-token":
              capturedHeaders["x-csrf-token"] ||
              document
                .querySelector('meta[name="csrf-token"]')
                ?.getAttribute("content") ||
              "",
            "app-time": String(Math.floor(Date.now() / 1000)),
          };

          const appNoHeader =
            capturedHeaders["app-no"] ||
            document
              .querySelector('meta[name="app-no"]')
              ?.getAttribute("content");
          if (appNoHeader) reqHeaders["app-no"] = appNoHeader;

          const currentPos = Number(task.position ?? task.viewTime ?? 0);
          const nextPosition =
            task.fullTime > 0
              ? Math.min(Number(task.fullTime), currentPos + 30)
              : currentPos + 30;

          const hbRes = await _origFetch(
            "https://e-ed.e-tech.ac.th/api/heartbeat",
            {
              method: "POST",
              headers: reqHeaders,
              body: JSON.stringify({
                lessonid: Number(targetLessonId),
                itemid: String(id),
                recid: Number(task.recid),
                position: nextPosition,
              }),
            },
          );

          if (hbRes.status === 429) {
            task.status = "Rate Limited (429)";
            tasks[id] = task;
            saveStoredTasks(tasks);
            renderProgressionWidget();
            await new Promise((r) => setTimeout(r, 8000));
            continue;
          }

          const hbData = await hbRes.json().catch(() => null);
          if (hbData && hbData.success) {
            task.percent = hbData.percent ?? task.percent;
            task.viewTime = hbData.view_time ?? task.viewTime;
            task.fullTime = hbData.full_time ?? task.fullTime;
            task.position = Math.max(
              nextPosition,
              Number(hbData.view_time ?? 0),
            );
            task.status = "Pulsing API...";

            if (task.percent >= 100 || hbData.item_complete === "Y") {
              task.percent = 100;
              task.status = "Completed";
              if (!task.completedAt) task.completedAt = Date.now();
              markItemCompletedInDOM(id);

              await _origFetch(
                "https://e-ed.e-tech.ac.th/api/Stop-TopicTracking",
                {
                  method: "POST",
                  headers: reqHeaders,
                  body: JSON.stringify({
                    recid: Number(task.recid),
                    itemid: String(id),
                    courseid: Number(task.subjectId),
                    openid: Number(task.openid),
                    lessonid: Number(targetLessonId),
                    percent: 100,
                    status: "completed",
                  }),
                },
              ).catch(() => {});
            }
          } else if (hbData && hbData.success === false) {
            task.status = "Unfinishable Error";
          }
        } catch (_) {
          task.status = "Error";
        }

        tasks[id] = task;
        await new Promise((r) => setTimeout(r, 2000));
      }

      saveStoredTasks(tasks);
      renderProgressionWidget();
    }, 30000);
  }
  // #endregion

  // #region DOM Helpers, OCR, Math & Course Navigation
  function getSubjectId() {
    let m = location.href.match(/subject\/(\d+)/);
    if (m) return m[1];
    const link = document.querySelector('a[href*="/subject/"]');
    if (link) {
      m = link.getAttribute("href").match(/subject\/(\d+)/);
      if (m) return m[1];
    }
    return null;
  }

  function getCurrentLessonIdFromUrl() {
    const match = location.href.match(/(?:topic|quiz)\/(\d+)/);
    return match ? match[1] : null;
  }

  function hasDocumentContent() {
    return !!(
      document.querySelector("#vuePdfApp") ||
      document.querySelector(".vue-pdf") ||
      document.querySelector(".tempnail img") ||
      document.querySelector(".card-body img") ||
      document.querySelector("iframe[src*='.pdf']") ||
      document.querySelector("iframe[src*='officeapps.live.com']") ||
      document.querySelector("iframe[src*='/Document/']") ||
      document.querySelector('a[href*="/Document/CourseId/"]') ||
      document.querySelector('a[href*=".docx"]')
    );
  }

  function normalizeText(html) {
    if (!html) return "";
    return new DOMParser()
      .parseFromString(html, "text/html")
      .body.textContent.trim()
      .replace(/\s+/g, " ");
  }

  function triggerInputSelection(choiceElem) {
    if (!choiceElem) return false;
    const itemContainer = choiceElem.closest(".option-item") || choiceElem;
    itemContainer.style.border = "2px solid #a6e3a1";
    itemContainer.style.borderRadius = "6px";
    itemContainer.click();
    return true;
  }

  function selectChoiceByIndexInDOM(choiceIndex) {
    const items = document.querySelectorAll(".options .option-item");
    if (choiceIndex >= 0 && items[choiceIndex]) {
      return triggerInputSelection(items[choiceIndex]);
    }
    return false;
  }

  function smartClickNext(maxWait = 600) {
    return new Promise((resolve) => {
      const tryFind = () => {
        const found = [
          ...document.querySelectorAll("button:not([disabled])"),
        ].find((b) =>
          /next|ถัดไป|ต่อไป/i.test(b.innerText || b.textContent || ""),
        );
        if (found) {
          found.click();
          return true;
        }
        return false;
      };
      if (tryFind()) return resolve(true);
      const start = Date.now();
      const iv = setInterval(() => {
        if (tryFind()) {
          clearInterval(iv);
          resolve(true);
        } else if (Date.now() - start >= maxWait) {
          clearInterval(iv);
          resolve(false);
        }
      }, 20);
    });
  }

  function clickMatchingButton(regex, maxWait = 4000) {
    return new Promise((resolve) => {
      const start = Date.now();
      const iv = setInterval(() => {
        const btns = [...document.querySelectorAll("button")];
        const target = btns.find((b) => {
          const text = (b.innerText || b.textContent || "").trim();
          return regex.test(text) && !b.disabled;
        });

        if (target) {
          target.click();
          target.dispatchEvent(new Event("click", { bubbles: true }));
          clearInterval(iv);
          resolve(true);
        } else if (Date.now() - start >= maxWait) {
          clearInterval(iv);
          resolve(false);
        }
      }, 50);
    });
  }

  async function waitAndConfirmModal() {
    await clickMatchingButton(/confirm|ยืนยัน|ส่ง|submit/i, 3000);
    await new Promise((r) => setTimeout(r, 200));

    await clickMatchingButton(/yes|ใช่/i, 5000);
    await new Promise((r) => setTimeout(r, 600));

    const okayRegex = /okay|ตกลง|ok/i;
    const start = Date.now();
    while (Date.now() - start < 8000) {
      const clicked = await clickMatchingButton(okayRegex, 500);
      if (clicked) break;
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  function gmFetchImageAsBase64(imgUrl) {
    return new Promise((resolve) => {
      if (!imgUrl) return resolve(null);
      if (imgUrl.startsWith("data:image/")) return resolve(imgUrl);

      const absoluteUrl = new URL(imgUrl, location.href).href;
      GM_xmlhttpRequest({
        method: "GET",
        url: absoluteUrl,
        responseType: "blob",
        timeout: 15000,
        onload: (res) => {
          if (res.status < 200 || res.status >= 300 || !res.response) {
            return resolve(null);
          }
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(res.response);
        },
        onerror: () => resolve(null),
        ontimeout: () => resolve(null),
      });
    });
  }

  async function runTesseractOCR(dataUrl) {
    try {
      if (typeof Tesseract === "undefined") return null;
      if (!ocrWorkerPromise) {
        ocrWorkerPromise = Tesseract.createWorker(AI_CONFIG.ocrLangs);
      }
      const worker = await ocrWorkerPromise;
      localStorage.setItem(STORAGE_KEY_OCR_CACHED, "1");
      const { data } = await worker.recognize(dataUrl);
      const cleanedText = (data?.text || "").trim().replace(/\s+/g, " ");
      return {
        text: cleanedText,
        confidence: Number(data?.confidence || 0),
      };
    } catch (_) {
      ocrWorkerPromise = null;
      return null;
    }
  }

  function evaluateMathExpression(expr) {
    try {
      if (typeof math === "undefined" || !expr) return null;
      const sanitized = String(expr)
        .replace(/×/g, "*")
        .replace(/÷/g, "/")
        .replace(/−/g, "-")
        .trim();
      const result = math.evaluate(sanitized);
      if (result === undefined || result === null) return null;
      return typeof result === "object" && result.toString
        ? result.toString()
        : String(result);
    } catch (_) {
      return null;
    }
  }

  function extractInlineMathHints(text) {
    if (typeof math === "undefined" || !text) return [];
    const hints = [];
    const matches = text.match(/(?:[\d.]+\s*[+\-*/^×÷]\s*)+[\d.()]+/g) || [];
    for (const rawExpr of matches.slice(0, 4)) {
      const val = evaluateMathExpression(rawExpr);
      if (val !== null && val !== rawExpr.trim()) {
        hints.push(`${rawExpr.trim()} = ${val}`);
      }
    }
    return hints;
  }

  function isDiagramOrVisualQuestion(questionText, choices) {
    const visualKeywords =
      /รูป|ภาพ|กราฟ|แผนภาพ|แผนภูมิ|วงจร|สัญลักษณ์|ตาราง|จากรูป|ในภาพ|diagram|graph|chart|figure|circuit|image|picture|plot|table/i;
    if (visualKeywords.test(questionText)) return true;
    return choices.some(
      (c) => c.images.length > 0 || visualKeywords.test(c.text),
    );
  }

  function extractCurrentQuestionFromDOM() {
    const qElem = document.querySelector("main .question-text, .question-text");
    if (!qElem) return null;

    const questionText = normalizeText(qElem.innerHTML);
    const questionContainer =
      qElem.closest(".question-box, .quiz-question, .card-body") ||
      qElem.parentElement ||
      qElem;

    const questionImgUrls = [
      ...new Set(
        [...questionContainer.querySelectorAll("img")]
          .filter((img) => !img.closest(".options"))
          .map((img) => img.currentSrc || img.getAttribute("src"))
          .filter(Boolean),
      ),
    ];

    const optionItems = [...document.querySelectorAll(".options .option-item")];
    const choices = optionItems.map((item, idx) => {
      const textNode = item.querySelector(".option-text") || item;
      const imgUrls = [
        ...new Set(
          [...item.querySelectorAll("img")]
            .map((img) => img.currentSrc || img.getAttribute("src"))
            .filter(Boolean),
        ),
      ];
      return {
        index: idx,
        text: normalizeText(textNode.innerHTML),
        images: imgUrls,
      };
    });

    return {
      questionText,
      questionImgUrls,
      choices,
    };
  }

  function mapLessons(apiData, subjectId) {
    const lessons = [];
    if (!Array.isArray(apiData)) return lessons;

    apiData.forEach((section) => {
      if (section && Array.isArray(section.child)) {
        section.child.forEach((item) => {
          let targetUrl =
            item.item_type === "Q"
              ? "/subject/" + subjectId + "/quiz/" + item.itemid
              : "/subject/" + subjectId + "/topic/" + item.itemid + "/lesson";
          lessons.push({
            id: String(item.itemid),
            title: item.title,
            type: item.item_type,
            url: targetUrl,
          });
        });
      }
    });
    return lessons;
  }

  async function fetchCourseLessons(subjectId) {
    if (!subjectId) return [];
    if (lessonsLoaded && courseLessons.length > 0) return courseLessons;
    if (lessonsPromise) return lessonsPromise;

    lessonsPromise = (async () => {
      try {
        const tokens = getTokens();
        const realRecId = capturedRecId || sniffedHeartbeatPayload?.recid;
        const url =
          "https://e-ed.e-tech.ac.th/api/course/" +
          subjectId +
          "/v2Items" +
          (realRecId ? "?recid=" + realRecId : "");
        const res = await _origFetch(url, {
          headers: {
            authorization: `Bearer ${tokens.auth}`,
            "x-xsrf-token": tokens.xsrf,
          },
        });
        if (!res.ok) throw new Error("API error");
        courseLessons = mapLessons(await res.json(), subjectId);
        lessonsLoaded = true;
        return courseLessons;
      } catch (_) {
        return [];
      }
    })();
    return lessonsPromise;
  }

  async function goToNextLesson(currentId) {
    const subjectId = getSubjectId();
    if (!subjectId) return location.reload();
    try {
      const allItems = await fetchCourseLessons(subjectId);
      const index = allItems.findIndex((l) => l.id === String(currentId));
      if (index >= 0 && index + 1 < allItems.length) {
        const next = allItems[index + 1];
        const urlPath = new URL(next.url, location.origin).pathname;

        const findLink = () =>
          document.querySelector(
            'a[href$="' + urlPath + '"], a[href*="' + urlPath + '"]',
          );

        let link = findLink();
        if (!link) {
          document
            .querySelectorAll("#sidebar .menu-main, .sidebar-item > a")
            .forEach((header) => {
              if (!findLink()) header.click();
            });
          await new Promise((r) => setTimeout(r, 150));
          link = findLink();
        }

        if (link) {
          link.click();
          return;
        }

        history.pushState({}, "", urlPath);
        window.dispatchEvent(new PopStateEvent("popstate"));
        await new Promise((r) => setTimeout(r, 400));
        if (location.pathname !== urlPath) {
          location.href = next.url;
        }
      } else if (index === allItems.length - 1) {
        sessionStorage.removeItem(AUTO_RUN_KEY);
        updateAutoBtnUI();
        showCompletionPopup();
      } else {
        location.reload();
      }
    } catch (_) {
      location.reload();
    }
  }

  async function waitForContentReady() {
    await new Promise((r) => setTimeout(r, 400));
    const maxTime = Date.now() + 15000;
    while (Date.now() < maxTime) {
      if (location.pathname.includes("/lesson")) {
        const hasVideo = !!(
          document.querySelector("iframe[src*='youtube']") ||
          document.querySelector(".lesson-youtube-block") ||
          document.querySelector("iframe#vue-youtube-iframe-1")
        );
        if (hasVideo || hasDocumentContent()) return true;
      }
      if (
        location.pathname.includes("/quiz/") &&
        document.querySelector("main .question-text, .question-text")
      ) {
        return true;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  }
  // #endregion

  // #region Video & Lesson Automation
  async function performSkipVideoForCurrentTab() {
    const topicId = getCurrentLessonIdFromUrl();
    const subjectId = getSubjectId();

    let tokens = {};
    try {
      tokens = getTokens();
    } catch (_) {}

    const title =
      getLessonTitleFromDOM(topicId) ||
      document.title.replace(/[^a-zA-Z0-9ก-๙\s]/g, "").trim() ||
      "Video Lesson " + topicId;

    const ytIframe =
      document.querySelector("iframe[src*='youtube']") ||
      document.querySelector(".lesson-youtube-block iframe");

    if (!ytIframe) {
      if (
        await tryReloadForVideoRecovery(topicId, "YouTube player not found")
      ) {
        return false;
      }

      const tasks = getStoredTasks();
      tasks[topicId] = {
        id: String(topicId),
        title: title,
        percent: 0,
        viewTime: 0,
        fullTime: 0,
        status: "Unfinishable (Missing Video)",
      };
      saveStoredTasks(tasks);
      renderProgressionWidget();

      sessionStorage.removeItem(AUTO_RUN_KEY);
      updateAutoBtnUI();
      isTaskRunning = false;

      showUnfinishablePopup(title);
      return false;
    }

    setAutoBtnText("Auto: Forcing system session intercept...");

    let waitAttempts = 0;
    while (
      (!sniffedHeartbeatPayload || !capturedHeaders["app-no"]) &&
      waitAttempts < 30
    ) {
      if (!sessionStorage.getItem(AUTO_RUN_KEY)) return false;

      if (ytIframe && ytIframe.contentWindow && waitAttempts % 4 === 0) {
        try {
          ytIframe.contentWindow.postMessage(
            JSON.stringify({ event: "command", func: "mute", args: [] }),
            "*",
          );
          ytIframe.contentWindow.postMessage(
            JSON.stringify({ event: "command", func: "playVideo", args: [] }),
            "*",
          );
          setTimeout(() => {
            try {
              ytIframe.contentWindow.postMessage(
                JSON.stringify({
                  event: "command",
                  func: "pauseVideo",
                  args: [],
                }),
                "*",
              );
            } catch (e) {}
          }, 300);
        } catch (e) {}
      }

      await new Promise((r) => setTimeout(r, 250));
      waitAttempts++;
    }

    const exactLessonId = sniffedHeartbeatPayload?.lessonid;
    const exactRecId = sniffedHeartbeatPayload?.recid;
    const initialPosition = Math.max(
      1,
      Number(sniffedHeartbeatPayload?.position || 1),
    );
    const appNo =
      capturedHeaders["app-no"] ||
      document.querySelector('meta[name="app-no"]')?.getAttribute("content");
    const openid =
      capturedOpenId || getOpenIdFromToken(tokens.auth) || "137689";

    if (!exactLessonId || !appNo || !exactRecId) {
      if (
        await tryReloadForVideoRecovery(
          topicId,
          "Could not intercept video session",
        )
      ) {
        return false;
      }

      setReloadRetryCount(topicId, 0);
      alert(
        "Could not intercept the real lesson ID after reloading. Please ensure the video is playable.",
      );
      sessionStorage.removeItem(AUTO_RUN_KEY);
      updateAutoBtnUI();
      isTaskRunning = false;
      return false;
    }

    const reqHeaders = {
      accept: "application/json, text/plain, */*",
      "content-type": "application/json",
      authorization: `Bearer ${tokens.auth}`,
      "x-xsrf-token": tokens.xsrf,
      "x-csrf-token":
        capturedHeaders["x-csrf-token"] ||
        document
          .querySelector('meta[name="csrf-token"]')
          ?.getAttribute("content") ||
        "",
      "app-time": String(Math.floor(Date.now() / 1000)),
      "app-no": appNo,
    };

    const tasks = getStoredTasks();
    tasks[topicId] = {
      id: String(topicId),
      lessonid: Number(exactLessonId),
      title: title,
      recid: Number(exactRecId),
      openid: String(openid),
      subjectId: Number(subjectId),
      percent: 0,
      viewTime: 0,
      fullTime: 0,
      position: initialPosition,
      status: "Verifying Progress...",
    };
    saveStoredTasks(tasks);
    renderProgressionWidget();

    let progressReached = false;
    let retries = 0;

    while (!progressReached) {
      if (!sessionStorage.getItem(AUTO_RUN_KEY)) {
        isTaskRunning = false;
        return false;
      }

      if (retries >= MAX_VIDEO_REGISTER_ATTEMPTS) {
        if (
          await tryReloadForVideoRecovery(
            topicId,
            `Failed after ${MAX_VIDEO_REGISTER_ATTEMPTS} attempts`,
          )
        ) {
          return false;
        }

        setReloadRetryCount(topicId, 0);
        tasks[topicId].status = "Unfinishable (No Response)";
        saveStoredTasks(tasks);
        renderProgressionWidget();
        sessionStorage.removeItem(AUTO_RUN_KEY);
        updateAutoBtnUI();
        isTaskRunning = false;
        showUnfinishablePopup(title);
        return false;
      }

      retries++;
      setAutoBtnText(
        `Auto: Registering video (Attempt #${retries}/${MAX_VIDEO_REGISTER_ATTEMPTS})...`,
      );

      try {
        reqHeaders["app-time"] = String(Math.floor(Date.now() / 1000));

        const hbRes = await _origFetch(
          "https://e-ed.e-tech.ac.th/api/heartbeat",
          {
            method: "POST",
            headers: reqHeaders,
            body: JSON.stringify({
              lessonid: Number(exactLessonId),
              itemid: String(topicId),
              recid: Number(exactRecId),
              position: initialPosition,
            }),
          },
        );

        const hbData = await hbRes.json().catch(() => null);
        if (hbData && hbData.success) {
          const vTime = Number(hbData.view_time || 0);
          const percent = Number(hbData.percent || 0);

          tasks[topicId].viewTime = vTime;
          tasks[topicId].percent = percent;
          tasks[topicId].fullTime = Number(hbData.full_time || 0);
          tasks[topicId].position = Math.max(initialPosition, vTime);
          tasks[topicId].status = "Background Active";
          saveStoredTasks(tasks);
          renderProgressionWidget();

          if (vTime >= 1 || percent > 0 || hbData.item_complete === "Y") {
            progressReached = true;
            setReloadRetryCount(topicId, 0);
            break;
          }
        }
      } catch (_) {}

      const retryDelayMs = Math.floor(Math.random() * 5000) + 5000;
      await new Promise((r) => setTimeout(r, retryDelayMs));
    }

    return true;
  }

  async function processAllLessonSubTabs() {
    const topicId = getCurrentLessonIdFromUrl();
    const getSubTabs = () => [
      ...document.querySelectorAll(
        ".lesson-tabs button.nav-link, .nav-tabs button.nav-link",
      ),
    ];
    let subTabs = getSubTabs();

    if (subTabs.length <= 1) {
      const hasVideos = !!(
        document.querySelector("iframe[src*='youtube']") ||
        document.querySelector(".lesson-youtube-block")
      );
      if (!hasVideos && hasDocumentContent()) {
        setAutoBtnText("Auto: Registering document...");
        await registerDocumentHeartbeat(topicId);
        setAutoBtnText("Auto: Document viewed.");
        await new Promise((r) => setTimeout(r, 300));
      } else {
        const success = await performSkipVideoForCurrentTab();
        if (!success) return;
      }
    } else {
      for (let i = 0; i < subTabs.length; i++) {
        if (!sessionStorage.getItem(AUTO_RUN_KEY)) return;

        subTabs = getSubTabs();
        const tab = subTabs[i];
        if (!tab) continue;

        setAutoBtnText(`Auto: Subtab ${i + 1}/${subTabs.length}`);

        if (!tab.classList.contains("active")) {
          tab.click();
          await new Promise((r) => setTimeout(r, 800));
        }

        await waitForContentReady();

        const hasVideos = !!(
          document.querySelector("iframe[src*='youtube']") ||
          document.querySelector(".lesson-youtube-block")
        );
        if (hasVideos) {
          const success = await performSkipVideoForCurrentTab();
          if (!success) return;
        } else {
          setAutoBtnText(
            `Auto: Registering document (Subtab ${i + 1}/${subTabs.length})...`,
          );
          await registerDocumentHeartbeat(topicId);
          setAutoBtnText(`Auto: Subtab ${i + 1} Document viewed.`);
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }

    setAutoBtnText("Auto: All subtabs completed! Moving to next topic...");
    await new Promise((r) => setTimeout(r, 300));
    isTaskRunning = false;
    await goToNextLesson(topicId);
  }
  // #endregion

  // #region Hardware Detection, Model Management & Transformers.js
  function getCatalogEntry(repoId) {
    return AI_CONFIG.modelCatalog.find((m) => m.repoId === repoId) || null;
  }

  function applyMainModelSelection(repoId) {
    const entry = getCatalogEntry(repoId);
    if (!entry || entry.category !== "main") return false;

    if (activeModelProfile.textModel !== repoId) {
      textPipelinePromise = null;
    }
    activeModelProfile.textModel = entry.repoId;
    activeModelProfile.textLabel = entry.label;
    activeModelProfile.activeLabel = entry.label;
    activeModelProfile.isManualMain = true;
    return true;
  }

  function selectMainModel(repoId) {
    if (!applyMainModelSelection(repoId)) return;
    try {
      localStorage.setItem(STORAGE_KEY_SELECTED_MAIN, repoId);
    } catch (_) {}
    renderProgressionWidget();
  }

  function resetMainModelToAuto() {
    try {
      localStorage.removeItem(STORAGE_KEY_SELECTED_MAIN);
    } catch (_) {}
    activeModelProfile.isManualMain = false;
    const tierModels =
      AI_CONFIG.tiers[activeModelProfile.tier] || AI_CONFIG.tiers.mid;
    if (activeModelProfile.textModel !== tierModels.textModel) {
      textPipelinePromise = null;
    }
    activeModelProfile.textModel = tierModels.textModel;
    activeModelProfile.textLabel = tierModels.textLabel;
    activeModelProfile.activeLabel = tierModels.textLabel;
    renderProgressionWidget();
  }

  function getWebGLRendererName() {
    try {
      const canvas = document.createElement("canvas");
      const gl =
        canvas.getContext("webgl2") ||
        canvas.getContext("webgl") ||
        canvas.getContext("experimental-webgl");
      if (!gl) return "";
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      if (!ext) return "";
      return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "");
    } catch (_) {
      return "";
    }
  }

  function detectDevicePerformance() {
    if (deviceDetectionPromise) return deviceDetectionPromise;

    deviceDetectionPromise = (async () => {
      const cores = Number(navigator.hardwareConcurrency || 4);
      const ramGb = Number(navigator.deviceMemory || 0);
      const glRenderer = getWebGLRendererName();
      const discreteGpuRegex =
        /nvidia|geforce|rtx|gtx|quadro|radeon\s*(rx|pro|vii|vega)|apple\s*m[1-9]|arc\s*a\d+/i;
      const softwareGpuRegex = /swiftshader|llvmpipe|software|basic render/i;

      let hasWebGPU = false;
      let isFallbackAdapter = false;
      let hasShaderF16 = false;
      let maxBufferSize = 0;
      let adapterName = glRenderer;

      if (typeof navigator !== "undefined" && navigator.gpu) {
        try {
          const adapter = await navigator.gpu.requestAdapter();
          if (adapter) {
            hasWebGPU = true;
            isFallbackAdapter = Boolean(
              adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter,
            );
            hasShaderF16 = Boolean(adapter.features?.has?.("shader-f16"));
            maxBufferSize = Number(adapter.limits?.maxBufferSize || 0);
            const infoParts = [
              adapter.info?.vendor,
              adapter.info?.architecture,
              adapter.info?.description,
            ].filter(Boolean);
            if (infoParts.length > 0) {
              adapterName = infoParts.join(" ");
            }
          }
        } catch (_) {}
      }

      const isDiscrete =
        discreteGpuRegex.test(adapterName) || discreteGpuRegex.test(glRenderer);
      const isSoftware =
        isFallbackAdapter ||
        softwareGpuRegex.test(adapterName) ||
        softwareGpuRegex.test(glRenderer);

      let tier = "mid";
      if (
        !hasWebGPU ||
        isSoftware ||
        (ramGb > 0 && ramGb <= 4) ||
        (cores <= 4 && !isDiscrete)
      ) {
        tier = "low";
      } else if (
        hasWebGPU &&
        !isSoftware &&
        maxBufferSize >= 1024 * 1024 * 1024 &&
        (isDiscrete || cores >= 10) &&
        (ramGb === 0 || ramGb >= 8)
      ) {
        tier = "high";
      }

      const device = hasWebGPU && !isSoftware ? "webgpu" : "wasm";
      const dtype = device === "webgpu" && hasShaderF16 ? "q4f16" : "q4";
      const tierModels = AI_CONFIG.tiers[tier];

      activeModelProfile = {
        tier,
        device,
        dtype,
        gpuName: adapterName || (hasWebGPU ? "WebGPU Adapter" : "CPU / WASM"),
        cores,
        ramGb,
        textModel: tierModels.textModel,
        textLabel: tierModels.textLabel,
        visionModel: tierModels.visionModel,
        visionLabel: tierModels.visionLabel,
        activeLabel: tierModels.textLabel,
        isManualMain: false,
      };

      try {
        const savedMain = localStorage.getItem(STORAGE_KEY_SELECTED_MAIN);
        if (savedMain) {
          applyMainModelSelection(savedMain);
        }
      } catch (_) {}

      await refreshDownloadedModelsList();
      renderProgressionWidget();
      return activeModelProfile;
    })();

    return deviceDetectionPromise;
  }

  async function refreshDownloadedModelsList() {
    const nextMap = new Map();

    const ocrCached =
      localStorage.getItem(STORAGE_KEY_OCR_CACHED) === "1" ||
      Boolean(ocrWorkerPromise);
    if (ocrCached) {
      const ocrCatalog = getCatalogEntry("tesseract/tha+eng");
      nextMap.set("tesseract/tha+eng", {
        totalBytes: ocrCatalog ? ocrCatalog.approxBytes : 22 * 1024 * 1024,
        fileCount: 2,
        hasWeights: true,
        isDownloaded: true,
      });
    }

    if (typeof caches !== "undefined") {
      try {
        const cacheNames = await caches.keys();
        const targetCaches = cacheNames.filter((n) =>
          /transformers|huggingface/i.test(n),
        );

        for (const cacheName of targetCaches) {
          const cache = await caches.open(cacheName);
          const requests = await cache.keys();

          for (const req of requests) {
            try {
              const urlObj = new URL(req.url);
              const match = urlObj.pathname.match(
                /^\/([^/]+\/[^/]+)\/resolve\//,
              );
              if (!match) continue;

              const repoId = match[1];
              let entry = nextMap.get(repoId);
              if (!entry) {
                entry = {
                  totalBytes: 0,
                  fileCount: 0,
                  hasWeights: false,
                  isDownloaded: false,
                };
                nextMap.set(repoId, entry);
              }
              entry.fileCount += 1;
              if (/\.onnx(_data)?$/i.test(urlObj.pathname)) {
                entry.hasWeights = true;
              }

              const matchedRes = await cache.match(req);
              if (matchedRes) {
                const lenHeader = matchedRes.headers.get("content-length");
                if (lenHeader && !isNaN(lenHeader)) {
                  entry.totalBytes += Number(lenHeader);
                }
              }
            } catch (_) {}
          }
        }
      } catch (_) {}
    }

    for (const [repoId, entry] of nextMap.entries()) {
      if (repoId !== "tesseract/tha+eng") {
        entry.isDownloaded = entry.hasWeights || entry.fileCount >= 3;
      }
    }

    downloadedModelsMap = nextMap;
    if (eedUI.panel) renderProgressionWidget();
    return downloadedModelsMap;
  }

  async function deleteCachedModel(repoId) {
    if (repoId === "tesseract/tha+eng") {
      try {
        localStorage.removeItem(STORAGE_KEY_OCR_CACHED);
        if (ocrWorkerPromise) {
          const worker = await ocrWorkerPromise.catch(() => null);
          await worker?.terminate?.();
          ocrWorkerPromise = null;
        }
        if (typeof indexedDB !== "undefined") {
          indexedDB.deleteDatabase("keyval-store");
        }
      } catch (_) {}
      await refreshDownloadedModelsList();
      return;
    }

    if (typeof caches !== "undefined") {
      try {
        const cacheNames = await caches.keys();
        for (const cacheName of cacheNames) {
          if (!/transformers|huggingface/i.test(cacheName)) continue;
          const cache = await caches.open(cacheName);
          const requests = await cache.keys();
          for (const req of requests) {
            if (req.url.includes(`/${repoId}/`)) {
              await cache.delete(req);
            }
          }
        }
      } catch (_) {}
    }

    if (repoId === activeModelProfile.textModel) {
      textPipelinePromise = null;
    }
    if (repoId === activeModelProfile.visionModel) {
      visionBundlePromise = null;
    }

    await refreshDownloadedModelsList();
  }

  async function downloadModelById(repoId) {
    if (activeDownloadState) return;
    const item = getCatalogEntry(repoId);
    if (!item) return;

    try {
      const profile = await detectDevicePerformance();

      if (item.engine === "ocr") {
        activeDownloadState = {
          repoId: item.repoId,
          label: item.label,
          percent: 0,
          loadedBytes: 0,
          totalBytes: item.approxBytes,
          file: "tha+eng.traineddata",
          compiling: false,
        };
        setAutoBtnDownloadProgress(0, `Downloading ${item.label}: 0%...`);
        renderProgressionWidget();

        if (typeof Tesseract === "undefined") {
          throw new Error("Tesseract.js library is not loaded.");
        }

        ocrWorkerPromise = Tesseract.createWorker(AI_CONFIG.ocrLangs, 1, {
          logger: (m) => {
            if (!m || typeof m.progress !== "number") return;
            const pct = Math.round(m.progress * 100);
            activeDownloadState = {
              repoId: item.repoId,
              label: item.label,
              percent: eedClamp(pct, 0, 100),
              loadedBytes: Math.round(item.approxBytes * m.progress),
              totalBytes: item.approxBytes,
              file: m.status || "traineddata",
              compiling: pct >= 100,
            };
            setAutoBtnDownloadProgress(
              activeDownloadState.percent,
              `Downloading ${item.label}: ${activeDownloadState.percent}%`,
            );
            renderProgressionWidget();
          },
        });

        await ocrWorkerPromise;
        localStorage.setItem(STORAGE_KEY_OCR_CACHED, "1");
        activeDownloadState = null;
        updateAutoBtnUI();
        await refreshDownloadedModelsList();
        return;
      }

      const tf = await loadTransformersLib();
      const onProgress = createDownloadTracker(item.repoId, item.label);

      activeDownloadState = {
        repoId: item.repoId,
        label: item.label,
        percent: 0,
        loadedBytes: 0,
        totalBytes: 0,
        file: "config.json",
        compiling: false,
      };
      setAutoBtnDownloadProgress(0, `Fetching ${item.label}...`);
      renderProgressionWidget();

      if (item.category === "main") {
        const pipe = await tf.pipeline("text-generation", item.repoId, {
          device: profile.device,
          dtype: profile.dtype,
          progress_callback: onProgress,
        });

        if (item.repoId === activeModelProfile.textModel) {
          textPipelinePromise = Promise.resolve(pipe);
        } else {
          await pipe.dispose?.();
        }
      } else {
        const ModelClass =
          tf.AutoModelForImageTextToText ||
          tf.AutoModelForVision2Seq ||
          tf.Qwen2_5_VLForConditionalGeneration;

        if (!ModelClass || !tf.AutoProcessor || !tf.RawImage) {
          throw new Error(
            "Loaded Transformers.js build does not support Vision2Seq / ImageTextToText.",
          );
        }

        const processor = await tf.AutoProcessor.from_pretrained(item.repoId, {
          progress_callback: onProgress,
        });
        const model = await ModelClass.from_pretrained(item.repoId, {
          device: profile.device,
          dtype: profile.dtype,
          progress_callback: onProgress,
        });

        if (item.repoId === activeModelProfile.visionModel) {
          visionBundlePromise = Promise.resolve({
            processor,
            model,
            RawImage: tf.RawImage,
          });
        } else {
          await model.dispose?.();
        }
      }

      activeDownloadState = null;
      updateAutoBtnUI();
      await refreshDownloadedModelsList();
    } catch (err) {
      activeDownloadState = null;
      updateAutoBtnUI();
      await refreshDownloadedModelsList();
      alert(`Failed to download ${item.label}:\n${err.message}`);
    }
  }

  function loadTransformersLib() {
    if (transformersLibPromise) return transformersLibPromise;

    transformersLibPromise = (async () => {
      let lastError = null;
      for (const cdnUrl of AI_CONFIG.transformersCdnUrls) {
        try {
          const mod = await import(cdnUrl);
          if (mod?.env) {
            mod.env.allowLocalModels = false;
            mod.env.useBrowserCache = true;
            if (mod.env.backends?.onnx?.wasm) {
              mod.env.backends.onnx.wasm.proxy = false;
            }
          }
          return mod;
        } catch (err) {
          lastError = err;
        }
      }
      transformersLibPromise = null;
      throw new Error(
        `Failed to load Transformers.js from CDN: ${lastError?.message || "Unknown error"}`,
      );
    })();

    return transformersLibPromise;
  }

  function createDownloadTracker(repoId, label) {
    const fileStats = new Map();

    return (info) => {
      if (!info) return;

      if (info.status === "ready") {
        activeDownloadState = null;
        updateAutoBtnUI();
        refreshDownloadedModelsList();
        return;
      }

      const fileName = info.file || "";
      const shortFile = fileName.split("/").pop() || "weights";

      if (fileName) {
        const prev = fileStats.get(fileName) || {
          loaded: 0,
          total: 0,
          done: false,
        };

        if (info.status === "initiate" || info.status === "download") {
          prev.done = false;
        } else if (info.status === "progress") {
          if (typeof info.loaded === "number") prev.loaded = info.loaded;
          if (typeof info.total === "number" && info.total > 0) {
            prev.total = info.total;
          } else if (prev.loaded > prev.total) {
            prev.total = prev.loaded;
          }
        } else if (info.status === "done") {
          prev.done = true;
          if (prev.loaded > 0 && prev.total < prev.loaded) {
            prev.total = prev.loaded;
          } else if (prev.total > 0) {
            prev.loaded = prev.total;
          }
        }

        fileStats.set(fileName, prev);
      }

      let loadedBytes = 0;
      let totalBytes = 0;
      let hasPendingUnknownSize = false;
      let allFilesDone = fileStats.size > 0;

      for (const f of fileStats.values()) {
        loadedBytes += f.loaded;
        totalBytes += f.total;
        if (!f.done) {
          allFilesDone = false;
          if (f.total === 0) hasPendingUnknownSize = true;
        }
      }

      if (allFilesDone && totalBytes > 0) {
        activeDownloadState = {
          repoId,
          label,
          percent: 100,
          loadedBytes,
          totalBytes,
          file: shortFile,
          compiling: true,
        };
        setAutoBtnDownloadProgress(
          100,
          `Compiling ${label} (${activeModelProfile.device.toUpperCase()})...`,
        );
        renderProgressionWidget();
        return;
      }

      if (hasPendingUnknownSize) {
        const knownPct =
          totalBytes > 0
            ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100))
            : 0;
        activeDownloadState = {
          repoId,
          label,
          percent: knownPct,
          loadedBytes,
          totalBytes,
          file: shortFile,
          compiling: false,
        };
        setAutoBtnDownloadProgress(
          knownPct,
          `Fetching ${label}: ${shortFile}...`,
        );
        renderProgressionWidget();
        return;
      }

      let percent = 0;
      if (totalBytes > 0) {
        percent = Math.round((loadedBytes / totalBytes) * 100);
      } else if (typeof info.progress === "number") {
        percent = Math.round(info.progress);
      }
      if (!allFilesDone && percent >= 100) {
        percent = 99;
      }

      activeDownloadState = {
        repoId,
        label,
        percent: eedClamp(percent, 0, 100),
        loadedBytes,
        totalBytes,
        file: shortFile,
        compiling: false,
      };

      const sizeText =
        totalBytes > 0
          ? ` (${eedFmtBytes(loadedBytes)} / ${eedFmtBytes(totalBytes)})`
          : "";
      setAutoBtnDownloadProgress(
        activeDownloadState.percent,
        `Downloading ${label}: ${activeDownloadState.percent}%${sizeText}`,
      );
      renderProgressionWidget();
    };
  }

  function getTextGenerator() {
    if (textPipelinePromise) return textPipelinePromise;

    textPipelinePromise = (async () => {
      try {
        const profile = await detectDevicePerformance();
        const tf = await loadTransformersLib();
        const onProgress = createDownloadTracker(
          profile.textModel,
          profile.textLabel,
        );

        activeModelProfile.activeLabel = profile.textLabel;
        setAutoBtnDownloadProgress(
          0,
          `Loading ${profile.textLabel} (${profile.device})...`,
        );
        renderProgressionWidget();

        const pipe = await tf.pipeline("text-generation", profile.textModel, {
          device: profile.device,
          dtype: profile.dtype,
          progress_callback: onProgress,
        });

        activeDownloadState = null;
        updateAutoBtnUI();
        await refreshDownloadedModelsList();
        return pipe;
      } catch (err) {
        activeDownloadState = null;
        textPipelinePromise = null;
        updateAutoBtnUI();
        throw err;
      }
    })();

    return textPipelinePromise;
  }

  function getVisionBundle() {
    if (visionBundlePromise) return visionBundlePromise;

    visionBundlePromise = (async () => {
      try {
        const profile = await detectDevicePerformance();
        const tf = await loadTransformersLib();
        const ModelClass =
          tf.AutoModelForImageTextToText ||
          tf.AutoModelForVision2Seq ||
          tf.Qwen2_5_VLForConditionalGeneration;

        if (!ModelClass || !tf.AutoProcessor || !tf.RawImage) {
          throw new Error(
            "Loaded Transformers.js build does not export Vision2Seq / ImageTextToText classes.",
          );
        }

        const loadTargetVision = async (repoId, label) => {
          const onProgress = createDownloadTracker(repoId, label);
          activeModelProfile.activeLabel = label;
          setAutoBtnDownloadProgress(
            0,
            `Loading ${label} (${profile.device})...`,
          );
          renderProgressionWidget();

          const processor = await tf.AutoProcessor.from_pretrained(repoId, {
            progress_callback: onProgress,
          });
          const model = await ModelClass.from_pretrained(repoId, {
            device: profile.device,
            dtype: profile.dtype,
            progress_callback: onProgress,
          });
          return { processor, model, RawImage: tf.RawImage };
        };

        let bundle;
        try {
          bundle = await loadTargetVision(
            profile.visionModel,
            profile.visionLabel,
          );
        } catch (primaryErr) {
          if (profile.visionModel !== AI_CONFIG.fallbackVisionModel) {
            activeModelProfile.visionModel = AI_CONFIG.fallbackVisionModel;
            activeModelProfile.visionLabel = AI_CONFIG.fallbackVisionLabel;
            bundle = await loadTargetVision(
              AI_CONFIG.fallbackVisionModel,
              AI_CONFIG.fallbackVisionLabel,
            );
          } else {
            throw primaryErr;
          }
        }

        activeDownloadState = null;
        updateAutoBtnUI();
        await refreshDownloadedModelsList();
        return bundle;
      } catch (err) {
        activeDownloadState = null;
        visionBundlePromise = null;
        updateAutoBtnUI();
        throw err;
      }
    })();

    return visionBundlePromise;
  }
  // #endregion

  // #region In-Browser AI Quiz Solver
  function parseAIResponse(rawContent, totalChoices) {
    const cleaned = String(rawContent)
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .trim();

    const jsonMatch = cleaned.match(/\{[\s\S]*?\}/);
    if (jsonMatch) {
      try {
        const obj = JSON.parse(jsonMatch[0]);
        if (typeof obj.calc === "string" && obj.calc.trim()) {
          return { type: "calc", expr: obj.calc.trim() };
        }
        if (obj.choice !== undefined && obj.choice !== null) {
          const num = Number(obj.choice);
          if (Number.isInteger(num) && num >= 1 && num <= totalChoices) {
            return { type: "choice", index: num - 1 };
          }
        }
      } catch (_) {}
    }

    const numMatch = cleaned.match(/\b(\d+)\b/);
    if (numMatch) {
      const num = Number(numMatch[1]);
      if (num >= 1 && num <= totalChoices) {
        return { type: "choice", index: num - 1 };
      }
    }

    return { type: "choice", index: 0 };
  }

  async function askInBrowserAIForQuestion(qPayload, qNumber) {
    const { questionText, questionImgUrls, choices } = qPayload;
    const totalChoices = choices.length;

    const systemPrompt = [
      "You are a precise exam-solving assistant.",
      "Select the single best choice (1-based index) for the given question.",
      'If exact arithmetic or algebra is required, respond ONLY with JSON: {"calc": "<math.js expression>"}.',
      `Otherwise, respond ONLY with JSON: {"choice": <integer from 1 to ${totalChoices}>}.`,
      "Do not include explanations or markdown outside the JSON object.",
    ].join(" ");

    const allImgUrls = [
      ...questionImgUrls,
      ...choices.flatMap((c) => c.images),
    ];
    const base64Images = [];
    if (allImgUrls.length > 0) {
      setAutoBtnText(
        `AI Q${qNumber}: Loading ${allImgUrls.length} image(s)...`,
      );
      for (const url of allImgUrls) {
        const b64 = await gmFetchImageAsBase64(url);
        if (b64) base64Images.push(b64);
      }
    }

    let useVisionModel = false;
    let ocrSupplementalText = "";

    if (base64Images.length > 0) {
      if (isDiagramOrVisualQuestion(questionText, choices)) {
        useVisionModel = true;
      } else {
        setAutoBtnText(`AI Q${qNumber}: Running Tesseract OCR...`);
        const ocrTexts = [];
        let lowConfidence = false;

        for (const b64 of base64Images) {
          const ocr = await runTesseractOCR(b64);
          if (
            ocr &&
            ocr.confidence >= AI_CONFIG.ocrMinConfidence &&
            ocr.text.length >= AI_CONFIG.ocrMinChars
          ) {
            ocrTexts.push(ocr.text);
          } else {
            lowConfidence = true;
            break;
          }
        }

        if (lowConfidence || ocrTexts.length === 0) {
          useVisionModel = true;
        } else {
          ocrSupplementalText = ocrTexts.join(" | ");
        }
      }
    }

    const choicesBlock = choices
      .map(
        (c, idx) =>
          `${idx + 1}. ${c.text || "(Image choice)"}${c.images.length > 0 ? ` [${c.images.length} image(s)]` : ""}`,
      )
      .join("\n");

    const combinedTextForMath = `${questionText}\n${ocrSupplementalText}\n${choicesBlock}`;
    const mathHints = extractInlineMathHints(combinedTextForMath);

    let promptText = `Question:\n${questionText || "(See attached image)"}`;
    if (ocrSupplementalText) {
      promptText += `\n\nText extracted from image (OCR):\n${ocrSupplementalText}`;
    }
    if (mathHints.length > 0) {
      promptText += `\n\nExact math.js calculations:\n${mathHints.join("\n")}`;
    }
    promptText += `\n\nChoices:\n${choicesBlock}`;

    if (useVisionModel) {
      const { processor, model, RawImage } = await getVisionBundle();
      activeModelProfile.activeLabel = activeModelProfile.visionLabel;
      renderProgressionWidget();
      setAutoBtnText(
        `AI Q${qNumber}: Analyzing (${activeModelProfile.visionLabel})...`,
      );

      const rawImages = await Promise.all(
        base64Images.map((b64) => RawImage.read(b64)),
      );
      const conversation = [
        {
          role: "user",
          content: [
            ...rawImages.map(() => ({ type: "image" })),
            { type: "text", text: `${systemPrompt}\n\n${promptText}` },
          ],
        },
      ];

      const formattedPrompt = processor.apply_chat_template(conversation, {
        add_generation_prompt: true,
      });
      const inputs = await processor(formattedPrompt, rawImages);
      const outputs = await model.generate({
        ...inputs,
        max_new_tokens: 256,
        do_sample: false,
      });

      const promptLen = inputs.input_ids.dims.at(-1);
      const trimmedIds = outputs.slice(null, [promptLen, null]);
      const rawReply = processor.batch_decode(trimmedIds, {
        skip_special_tokens: true,
      })[0];

      activeModelProfile.activeLabel = activeModelProfile.textLabel;
      renderProgressionWidget();

      const parsed = parseAIResponse(rawReply, totalChoices);
      return parsed.type === "choice" ? parsed.index : 0;
    }

    const generator = await getTextGenerator();
    activeModelProfile.activeLabel = activeModelProfile.textLabel;
    renderProgressionWidget();

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: promptText },
    ];

    for (let step = 0; step <= AI_CONFIG.maxMathSteps; step++) {
      setAutoBtnText(
        step === 0
          ? `AI Q${qNumber}: Thinking (${activeModelProfile.textLabel})...`
          : `AI Q${qNumber}: Calculating (math.js #${step})...`,
      );

      const output = await generator(messages, {
        max_new_tokens: 512,
        do_sample: false,
      });

      const generated = output?.[0]?.generated_text;
      const rawReply = Array.isArray(generated)
        ? generated[generated.length - 1]?.content || ""
        : String(generated || "");

      const parsed = parseAIResponse(rawReply, totalChoices);

      if (parsed.type === "calc" && step < AI_CONFIG.maxMathSteps) {
        const exactVal = evaluateMathExpression(parsed.expr);
        messages.push({ role: "assistant", content: rawReply });
        messages.push({
          role: "user",
          content:
            exactVal !== null
              ? `math.js result for "${parsed.expr}" is: ${exactVal}. Now respond ONLY with {"choice": <1 to ${totalChoices}>}.`
              : `math.js could not evaluate "${parsed.expr}". Solve directly and respond ONLY with {"choice": <1 to ${totalChoices}>}.`,
        });
        continue;
      }

      return parsed.type === "choice" ? parsed.index : 0;
    }

    return 0;
  }

  async function performQuizAnswer() {
    try {
      await detectDevicePerformance();

      let pageCount = 0;
      const maxPages = 100;
      let lastQSignature = "";

      while (pageCount < maxPages) {
        if (!sessionStorage.getItem(AUTO_RUN_KEY)) return;
        pageCount++;

        let qPayload = null;
        let currentSignature = "";
        let attempts = 0;

        while (attempts < 20) {
          qPayload = extractCurrentQuestionFromDOM();
          if (qPayload && qPayload.choices.length > 0) {
            currentSignature = `${qPayload.questionText}|${qPayload.questionImgUrls.join(",")}|${qPayload.choices.map((c) => c.text).join("|")}`;
            if (currentSignature && currentSignature !== lastQSignature) break;
          }
          await new Promise((r) => setTimeout(r, 50));
          attempts++;
        }

        if (
          !qPayload ||
          qPayload.choices.length === 0 ||
          !currentSignature ||
          currentSignature === lastQSignature
        ) {
          break;
        }

        lastQSignature = currentSignature;

        const chosenIndex = await askInBrowserAIForQuestion(
          qPayload,
          pageCount,
        );
        if (!sessionStorage.getItem(AUTO_RUN_KEY)) return;

        selectChoiceByIndexInDOM(chosenIndex);
        setAutoBtnText(`AI Q${pageCount}: Selected #${chosenIndex + 1}`);
        await new Promise((r) => setTimeout(r, AI_CONFIG.stepDelayMs));

        const nextClicked = await smartClickNext(400);
        if (!nextClicked) {
          break;
        }

        await new Promise((r) => setTimeout(r, 120));
      }

      if (!sessionStorage.getItem(AUTO_RUN_KEY)) return;

      setAutoBtnText("AI: Submitting quiz...");
      await waitAndConfirmModal();

      setAutoBtnText("AI: Quiz completed!");
      await new Promise((r) => setTimeout(r, 500));

      if (!sessionStorage.getItem(AUTO_RUN_KEY)) return;
      isTaskRunning = false;
      await goToNextLesson(getCurrentLessonIdFromUrl());
    } catch (err) {
      alert("Browser AI Quiz Solver Error:\n" + err.message);
      sessionStorage.removeItem(AUTO_RUN_KEY);
      activeDownloadState = null;
      updateAutoBtnUI();
    } finally {
      isTaskRunning = false;
    }
  }
  // #endregion

  // #region Main App Loop & SPA Route Observer
  async function executeCurrentTask() {
    if (!sessionStorage.getItem(AUTO_RUN_KEY)) return;
    if (isTaskRunning) return;
    isTaskRunning = true;

    setAutoBtnText("Auto: Waiting for content...");
    await waitForContentReady();

    if (!sessionStorage.getItem(AUTO_RUN_KEY)) {
      isTaskRunning = false;
      updateAutoBtnUI();
      return;
    }

    if (location.pathname.includes("/lesson")) {
      await processAllLessonSubTabs();
    } else if (location.pathname.includes("/quiz/")) {
      await performQuizAnswer();
    } else {
      setAutoBtnText("Auto: Standby...");
      isTaskRunning = false;
    }
  }

  function updateApp() {
    const isActionablePage =
      location.pathname.includes("/lesson") ||
      location.pathname.includes("/quiz/");
    if (isActionablePage) {
      addAutoButton();
    } else if (eedUI.auto) {
      eedUI.auto.remove();
      eedUI.auto = null;
    }

    renderProgressionWidget();
    detectDevicePerformance();

    const sid = getSubjectId();
    if (sid) fetchCourseLessons(sid);

    if (isActionablePage && sessionStorage.getItem(AUTO_RUN_KEY)) {
      executeCurrentTask();
    }
  }

  let lastUrl = location.href;
  let lastSubjectId = getSubjectId();
  let navDebounceTimer = null;

  injectStyles();

  new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      sniffedHeartbeatPayload = null;
      isTaskRunning = false;

      const currentSubjectId = getSubjectId();
      if (currentSubjectId !== lastSubjectId) {
        lastSubjectId = currentSubjectId;
        lessonsLoaded = false;
        lessonsPromise = null;
      }

      clearTimeout(navDebounceTimer);
      navDebounceTimer = setTimeout(updateApp, 200);
    }
  }).observe(document.body || document.documentElement, {
    subtree: true,
    childList: true,
  });

  startGlobalBackgroundPulseLoop();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", updateApp);
  } else {
    updateApp();
  }
  // #endregion
})();