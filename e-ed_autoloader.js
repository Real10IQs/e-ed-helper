// ==UserScript==
// @name         E-ED Skipper by Real (Auto-Loader)
// @namespace    http://tampermonkey.net/
// @version      1.2
// @description  Loads the latest published E-ED Skipper release from GitHub
// @updateURL    https://raw.githubusercontent.com/Real10IQs/e-ed-helper/main/e-ed_autoloader.js
// @downloadURL  https://raw.githubusercontent.com/Real10IQs/e-ed-helper/main/e-ed_autoloader.js
// @match        https://e-ed.e-tech.ac.th/*
// @require      https://cdn.jsdelivr.net/npm/mathjs@13.2.0/lib/browser/math.min.js
// @require      https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js
// @require      https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      github.com
// @connect      release-assets.githubusercontent.com
// @connect      raw.githubusercontent.com
// @connect      *
// ==/UserScript==

(function () {
  "use strict";

  // Keep this asset name identical in every GitHub Release.
  // Upload the main userscript as: e-ed.js
  const RELEASE_SCRIPT_URL =
    "https://github.com/Real10IQs/e-ed-helper/releases/latest/download/e-ed.js";

  GM_xmlhttpRequest({
    method: "GET",
    url: RELEASE_SCRIPT_URL,
    nocache: true,
    timeout: 30000,
    headers: {
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    },
    onload: function (res) {
      const source = String(res.responseText || "");
      const isUserscript = /^\s*\/\/ ==UserScript==/m.test(source);

      if (res.status >= 200 && res.status < 300 && isUserscript) {
        try {
          const versionMatch = source.match(/^\s*\/\/ @version\s+([^\s]+)/m);
          new Function("GM_xmlhttpRequest", "unsafeWindow", source)(
            GM_xmlhttpRequest,
            typeof unsafeWindow !== "undefined" ? unsafeWindow : window,
          );
          console.info(
            `[E-ED Loader] Loaded ${versionMatch ? `v${versionMatch[1]}` : "the latest release"} from GitHub Releases.`,
          );
        } catch (err) {
          console.error("[E-ED Loader] Execution error:", err);
        }
      } else {
        console.error(
          `[E-ED Loader] Could not load the latest release (HTTP ${res.status}). Check that the repository is public and the latest published release contains an asset named exactly "e-ed.js": ${RELEASE_SCRIPT_URL}`,
        );
      }
    },
    onerror: function (err) {
      console.error("[E-ED Loader] Network error while fetching latest release:", err);
    },
    ontimeout: function () {
      console.error("[E-ED Loader] Timed out while fetching the latest GitHub release.");
    },
  });
})();
