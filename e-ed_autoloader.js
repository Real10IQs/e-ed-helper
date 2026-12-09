// ==UserScript==
// @name         E-ED Skipper by Real (Auto-Loader)
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  Loads the latest E-ED Skipper directly from GitHub on every page load
// @updateURL    https://raw.githubusercontent.com/Real10IQs/e-ed-helper/refs/heads/main/e-ed.js
// @downloadURL  https://raw.githubusercontent.com/Real10IQs/e-ed-helper/refs/heads/main/e-ed.js
// @match        https://e-ed.e-tech.ac.th/*
// @require      https://cdn.jsdelivr.net/npm/mathjs@13.2.0/lib/browser/math.min.js
// @require      https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      raw.githubusercontent.com
// @connect      *
// ==/UserScript==

(function () {
  "use strict";

  const SCRIPT_URL =
    "https://raw.githubusercontent.com/Real10IQs/e-ed-helper/refs/heads/main/e-ed.js?t=" +
    Date.now();

  GM_xmlhttpRequest({
    method: "GET",
    url: SCRIPT_URL,
    nocache: true,
    onload: function (res) {
      if (res.status >= 200 && res.status < 300 && res.responseText) {
        try {
          new Function("GM_xmlhttpRequest", "unsafeWindow", res.responseText)(
            GM_xmlhttpRequest,
            typeof unsafeWindow !== "undefined" ? unsafeWindow : window,
          );
        } catch (err) {
          console.error("[E-ED Loader] Execution error:", err);
        }
      } else {
        console.error(
          `[E-ED Loader] HTTP error: ${res.status} — Check repo visibility (must be Public) and URL: ${SCRIPT_URL}`,
        );
      }
    },
    onerror: function (err) {
      console.error("[E-ED Loader] Network error:", err);
    },
  });
})();