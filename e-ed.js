// ==UserScript==
// @name         E-ED Skipper by Real
// @namespace    http://tampermonkey.net/
// @version      9.3
// @description  fixed various problems, new history, remove unused UIs
// @match        https://e-ed.e-tech.ac.th/*
// @run-at       document-start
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

  function installLargeBufferResponseGuard(targetWin) {
    if (!targetWin || !targetWin.Response || targetWin.Response.__eedGuarded) {
      return;
    }
    const OrigResponse = targetWin.Response;
    const MAX_BUFFER_SOURCE_BYTES = 2147483647;

    function SafeResponse(body, init) {
      if (
        body &&
        (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) &&
        body.byteLength > MAX_BUFFER_SOURCE_BYTES
      ) {
        return new OrigResponse(new Blob([body]), init);
      }
      return new OrigResponse(body, init);
    }

    SafeResponse.prototype = OrigResponse.prototype;
    Object.setPrototypeOf(SafeResponse, OrigResponse);
    SafeResponse.__eedGuarded = true;
    targetWin.Response = SafeResponse;
  }

  installLargeBufferResponseGuard(window);
  if (pageWindow !== window) {
    installLargeBufferResponseGuard(pageWindow);
  }

  if (
    typeof Cache !== "undefined" &&
    Cache.prototype &&
    !Cache.prototype.put.__eedGuarded
  ) {
    const _origCachePut = Cache.prototype.put;
    Cache.prototype.put = async function (request, response) {
      try {
        return await _origCachePut.call(this, request, response);
      } catch (err) {
        const msg = String(err?.message || err || "");
        if (
          /exceeds the supported range|quota|arraybuffer|memory|too large/i.test(
            msg,
          )
        ) {
          return undefined;
        }
        throw err;
      }
    };
    Cache.prototype.put.__eedGuarded = true;
  }

  let SCRIPT_VERSION =
    pageWindow.__EED_REMOTE_VERSION__ ||
    (typeof GM_info !== "undefined" &&
    GM_info?.script?.version &&
    !/auto-loader/i.test(GM_info.script.name || "")
      ? String(GM_info.script.version)
      : "...");

  if (
    !pageWindow.__EED_REMOTE_VERSION__ &&
    typeof GM_xmlhttpRequest === "function"
  ) {
    GM_xmlhttpRequest({
      method: "GET",
      url: "https://api.github.com/repos/Real10IQs/e-ed-helper/releases/latest",
      headers: { Accept: "application/vnd.github+json" },
      onload: (res) => {
        try {
          if (res.status >= 200 && res.status < 300) {
            const tag = String(JSON.parse(res.responseText)?.tag_name || "")
              .replace(/^v/i, "")
              .trim();
            if (tag) {
              SCRIPT_VERSION = tag;
              if (eedUI?.panel) renderProgressionWidget();
            }
          }
        } catch (_) {}
      },
    });
  }

  const STORAGE_KEY_AUTH = "EED_USER_AUTH_TOKEN";
  const STORAGE_KEY_XSRF = "EED_USER_XSRF_TOKEN";
  const STORAGE_KEY_SELECTED_MAIN = "EED_SELECTED_MAIN_MODEL";
  const STORAGE_KEY_OCR_CACHED = "EED_TESSERACT_OCR_CACHED";
  const AUTO_RUN_KEY = "EED_AUTO_RUN_ACTIVE";
  const TASKS_KEY = "EED_BACKGROUND_TASKS";
  const SUBJECTS_KEY = "EED_SUBJECT_LIST";
  const SUBJECT_TAGS_KEY = "EED_SUBJECT_TAGS";
  const SUBJECT_ATTEMPTS_KEY = "EED_SUBJECT_ATTEMPTS";
  const QUIZ_ESCALATION_KEY = "EED_QUIZ_ESCALATIONS";
  const QUIZ_MEMORY_KEY = "EED_QUIZ_MEMORY";
  const QUIZ_HISTORY_KEY = "EED_QUIZ_HISTORY";
  const MAX_HISTORY_LESSONS = 5;
  const TARGET_SUBJECT_KEY = "EED_TARGET_SUBJECT_ID";
  const DASHBOARD_RELOAD_KEY = "EED_DASHBOARD_SNIFF_RELOAD";
  const WIDGET_POS_KEY = "EED_WIDGET_POS";
  const WIDGET_MIN_KEY = "EED_WIDGET_MINIMIZED";
  const VIDEO_RELOAD_RETRY_KEY = "EED_VIDEO_RELOAD_RETRY";

  const CLEAR_COMPLETED_DELAY_MS = 10000;
  const MAX_VIDEO_REGISTER_ATTEMPTS = 5;
  const MAX_PAGE_RELOAD_RETRIES = 2;
  const MIN_PASS_SCORE_PERCENT = 60;
  const MIN_PASS_VIEW_PERCENT = 100;
  const MAX_SUBJECT_PASS_RETRIES = 3;
  const QUIZ_SAFETY_ATTEMPTS_PER_Q = 4;
  const DEFAULT_VISION_CERTAINTY = 5;

  const AI_BATCH_SIZE = 3;
  const QUIZ_MIN_SEC_PER_Q = 8.5;
  const QUIZ_MAX_SEC_PER_Q = 14.5;
  const QUIZ_RETAKE_MIN_SEC_PER_Q = 2.5;
  const QUIZ_RETAKE_MAX_SEC_PER_Q = 4.5;

  const DASHBOARD_CONTAINER_XPATH = "/html/body/div[1]/div/div/div[2]";
  const REGISTER_BTN_XPATH =
    "/html/body/div[1]/div/div/div[2]/div[3]/div/div[1]/button";

  const MID_TIER_MODEL_ID = "Agentic-Company/Qwen3-1.7B-ONNX-external-data";
  const HIGH_TIER_MODEL_ID = "onnx-community/Qwen3-4B-ONNX";

  const AI_CONFIG = {
    transformersCdnUrls: [
      "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.0.0/dist/transformers.min.js",
      "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js",
    ],
    modelCatalog: [
      {
        repoId: MID_TIER_MODEL_ID,
        label: "Qwen3-1.7B",
        category: "main",
        roleTag: "Default • Split ONNX",
        approxBytes: 1430 * 1024 * 1024,
        minBufferBytes: 0,
        preferredDtypes: ["q4f16", "q8", "q4", "bnb4", "int8"],
      },
      {
        repoId: HIGH_TIER_MODEL_ID,
        label: "Qwen3-4B",
        category: "main",
        roleTag: "High Accuracy • Manual",
        approxBytes: 2550 * 1024 * 1024,
        minBufferBytes: 2600 * 1024 * 1024,
        preferredDtypes: ["q4f16", "bnb4", "q4", "int8"],
      },
      {
        repoId: "onnx-community/Qwen3.5-0.8B-ONNX",
        label: "Qwen3.5-0.8B",
        category: "misc",
        engine: "vision",
        roleTag: "Diagram & Visual",
        approxBytes: 680 * 1024 * 1024,
        minBufferBytes: 0,
        preferredDtypes: ["q4f16", "q4", "bnb4", "int8"],
      },
      {
        repoId: "onnx-community/Qwen2.5-VL-3B-Instruct-ONNX",
        label: "Qwen2.5-VL-3B",
        category: "misc",
        engine: "vision",
        roleTag: "Complex Diagram",
        approxBytes: 2350 * 1024 * 1024,
        minBufferBytes: 1536 * 1024 * 1024,
        preferredDtypes: ["q4f16", "q4", "bnb4", "int8"],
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
      mid: {
        textModel: MID_TIER_MODEL_ID,
        textLabel: "Qwen3-1.7B",
        visionModel: "onnx-community/Qwen3.5-0.8B-ONNX",
        visionLabel: "Qwen3.5-0.8B",
      },
      high: {
        textModel: HIGH_TIER_MODEL_ID,
        textLabel: "Qwen3-4B",
        visionModel: "onnx-community/Qwen3.5-0.8B-ONNX",
        visionLabel: "Qwen3.5-0.8B",
      },
    },
    fallbackVisionModel: "onnx-community/Qwen3.5-0.8B-ONNX",
    fallbackVisionLabel: "Qwen3.5-0.8B",
    ocrLangs: "tha+eng",
    ocrMinConfidence: 65,
    ocrMinChars: 8,
    maxMathSteps: 2,
    stepDelayMs: 40,
  };
  // #endregion

  // #region Runtime State
  let isTaskRunning = false;
  let activeTaskToken = 0;
  let navDebounceTimer = null;
  let sniffedHeartbeatPayload = null;
  let lastSniffedQuizResult = null;
  let lastModalScoreSnapshot = "";
  let lastBrokenYouTubeError = null;
  let courseLessons = [];
  let lessonsLoaded = false;
  let lessonsPromise = null;
  let dashboardApiUrl = null;
  const subjectProgressCache = new Map();

  let capturedRecId = null;
  let capturedOpenId = null;
  const capturedHeaders = {};

  const HEARTBEAT_INTERVAL_SEC = 10;
  const HEARTBEAT_STEP_SEC = 15;
  let syncCountdownSec = HEARTBEAT_INTERVAL_SEC;

  let forceSamplingOnRetry = false;

  let activeModelProfile = {
    tier: "detecting",
    device: "wasm",
    dtype: "q4f16",
    hasShaderF16: false,
    maxBufferSize: 0,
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
  const repoFilesCache = new Map();
  // #endregion

  // #region Subject List & UI + API Reconciliation Helpers
  function normStr(val) {
    return String(val || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function isGeneralTestCodeOrName(code, nameTh = "", nameEn = "") {
    const c = normStr(code);
    const th = normStr(nameTh);
    const en = normStr(nameEn);
    if (c === "xs02" || c === "xt02") return true;
    if (
      th.includes("ความรู้พื้นฐานทั่วไป") ||
      th.includes("ความรู้พื้นฐานเฉพาะสาขา")
    ) {
      return true;
    }
    if (en.includes("general knowledge")) return true;
    return false;
  }

  function isValidEnrolledSubject(s) {
    if (!s || typeof s !== "object") return false;
    if (s.course_type === "general-knowledge-test") return false;
    if (isGeneralTestCodeOrName(s.code, s.name_th, s.name_en)) return false;
    if (s.course_type && s.course_type !== "subject") return false;
    const cid = Number(s.course_id || 0);
    return (Number.isFinite(cid) && cid > 0) || Boolean(s.fromUI);
  }

  function getSubjectTagKeys(subjOrId) {
    const keys = new Set();
    if (subjOrId && typeof subjOrId === "object") {
      if (Number(subjOrId.course_id) > 0) {
        keys.add(`id:${Number(subjOrId.course_id)}`);
      }
      if (normStr(subjOrId.code)) {
        keys.add(`code:${normStr(subjOrId.code)}`);
      }
      if (normStr(subjOrId.name_th)) {
        keys.add(`th:${normStr(subjOrId.name_th)}`);
      }
      if (
        Number.isFinite(Number(subjOrId.uiIndex)) &&
        Number(subjOrId.uiIndex) >= 0
      ) {
        keys.add(`ui:${Number(subjOrId.uiIndex)}`);
      }
    } else if (subjOrId !== null && subjOrId !== undefined) {
      const str = String(subjOrId).trim();
      if (str) {
        if (/^\d+$/.test(str)) keys.add(`id:${Number(str)}`);
        keys.add(`code:${normStr(str)}`);
        keys.add(str);
      }
    }
    return [...keys];
  }

  function getSubjectTags() {
    try {
      return JSON.parse(sessionStorage.getItem(SUBJECT_TAGS_KEY) || "{}");
    } catch (_) {
      return {};
    }
  }

  function getSubjectTag(subjOrId) {
    const tags = getSubjectTags();
    for (const k of getSubjectTagKeys(subjOrId)) {
      if (tags[k]) return tags[k];
    }
    return null;
  }

  function setSubjectTag(subjOrId, status, reason = "") {
    const tags = getSubjectTags();
    const entry = {
      status,
      reason,
      updatedAt: Date.now(),
    };
    const keys = new Set(getSubjectTagKeys(subjOrId));

    const cid =
      typeof subjOrId === "object"
        ? Number(subjOrId.course_id || 0)
        : Number(subjOrId || 0);
    if (cid > 0) {
      if (status === "completed") {
        subjectProgressCache.set(cid, 100);
      }
      const storedSubj = getStoredSubjects().find(
        (s) => Number(s.course_id) === cid,
      );
      if (storedSubj) {
        for (const k of getSubjectTagKeys(storedSubj)) keys.add(k);
      }
    }

    for (const k of keys) {
      tags[k] = entry;
    }
    sessionStorage.setItem(SUBJECT_TAGS_KEY, JSON.stringify(tags));

    if (cid > 0) {
      const list = getStoredSubjects();
      const idx = list.findIndex((s) => Number(s.course_id) === cid);
      if (idx >= 0) {
        if (status === "completed") list[idx].percent_learn = 100;
        list[idx].eedTag = status;
        sessionStorage.setItem(SUBJECTS_KEY, JSON.stringify(list));
      }
    }

    applySubjectTagsToDashboardDOM();
    if (eedUI.panel) renderProgressionWidget();
  }

  function applySubjectTagsToDashboardDOM() {
    if (!isDashboardRoute(location.pathname)) return;
    const subjects = getStoredSubjects();
    for (const subj of subjects) {
      const tag = getSubjectTag(subj);
      if (!tag) continue;
      const live = findLiveDashboardCardForSubject(subj);
      if (live && live.cardEl) {
        live.cardEl.dataset.eedStatus = tag.status;
        if (tag.status === "broken") {
          live.cardEl.style.opacity = "0.55";
          live.cardEl.style.outline = "2px solid #f38ba8";
        } else if (tag.status === "completed") {
          live.cardEl.style.opacity = "0.75";
          live.cardEl.style.outline = "2px solid #a6e3a1";
        }
      }
    }
  }

  function getStoredSubjects() {
    try {
      const list = JSON.parse(sessionStorage.getItem(SUBJECTS_KEY) || "[]");
      return Array.isArray(list) ? list.filter(isValidEnrolledSubject) : [];
    } catch (_) {
      return [];
    }
  }

  function saveStoredSubjects(rawSubjects) {
    if (!Array.isArray(rawSubjects)) return;
    const existingById = new Map(
      getStoredSubjects().map((s) => [Number(s.course_id), s]),
    );

    const validSubjects = rawSubjects
      .filter(isValidEnrolledSubject)
      .map((s) => {
        const cid = Number(s.course_id || 0);
        const existing = existingById.get(cid);
        const tag = getSubjectTag(s);
        const cachedLearn = cid > 0 ? subjectProgressCache.get(cid) : undefined;
        const incomingLearn = Number(s.percent_learn ?? 0);
        const learnPct =
          tag?.status === "completed"
            ? 100
            : cachedLearn !== undefined
              ? cachedLearn
              : incomingLearn > 0
                ? incomingLearn
                : Number(existing?.percent_learn ?? 0);

        return {
          course_type: "subject",
          course_id: cid,
          open_id: s.open_id ? String(s.open_id) : existing?.open_id || "",
          code: String(s.code || existing?.code || "").trim(),
          name_th: String(s.name_th || existing?.name_th || "").trim(),
          name_en: String(s.name_en || existing?.name_en || "").trim(),
          register:
            typeof s.register === "boolean"
              ? s.register
              : String(s.register) === "true",
          recid: Number(s.recid || existing?.recid || 0),
          percent_pass: Number(
            s.percent_pass ?? existing?.percent_pass ?? MIN_PASS_SCORE_PERCENT,
          ),
          percent_learn: learnPct,
          percent_score: Number(
            s.percent_score ?? existing?.percent_score ?? 0,
          ),
          subject_score_stu: Number(
            s.subject_score_stu ?? existing?.subject_score_stu ?? 0,
          ),
          subject_score_total: Number(
            s.subject_score_total ?? existing?.subject_score_total ?? 0,
          ),
          subject_scroe_persen: Number(
            s.subject_scroe_persen ?? existing?.subject_scroe_persen ?? 0,
          ),
          uiIndex: Number.isFinite(Number(s.uiIndex))
            ? Number(s.uiIndex)
            : Number.isFinite(Number(existing?.uiIndex))
              ? Number(existing.uiIndex)
              : -1,
          fromUI: Boolean(s.fromUI || existing?.fromUI),
          eedTag: tag?.status || s.eedTag || existing?.eedTag || "",
        };
      });

    if (validSubjects.length > 0) {
      sessionStorage.setItem(SUBJECTS_KEY, JSON.stringify(validSubjects));
      sessionStorage.removeItem(DASHBOARD_RELOAD_KEY);
      if (eedUI.panel) renderProgressionWidget();
    }
  }

  function scrapeSubjectsFromDashboardUI() {
    const rootContainer =
      getElementByXPath(DASHBOARD_CONTAINER_XPATH) || document;
    const cardEls = [...rootContainer.querySelectorAll(".subject_card")];
    const uiCards = [];

    cardEls.forEach((cardEl, idx) => {
      const wrapper = cardEl.closest(".subject");
      if (
        wrapper?.id === "genaral-test" ||
        wrapper?.id === "general-test" ||
        cardEl.classList.contains("card-test")
      ) {
        return;
      }

      const code = (
        cardEl.querySelector(".module-code span")?.textContent || ""
      ).trim();
      const nameTh = (
        cardEl.querySelector(".subject-th span")?.textContent || ""
      ).trim();
      const nameEn = (
        cardEl.querySelector(".subject-en span")?.textContent || ""
      ).trim();

      if (isGeneralTestCodeOrName(code, nameTh, nameEn)) return;
      if (!code && !nameTh && !nameEn) return;

      const btnEl = cardEl.querySelector("button.btn-register");
      const btnText = (btnEl?.innerText || btnEl?.textContent || "").trim();
      const isRegistered = !/^(register|ลงทะเบียน|ลงทะเบียนเรียน)$/i.test(
        btnText,
      );

      uiCards.push({
        uiIndex: idx,
        code,
        name_th: nameTh,
        name_en: nameEn,
        register: isRegistered,
        btnText,
        cardEl,
        btnEl,
      });
    });

    return uiCards;
  }

  function reconcileDashboardSubjects(apiSubjects = getStoredSubjects()) {
    const uiCards = scrapeSubjectsFromDashboardUI();
    if (uiCards.length === 0) {
      return apiSubjects.filter(isValidEnrolledSubject);
    }

    const validApi = apiSubjects.filter(isValidEnrolledSubject);
    const usedApiIndices = new Set();

    const reconciled = uiCards.map((ui) => {
      const uiCode = normStr(ui.code);
      const uiTh = normStr(ui.name_th);
      const uiEn = normStr(ui.name_en);

      let matchIdx = -1;
      if (uiCode) {
        matchIdx = validApi.findIndex(
          (a, i) => !usedApiIndices.has(i) && normStr(a.code) === uiCode,
        );
      }
      if (matchIdx < 0 && uiTh) {
        matchIdx = validApi.findIndex(
          (a, i) => !usedApiIndices.has(i) && normStr(a.name_th) === uiTh,
        );
      }
      if (matchIdx < 0 && uiEn) {
        matchIdx = validApi.findIndex(
          (a, i) => !usedApiIndices.has(i) && normStr(a.name_en) === uiEn,
        );
      }

      const apiMatch = matchIdx >= 0 ? validApi[matchIdx] : null;
      if (matchIdx >= 0) usedApiIndices.add(matchIdx);

      const cid = Number(apiMatch?.course_id || 0);
      const cachedLearn = cid > 0 ? subjectProgressCache.get(cid) : undefined;

      const mergedObj = {
        course_type: "subject",
        course_id: cid,
        open_id: apiMatch?.open_id || "",
        code: ui.code || apiMatch?.code || "",
        name_th: ui.name_th || apiMatch?.name_th || "",
        name_en: ui.name_en || apiMatch?.name_en || "",
        register: ui.register,
        recid: Number(apiMatch?.recid || 0),
        percent_pass: Number(apiMatch?.percent_pass ?? MIN_PASS_SCORE_PERCENT),
        percent_learn:
          cachedLearn !== undefined
            ? cachedLearn
            : Number(apiMatch?.percent_learn ?? 0),
        percent_score: Number(apiMatch?.percent_score ?? 0),
        subject_score_stu: Number(apiMatch?.subject_score_stu ?? 0),
        subject_score_total: Number(apiMatch?.subject_score_total ?? 0),
        subject_scroe_persen: Number(apiMatch?.subject_scroe_persen ?? 0),
        uiIndex: ui.uiIndex,
        fromUI: true,
        _uiCardEl: ui.cardEl,
        _uiBtnEl: ui.btnEl,
      };

      const tag = getSubjectTag(mergedObj);
      if (tag?.status === "completed") {
        mergedObj.percent_learn = 100;
      } else if (mergedObj.percent_learn >= MIN_PASS_VIEW_PERCENT) {
        setSubjectTag(mergedObj, "completed", "100% progress");
      }

      return mergedObj;
    });

    saveStoredSubjects(reconciled);
    applySubjectTagsToDashboardDOM();
    return reconciled;
  }

  function findLiveDashboardCardForSubject(subj) {
    const uiCards = scrapeSubjectsFromDashboardUI();
    if (uiCards.length === 0) return null;

    const targetCode = normStr(subj.code);
    const targetTh = normStr(subj.name_th);
    const targetEn = normStr(subj.name_en);

    if (targetCode) {
      const byCode = uiCards.find((u) => normStr(u.code) === targetCode);
      if (byCode) return byCode;
    }
    if (targetTh) {
      const byTh = uiCards.find((u) => normStr(u.name_th) === targetTh);
      if (byTh) return byTh;
    }
    if (targetEn) {
      const byEn = uiCards.find((u) => normStr(u.name_en) === targetEn);
      if (byEn) return byEn;
    }
    if (Number.isFinite(subj.uiIndex) && subj.uiIndex >= 0) {
      return uiCards.find((u) => u.uiIndex === subj.uiIndex) || null;
    }
    return null;
  }

  function getSubjectScorePercent(subj) {
    const pScore = Number(subj.percent_score || 0);
    const pTypoScore = Number(subj.subject_scroe_persen || 0);
    const calcScore =
      Number(subj.subject_score_total) > 0
        ? (Number(subj.subject_score_stu || 0) /
            Number(subj.subject_score_total)) *
          100
        : 0;
    return Math.max(pScore, pTypoScore, Math.round(calcScore));
  }

  function isSubjectComplete(subj) {
    if (!subj || !isValidEnrolledSubject(subj)) return true;
    const tag = getSubjectTag(subj);
    if (tag?.status === "completed") return true;
    const cid = Number(subj.course_id || 0);
    const cachedLearn = cid > 0 ? subjectProgressCache.get(cid) : undefined;
    const viewPct =
      cachedLearn !== undefined ? cachedLearn : Number(subj.percent_learn || 0);
    return viewPct >= MIN_PASS_VIEW_PERCENT;
  }

  function isSubjectBroken(subj) {
    if (!subj) return false;
    return getSubjectTag(subj)?.status === "broken";
  }

  function hasActiveTasksForSubject(subjectId, tasks = getStoredTasks()) {
    const cid = Number(subjectId || 0);
    if (!cid) return false;
    return Object.values(tasks).some(
      (t) =>
        t &&
        Number(t.subjectId) === cid &&
        Number(t.percent) < 100 &&
        t.status !== "Completed" &&
        !String(t.status || "").includes("Unfinishable"),
    );
  }

  function getSubjectAttemptKey(subj) {
    return String(
      subj.course_id || subj.code || subj.name_th || subj.uiIndex || "",
    );
  }

  function getSubjectAttemptCount(subjOrId) {
    try {
      const key =
        typeof subjOrId === "object"
          ? getSubjectAttemptKey(subjOrId)
          : String(subjOrId);
      const map = JSON.parse(
        sessionStorage.getItem(SUBJECT_ATTEMPTS_KEY) || "{}",
      );
      return Number(map[key] || 0);
    } catch (_) {
      return 0;
    }
  }

  function incrementSubjectAttemptCount(subjOrId) {
    try {
      const key =
        typeof subjOrId === "object"
          ? getSubjectAttemptKey(subjOrId)
          : String(subjOrId);
      if (!key) return;
      const map = JSON.parse(
        sessionStorage.getItem(SUBJECT_ATTEMPTS_KEY) || "{}",
      );
      map[key] = Number(map[key] || 0) + 1;
      sessionStorage.setItem(SUBJECT_ATTEMPTS_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function resetSubjectAttempts() {
    sessionStorage.removeItem(SUBJECT_ATTEMPTS_KEY);
    sessionStorage.removeItem(SUBJECT_TAGS_KEY);
    sessionStorage.removeItem(QUIZ_ESCALATION_KEY);
    sessionStorage.removeItem(QUIZ_MEMORY_KEY);
    sessionStorage.removeItem(TARGET_SUBJECT_KEY);
    sessionStorage.removeItem(DASHBOARD_RELOAD_KEY);
    subjectProgressCache.clear();
    forceSamplingOnRetry = false;
  }

  function getNextIncompleteSubject(subjects = getStoredSubjects()) {
    const tasks = getStoredTasks();
    for (const s of subjects) {
      if (!isValidEnrolledSubject(s)) continue;
      if (isSubjectBroken(s)) continue;
      if (isSubjectComplete(s)) continue;
      if (hasActiveTasksForSubject(s.course_id, tasks)) continue;
      if (getSubjectAttemptCount(s) >= MAX_SUBJECT_PASS_RETRIES) {
        continue;
      }
      return s;
    }
    return null;
  }

  function scrapeSubjectProgressFromDOM() {
    const exactEl = document.querySelector(
      "#content > section > div.subject-progress__stats > article:nth-child(1) > div > div > div:nth-child(3) > span.subject-stat-card__value.subject-stat-card__value--accent",
    );
    const statEl =
      exactEl ||
      document.querySelector(
        ".subject-progress__stats article:first-child .subject-stat-card__value--accent, .subject-progress__stats .subject-stat-card__value--accent",
      );
    if (!statEl) return null;
    const rawText = (statEl.textContent || "").trim();
    const match = rawText.match(/(\d+(?:\.\d+)?)\s*%/);
    if (!match) return null;
    const val = Math.round(Number(match[1]));
    return Number.isFinite(val) && val >= 0 && val <= 100 ? val : null;
  }

  function applyProgressPercentDataToSubject(subjectId, rawData) {
    if (!subjectId || !rawData || typeof rawData !== "object") return null;
    const data = Array.isArray(rawData)
      ? rawData[0]
      : rawData.data && typeof rawData.data === "object"
        ? rawData.data
        : rawData;
    if (!data || typeof data !== "object") return null;

    const learnPct = Number(
      data.learn_percent ?? data.percent_learn ?? data.percent ?? -1,
    );
    if (!Number.isFinite(learnPct) || learnPct < 0) return null;

    const cid = Number(subjectId);
    subjectProgressCache.set(cid, learnPct);

    const list = getStoredSubjects();
    const idx = list.findIndex((s) => Number(s.course_id) === cid);
    if (idx >= 0) {
      list[idx].percent_learn = learnPct;
      if (data.score_percent !== undefined) {
        list[idx].percent_score = Number(data.score_percent);
      }
      if (data.score_student !== undefined) {
        list[idx].subject_score_stu = Number(data.score_student);
      }
      if (data.score_total !== undefined) {
        list[idx].subject_score_total = Number(data.score_total);
      }
      sessionStorage.setItem(SUBJECTS_KEY, JSON.stringify(list));
    }

    if (learnPct >= MIN_PASS_VIEW_PERCENT) {
      setSubjectTag(cid, "completed", "100% progress");
    }
    return learnPct;
  }

  async function fetchSubjectProgressPercent(
    subjectId,
    recId = null,
    forceRefresh = false,
  ) {
    if (!subjectId) return null;
    const cid = Number(subjectId);
    if (!forceRefresh && subjectProgressCache.has(cid)) {
      return { learn_percent: subjectProgressCache.get(cid) };
    }

    let tokens = {};
    try {
      tokens = getTokens();
    } catch (_) {
      return null;
    }

    const storedSubj = getStoredSubjects().find(
      (s) => Number(s.course_id) === cid,
    );
    const effectiveRecId =
      recId ||
      storedSubj?.recid ||
      capturedRecId ||
      sniffedHeartbeatPayload?.recid;

    const baseUrl = `https://e-ed.e-tech.ac.th/api/me/progress-percent/${subjectId}`;
    const urls = effectiveRecId
      ? [`${baseUrl}?recid=${effectiveRecId}`, baseUrl]
      : [baseUrl];

    for (const url of urls) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await _origFetch(url, {
          method: "GET",
          headers: buildEedApiHeaders(tokens),
          credentials: "include",
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const data = await res.json();
        const learnPct = applyProgressPercentDataToSubject(subjectId, data);
        return {
          ...data,
          learn_percent:
            learnPct !== null ? learnPct : Number(data?.learn_percent ?? 0),
        };
      } catch (_) {
        clearTimeout(timer);
      }
    }
    return null;
  }

  function getElementByXPath(xpath) {
    try {
      const result = document.evaluate(
        xpath,
        document,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null,
      );
      return result.singleNodeValue;
    } catch (_) {
      return null;
    }
  }

  function findRegisterButtonInDOM() {
    const exactBtn = getElementByXPath(REGISTER_BTN_XPATH);
    if (
      exactBtn &&
      exactBtn.offsetParent !== null &&
      !exactBtn.disabled &&
      /ลงทะเบียน|register/i.test(exactBtn.textContent || "")
    ) {
      return exactBtn;
    }

    const candidates = [...document.querySelectorAll("button")];
    return (
      candidates.find((btn) => {
        if (btn.offsetParent === null || btn.disabled) return false;
        const txt = (btn.innerText || btn.textContent || "").trim();
        return /^(ลงทะเบียน|ลงทะเบียนเรียน|register)$/i.test(txt);
      }) || null
    );
  }

  async function ensureSubjectRegistered(subjectObj = null) {
    if (
      subjectObj &&
      subjectObj.register === true &&
      !findRegisterButtonInDOM()
    ) {
      return true;
    }

    const waitEnd = Date.now() + 2500;
    let regBtn = findRegisterButtonInDOM();
    while (!regBtn && Date.now() < waitEnd) {
      await new Promise((r) => setTimeout(r, 150));
      regBtn = findRegisterButtonInDOM();
    }

    if (!regBtn) {
      return true;
    }

    setAutoBtnText("Auto: Registering subject...");
    regBtn.click();
    regBtn.dispatchEvent(new Event("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 600));

    await clickMatchingButton(/confirm|ยืนยัน|yes|ใช่|ตกลง|ok/i, 2500);
    await new Promise((r) => setTimeout(r, 1200));

    const sid = Number(subjectObj?.course_id || getSubjectId());
    if (sid) {
      const list = getStoredSubjects();
      const idx = list.findIndex((s) => Number(s.course_id) === sid);
      if (idx >= 0) {
        list[idx].register = true;
        sessionStorage.setItem(SUBJECTS_KEY, JSON.stringify(list));
      }
      lessonsLoaded = false;
      lessonsPromise = null;
    }

    return true;
  }

  function discoverApiUrlsFromPerformance() {
    try {
      if (typeof performance === "undefined" || !performance.getEntriesByType) {
        return [];
      }
      return performance
        .getEntriesByType("resource")
        .filter(
          (r) =>
            (r.initiatorType === "fetch" ||
              r.initiatorType === "xmlhttprequest") &&
            r.name.includes("/api/") &&
            !r.name.includes("/heartbeat") &&
            !r.name.includes("/v2Items"),
        )
        .map((r) => r.name);
    } catch (_) {
      return [];
    }
  }

  async function refreshDashboardSubjectsFromNetwork() {
    let tokens = {};
    try {
      tokens = getTokens();
    } catch (_) {
      return getStoredSubjects();
    }

    const perfApiUrls = discoverApiUrlsFromPerformance();
    const candidateUrls = [
      ...new Set(
        [
          dashboardApiUrl,
          ...perfApiUrls,
          "https://e-ed.e-tech.ac.th/api/student/dashboard",
          "https://e-ed.e-tech.ac.th/api/student/subject",
          "https://e-ed.e-tech.ac.th/api/student/subjects",
          "https://e-ed.e-tech.ac.th/api/dashboard",
          "https://e-ed.e-tech.ac.th/api/course/list",
        ].filter(Boolean),
      ),
    ];

    const reqHeaders = buildEedApiHeaders(tokens);

    for (const url of candidateUrls) {
      try {
        const res = await _origFetch(url, { headers: reqHeaders });
        if (!res.ok) continue;
        const data = await res.json();
        if (data && Array.isArray(data.subjects)) {
          dashboardApiUrl = url;
          saveStoredSubjects(data.subjects);
          return getStoredSubjects();
        }
      } catch (_) {}
    }

    return getStoredSubjects();
  }

  function navigateToPathSPA(targetPath) {
    const cleanTarget = targetPath.startsWith("/")
      ? targetPath
      : new URL(targetPath, location.origin).pathname;

    if (cleanTarget === "/") {
      const homeLink = document.querySelector(
        `a[href="/"], a[href="${location.origin}/"]`,
      );
      if (homeLink) {
        homeLink.click();
        return;
      }
    }

    history.pushState({}, "", cleanTarget);
    window.dispatchEvent(new PopStateEvent("popstate"));
    setTimeout(() => {
      if (location.pathname !== cleanTarget) {
        location.href = cleanTarget;
      }
    }, 500);
  }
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

  // #region Network Interceptors & Credential / Quiz Result Sniffing
  function captureQuizResultFromPayload(obj, sourceUrl = "") {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;

    if (
      obj.view_time !== undefined ||
      obj.full_time !== undefined ||
      obj.last_date_view !== undefined ||
      obj.itemid !== undefined
    ) {
      return;
    }

    const urlLow = String(sourceUrl || "").toLowerCase();
    const isSendAnswer = urlLow.includes("sendanswer");
    const isQuizEndpoint =
      isSendAnswer ||
      /quiz|exam|test|answer|submit|result|grade|check|score/.test(urlLow);

    const rawPercent =
      obj.percent_score ??
      obj.score_percent ??
      obj.persen ??
      obj.persen_score ??
      obj.score_persen ??
      (isQuizEndpoint || obj.pass !== undefined || obj.is_pass !== undefined
        ? obj.percent
        : undefined);
    const rawScore =
      obj.score ??
      obj.user_score ??
      obj.point ??
      obj.point_score ??
      obj.get_score ??
      obj.correct_count;
    const rawTotal =
      obj.total ??
      obj.full_score ??
      obj.max_score ??
      obj.total_score ??
      obj.all_score ??
      obj.full_point ??
      obj.question_count;

    let computedPercent = null;
    if (rawPercent !== undefined && rawPercent !== null && !isNaN(rawPercent)) {
      computedPercent = Math.round(Number(rawPercent));
    } else if (
      rawScore !== undefined &&
      rawTotal !== undefined &&
      Number(rawTotal) > 0
    ) {
      computedPercent = Math.round((Number(rawScore) / Number(rawTotal)) * 100);
    }

    if (
      computedPercent !== null &&
      Number.isFinite(computedPercent) &&
      (isSendAnswer ||
        isQuizEndpoint ||
        (rawScore !== undefined && rawTotal !== undefined) ||
        obj.pass !== undefined ||
        obj.is_pass !== undefined)
    ) {
      const passThreshold = MIN_PASS_SCORE_PERCENT;
      const serverPass =
        typeof obj.pass === "boolean"
          ? obj.pass
          : typeof obj.is_pass === "boolean"
            ? obj.is_pass
            : null;

      lastSniffedQuizResult = {
        percent: computedPercent,
        score: rawScore !== undefined ? Number(rawScore) : null,
        total: rawTotal !== undefined ? Number(rawTotal) : null,
        passed:
          serverPass !== null ? serverPass : computedPercent >= passThreshold,
        fromSendAnswer: isSendAnswer,
        timestamp: Date.now(),
      };
    }
  }

  function handleInterceptedProgressPercent(urlStr, resData = null) {
    if (!urlStr || !urlStr.includes("/progress-percent/")) return;
    try {
      const parsedUrl = new URL(urlStr, location.origin);
      const urlRecId = Number(parsedUrl.searchParams.get("recid"));
      if (urlRecId > 1) {
        capturedRecId = urlRecId;
      }
      const match = parsedUrl.pathname.match(/\/progress-percent\/(\d+)/);
      if (match && resData && typeof resData === "object") {
        applyProgressPercentDataToSubject(match[1], resData);
      }
    } catch (_) {}
  }

  function parseObjectForCredentials(obj, sourceUrl = "") {
    if (!obj || typeof obj !== "object") return;

    captureQuizResultFromPayload(obj, sourceUrl);

    if (!Array.isArray(obj) && Array.isArray(obj.subjects)) {
      if (sourceUrl) dashboardApiUrl = sourceUrl;
      saveStoredSubjects(obj.subjects);
      if (isDashboardRoute(location.pathname)) {
        reconcileDashboardSubjects(getStoredSubjects());
      }
    }

    if (Array.isArray(obj)) {
      obj.forEach((item) => parseObjectForCredentials(item, sourceUrl));
      return;
    }
    for (const key of Object.keys(obj)) {
      if (key === "set_learn_progress") continue;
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
        parseObjectForCredentials(val, sourceUrl);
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
      if (key === "authorization" && typeof v === "string") {
        saveTokens(
          v.replace(/^bearer\s+/i, "").trim(),
          getCookie("XSRF-TOKEN"),
        );
      }
      if (key === "x-xsrf-token" && typeof v === "string") {
        saveTokens(getSavedAuth(), v);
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
        const apiLessons = mapLessons(resData, subjectId);
        courseLessons = reconcileLessonsWithUI(apiLessons, subjectId);
        lessonsLoaded = true;
      }
    } catch (_) {}
  }

  window.addEventListener("message", (event) => {
    try {
      const origin = String(event.origin || "");
      if (
        !origin.includes("youtube.com") &&
        !origin.includes("youtube-nocookie.com")
      ) {
        return;
      }
      const data =
        typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      if (!data || typeof data !== "object") return;

      if (data.event === "onError") {
        lastBrokenYouTubeError = {
          code: Number(data.info ?? -1),
          timestamp: Date.now(),
        };
      } else if (data.event === "infoDelivery" && data.info) {
        const errCode =
          data.info.errorCode ?? data.info.videoData?.errorCode ?? null;
        if (errCode !== null && errCode !== undefined) {
          lastBrokenYouTubeError = {
            code: Number(errCode),
            timestamp: Date.now(),
          };
        }
      }
    } catch (_) {}
  });

  const _origFetch = pageWindow.fetch.bind(pageWindow);
  pageWindow.fetch = async function (...args) {
    const [resource, config] = args;
    const urlStr =
      typeof resource === "string" ? resource : resource?.url || "";
    const isEedRequest =
      !urlStr || urlStr.startsWith("/") || urlStr.includes("e-ed.e-tech.ac.th");

    if (isEedRequest) {
      handleInterceptedCourseItems(urlStr);
      handleInterceptedProgressPercent(urlStr);
      if (resource instanceof Request && resource.headers) {
        captureHeadersFromConfig(resource.headers);
      }
      if (config?.headers) captureHeadersFromConfig(config.headers);
      if (config?.body && typeof config.body === "string") {
        try {
          const payload = JSON.parse(config.body);
          parseObjectForCredentials(payload, urlStr);
          if (urlStr.includes("/heartbeat")) {
            sniffedHeartbeatPayload = payload;
          }
        } catch (_) {}
      }
    }

    const response = await _origFetch.apply(this, args);

    if (isEedRequest) {
      const cType = (response.headers?.get("content-type") || "").toLowerCase();
      const cLen = Number(response.headers?.get("content-length") || 0);
      if (
        !cType.includes("octet-stream") &&
        !cType.includes("wasm") &&
        cLen < 10 * 1024 * 1024
      ) {
        try {
          const clone = response.clone();
          const resData = await clone.json();
          parseObjectForCredentials(resData, urlStr);
          handleInterceptedCourseItems(urlStr, resData);
          handleInterceptedProgressPercent(urlStr, resData);
        } catch (_) {}
      }
    }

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
    handleInterceptedProgressPercent(this._eedUrl);
    return _xhrOpen.apply(this, arguments);
  };

  _xhrProto.send = function (body) {
    if (body && typeof body === "string") {
      try {
        const payload = JSON.parse(body);
        parseObjectForCredentials(payload, this._eedUrl);
        if (this._eedUrl.includes("/heartbeat")) {
          sniffedHeartbeatPayload = payload;
        }
      } catch (_) {}
    }
    this.addEventListener("load", function () {
      try {
        const resData = JSON.parse(this.responseText);
        parseObjectForCredentials(resData, this._eedUrl);
        handleInterceptedCourseItems(this._eedUrl, resData);
        handleInterceptedProgressPercent(this._eedUrl, resData);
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
      "No token yet. Please manually open a lesson or refresh once to register your session.",
    );
  }

  function buildEedApiHeaders(tokens, extra = {}) {
    const headers = {
      accept: "application/json, text/plain, */*",
      authorization: `Bearer ${tokens.auth || ""}`,
      "x-xsrf-token": tokens.xsrf || "",
      "x-csrf-token":
        capturedHeaders["x-csrf-token"] ||
        document
          .querySelector('meta[name="csrf-token"]')
          ?.getAttribute("content") ||
        "",
      "app-time": String(Math.floor(Date.now() / 1000)),
      ...extra,
    };
    const appNo =
      capturedHeaders["app-no"] ||
      document.querySelector('meta[name="app-no"]')?.getAttribute("content");
    if (appNo) headers["app-no"] = appNo;
    return headers;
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
        const reqHeaders = buildEedApiHeaders(tokens, {
          "content-type": "application/json",
        });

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

  function removeTaskById(id) {
    const tasks = getStoredTasks();
    if (tasks && Object.prototype.hasOwnProperty.call(tasks, id)) {
      delete tasks[id];
      saveStoredTasks(tasks);
      renderProgressionWidget();
    }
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
.head-pills { display: flex; align-items: center; gap: 5px; flex: none; }
.ver-pill {
  flex: none; font-size: 11px; font-weight: 700; color: #a6e3a1;
  background: rgba(166, 227, 161, 0.14); border: 1px solid rgba(166, 227, 161, 0.24);
  padding: 2px 7px; border-radius: 999px; white-space: nowrap;
}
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
.tab-history { margin-left: auto; }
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

.row-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.name-wrap { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
.name { min-width: 0; flex: 1; text-align: left; font-weight: 600; color: #cdd6f4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.name:hover { color: #b4befe; }
.role-tag {
  flex: none; font-size: 10px; font-weight: 600; color: #a6adc8;
  background: #24273a; padding: 1px 6px; border-radius: 5px;
}
.pct { flex: none; font-weight: 700; color: var(--c); font-size: 11.5px; }
.row-del {
  flex: none; width: 20px; height: 20px; border-radius: 6px;
  display: grid; place-items: center; font-size: 13px; font-weight: 700; line-height: 1;
  color: #6c7086; transition: background 0.15s ease, color 0.15s ease;
}
.row-del:hover { background: rgba(243, 139, 168, 0.16); color: #f38ba8; }
.bar { height: 6px; background: #11111b; border-radius: 3px; overflow: hidden; margin: 7px 0 6px; }
.bar > i { display: block; height: 100%; width: 0; background: var(--c); border-radius: 3px; transition: width 0.3s ease; }
.row-bot { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.chip { font-size: 10.5px; font-weight: 600; color: var(--c); background: var(--cb); padding: 2px 7px; border-radius: 999px; max-width: 56%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.time { flex: none; font-size: 11px; color: #a6adc8; }

.hist-detail {
  font-size: 11px; color: #bac2de; margin: 4px 0 6px; line-height: 1.4;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.hist-detail strong { color: #cdd6f4; font-weight: 600; }

.hist-toolbar {
  flex: none; background: rgba(49, 50, 68, 0.55); border: 1px solid #313244;
  border-radius: 10px; padding: 8px 10px; font-size: 11px; color: #bac2de;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
}
.hist-toolbar-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.hist-toolbar-info strong { color: #cdd6f4; font-weight: 700; }
.hist-toolbar-sub { font-size: 10px; color: #6c7086; }
.hist-toolbar-actions { display: flex; align-items: center; gap: 5px; flex: none; }
.act-btn.armed { background: #f38ba8; color: #11111b; }

.hist-lesson {
  --c: #89b4fa; --cb: rgba(137, 180, 250, 0.14);
  flex: none; background: #181825; border: 1px solid #313244; border-radius: 10px;
  box-shadow: inset 3px 0 0 var(--c); overflow: hidden;
}
.hist-lesson[data-state="done"] { --c: #a6e3a1; --cb: rgba(166, 227, 161, 0.14); }
.hist-lesson[data-state="blocked"] { --c: #f38ba8; --cb: rgba(243, 139, 168, 0.14); }

.hist-lesson-head {
  display: flex; align-items: center; gap: 6px; padding: 8px 9px 8px 11px;
  cursor: pointer; user-select: none; transition: background 0.15s ease;
}
.hist-lesson-head:hover { background: rgba(49, 50, 68, 0.45); }
.hist-chev { flex: none; width: 12px; font-size: 11px; color: #a6adc8; text-align: center; }
.hist-lesson-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.hist-lesson-title-row { display: flex; align-items: center; gap: 5px; min-width: 0; }
.hist-lesson-title {
  min-width: 0; flex: 1; font-weight: 600; font-size: 12px; color: #cdd6f4;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.hist-lesson-sub { display: flex; align-items: center; gap: 6px; font-size: 10.5px; color: #a6adc8; }
.hist-status-pill {
  flex: none; font-size: 10.5px; font-weight: 700; color: var(--c); background: var(--cb);
  padding: 2px 7px; border-radius: 999px; white-space: nowrap;
}
.hist-lesson-body {
  border-top: 1px solid #24273a; padding: 7px 8px 8px;
  display: flex; flex-direction: column; gap: 6px; background: rgba(17, 17, 27, 0.35);
}
.hist-attempt {
  --c: #89b4fa; --cb: rgba(137, 180, 250, 0.14);
  background: #1e1e2e; border: 1px solid #313244; border-radius: 8px;
  padding: 7px 9px 7px 11px; box-shadow: inset 3px 0 0 var(--c);
}
.hist-attempt[data-state="done"] { --c: #a6e3a1; --cb: rgba(166, 227, 161, 0.14); }
.hist-attempt[data-state="blocked"] { --c: #f38ba8; --cb: rgba(243, 139, 168, 0.14); }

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
    filter: "videos",
    clearTimer: null,
    expandedHistoryIds: new Set(),
    histClearArmed: false,
    histClearTimer: null,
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

  function eedFmtClock(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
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
    if (eedHost) return true;
    const container = document.body || document.documentElement;
    if (!container) return false;
    eedHost = document.createElement("div");
    eedHost.id = "eedRoot";
    eedHost.style.cssText =
      "all: initial; position: fixed; inset: 0; z-index: 2147483000; pointer-events: none;";
    eedRoot = eedHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = EED_CSS;
    eedRoot.appendChild(style);
    container.appendChild(eedHost);
    return true;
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
      parseInt(saved.width, 10) || 435,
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
    if (!injectStyles()) return false;
    if (eedUI.panel) return true;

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
      <div class="head-pills">
        <span class="ver-pill" title="Userscript version">v${SCRIPT_VERSION}</span>
        <button class="model-pill" type="button" title="Selected AI model"></button>
      </div>
      <span class="sync" title="Time until next sync"></span>
      <button class="icon-btn min" type="button" aria-label="Minimize" title="Minimize">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
    </header>
    <div class="tabs" role="tablist">
      <button class="tab" role="tab" type="button" data-f="videos"><span>Videos</span><b>0</b></button>
      <button class="clear" type="button">Clear all</button>
      <button class="tab tab-history" role="tab" type="button" data-f="history"><span>History</span><b>0/${MAX_HISTORY_LESSONS}</b></button>
      <button class="tab tab-models" role="tab" type="button" data-f="models"><span>Models</span><b>0/${AI_CONFIG.modelCatalog.length}</b></button>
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
      verPill: panel.querySelector(".ver-pill"),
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
    return true;
  }

  function eedCreateRow(id) {
    const row = eedEl("article", "row");
    const top = eedEl("div", "row-top");
    const name = eedEl("button", "name");
    name.type = "button";
    const pct = eedEl("span", "pct");
    const delBtn = eedEl("button", "row-del", "\u00d7");
    delBtn.type = "button";
    delBtn.title = "Clear video from queue";
    delBtn.setAttribute("aria-label", "Clear video from queue");
    top.append(name, pct, delBtn);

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
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      removeTaskById(id);
    });
    row._r = { name, pct, delBtn, bar, fill, chip, time };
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

  function getStoredLessonHistories() {
    try {
      const raw = JSON.parse(localStorage.getItem(QUIZ_HISTORY_KEY) || "[]");
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((item) => item && item.quizId && Array.isArray(item.entries))
        .slice(0, MAX_HISTORY_LESSONS);
    } catch (_) {
      return [];
    }
  }

  function saveStoredLessonHistories(list) {
    try {
      const trimmed = Array.isArray(list)
        ? list.slice(0, MAX_HISTORY_LESSONS)
        : [];
      localStorage.setItem(QUIZ_HISTORY_KEY, JSON.stringify(trimmed));
    } catch (_) {}
  }

  function upsertLessonHistoryEntry(quizId, meta, entry) {
    if (!quizId || !entry) return;
    const idStr = String(quizId);
    const list = getStoredLessonHistories();
    const existingIdx = list.findIndex((item) => String(item.quizId) === idStr);
    const scoreNum =
      entry.score !== null && Number.isFinite(Number(entry.score))
        ? Number(entry.score)
        : null;

    if (existingIdx >= 0) {
      const [existing] = list.splice(existingIdx, 1);
      if (meta?.lessonTitle && !/^Lesson \d+$/.test(meta.lessonTitle)) {
        existing.lessonTitle = meta.lessonTitle;
      }
      if (meta?.subjectCode) {
        existing.subjectCode = meta.subjectCode;
      }
      if (meta?.passThreshold !== undefined) {
        existing.passThreshold = Number(meta.passThreshold);
      }
      existing.updatedAt = entry.timestamp || Date.now();

      if (entry.attemptNum === 1 && existing.entries.length > 0) {
        existing.entries = [entry];
        existing.bestScore = scoreNum !== null ? scoreNum : -1;
        existing.passed = Boolean(meta?.passed);
      } else {
        existing.entries.push(entry);
        if (scoreNum !== null) {
          existing.bestScore = Math.max(
            Number(existing.bestScore ?? -1),
            scoreNum,
          );
        }
        if (meta?.passed) {
          existing.passed = true;
        }
      }
      list.unshift(existing);
    } else {
      list.unshift({
        quizId: idStr,
        lessonTitle: meta?.lessonTitle || `Lesson ${idStr}`,
        subjectCode: meta?.subjectCode || "",
        bestScore: scoreNum !== null ? scoreNum : -1,
        passThreshold: Number(meta?.passThreshold ?? MIN_PASS_SCORE_PERCENT),
        passed: Boolean(meta?.passed),
        updatedAt: entry.timestamp || Date.now(),
        entries: [entry],
      });
    }

    if (list.length > MAX_HISTORY_LESSONS) {
      list.length = MAX_HISTORY_LESSONS;
    }
    saveStoredLessonHistories(list);
    if (eedUI.panel) renderProgressionWidget();
  }

  function removeLessonHistory(quizId) {
    const idStr = String(quizId);
    const next = getStoredLessonHistories().filter(
      (item) => String(item.quizId) !== idStr,
    );
    eedUI.expandedHistoryIds.delete(idStr);
    saveStoredLessonHistories(next);
    renderProgressionWidget();
  }

  function clearAllLessonHistories() {
    try {
      localStorage.removeItem(QUIZ_HISTORY_KEY);
    } catch (_) {}
    eedUI.expandedHistoryIds.clear();
    eedUI.histClearArmed = false;
    clearTimeout(eedUI.histClearTimer);
    renderProgressionWidget();
  }

  function eedBuildHistoryCard(entry) {
    const row = eedEl("article", "hist-attempt");
    row.dataset.state = entry.state || "active";

    const top = eedEl("div", "row-top");
    const nameWrap = eedEl("div", "name-wrap");
    const titleLabel = entry.isRetry
      ? `Retry #${entry.attemptNum - 1} (Attempt #${entry.attemptNum})`
      : `Attempt #${entry.attemptNum} (Initial)`;
    const name = eedEl("span", "name", titleLabel);
    const modelTag = eedEl("span", "role-tag", entry.model || "AI");
    nameWrap.append(name, modelTag);

    const hasRawFrac =
      entry.rawScore !== null &&
      entry.rawScore !== undefined &&
      entry.rawTotal !== null &&
      entry.rawTotal !== undefined;
    const scoreText =
      entry.score !== null && Number.isFinite(Number(entry.score))
        ? hasRawFrac
          ? `${entry.score}% (${entry.rawScore}/${entry.rawTotal})`
          : `${entry.score}%`
        : "N/A";
    const pctEl = eedEl("span", "pct", scoreText);
    top.append(nameWrap, pctEl);

    const bar = eedEl("div", "bar");
    const fill = document.createElement("i");
    const pctVal =
      entry.score !== null && Number.isFinite(Number(entry.score))
        ? eedClamp(Number(entry.score), 0, 100)
        : 0;
    fill.style.width = `${pctVal}%`;
    bar.appendChild(fill);

    const detail = eedEl("div", "hist-detail");
    if (entry.qNumber) {
      const qSnippet = entry.questionText ? ` — ${entry.questionText}` : "";
      const choiceSnippet = entry.choiceText
        ? ` → Picked #${entry.choiceIndex}: "${entry.choiceText}"`
        : entry.choiceIndex
          ? ` → Picked #${entry.choiceIndex}`
          : "";
      detail.textContent = `Q${entry.qNumber}${qSnippet}${choiceSnippet}`;
      detail.title = `Q${entry.qNumber}${qSnippet}${choiceSnippet}`;
    } else {
      detail.textContent = "Initial full-quiz AI submission";
    }

    const bot = eedEl("div", "row-bot");
    const chip = eedEl("span", "chip", entry.outcome || "Submitted");
    const time = eedEl(
      "span",
      "time",
      `${eedFmtClock(entry.timestamp)} • Need ${entry.passThreshold ?? MIN_PASS_SCORE_PERCENT}%`,
    );
    bot.append(chip, time);

    row.append(top, bar, detail, bot);
    return row;
  }

  function eedRenderHistoryTab(ui) {
    for (const [id, row] of ui.rows) {
      row.remove();
      ui.rows.delete(id);
    }

    const histories = getStoredLessonHistories();
    if (histories.length === 0) {
      ui.list.innerHTML = "";
      ui.list.hidden = true;
      ui.empty.hidden = false;
      eedSetText(
        ui.empty,
        `No quiz history yet. Up to ${MAX_HISTORY_LESSONS} most recent lessons are kept automatically.`,
      );
      return;
    }

    ui.empty.hidden = true;
    ui.list.hidden = false;
    ui.list.innerHTML = "";

    const activeLessonId = String(getCurrentLessonIdFromUrl() || "");

    const validIds = new Set(histories.map((h) => String(h.quizId)));
    for (const id of [...ui.expandedHistoryIds]) {
      if (!validIds.has(id)) ui.expandedHistoryIds.delete(id);
    }

    const toolbar = eedEl("div", "hist-toolbar");
    const infoBox = eedEl("div", "hist-toolbar-info");
    const mainInfo = eedEl("div");
    mainInfo.innerHTML = `Saved: <strong>${histories.length} / ${MAX_HISTORY_LESSONS} lessons</strong>`;
    const subInfo = eedEl(
      "div",
      "hist-toolbar-sub",
      "Oldest lesson auto-clears after 5",
    );
    infoBox.append(mainInfo, subInfo);

    const actions = eedEl("div", "hist-toolbar-actions");

    if (histories.length > 1) {
      const allExpanded = histories.every((h) =>
        ui.expandedHistoryIds.has(String(h.quizId)),
      );
      const toggleAllBtn = eedEl(
        "button",
        "act-btn dl-model",
        allExpanded ? "Collapse all" : "Expand all",
      );
      toggleAllBtn.type = "button";
      toggleAllBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (allExpanded) {
          ui.expandedHistoryIds.clear();
        } else {
          histories.forEach((h) => ui.expandedHistoryIds.add(String(h.quizId)));
        }
        renderProgressionWidget();
      });
      actions.appendChild(toggleAllBtn);
    }

    const clearHistBtn = eedEl(
      "button",
      "act-btn del-model" + (ui.histClearArmed ? " armed" : ""),
      ui.histClearArmed ? "Confirm?" : "Clear all",
    );
    clearHistBtn.type = "button";
    clearHistBtn.title = "Clear all saved quiz history";
    clearHistBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (ui.histClearArmed) {
        clearAllLessonHistories();
        return;
      }
      ui.histClearArmed = true;
      clearTimeout(ui.histClearTimer);
      ui.histClearTimer = setTimeout(() => {
        ui.histClearArmed = false;
        if (eedUI.panel) renderProgressionWidget();
      }, 3000);
      renderProgressionWidget();
    });
    actions.appendChild(clearHistBtn);

    toolbar.append(infoBox, actions);
    ui.list.appendChild(toolbar);

    histories.forEach((lessonHist) => {
      const idStr = String(lessonHist.quizId);
      const isExpanded = ui.expandedHistoryIds.has(idStr);
      const bestScore = Number(lessonHist.bestScore ?? -1);
      const passThreshold = Number(
        lessonHist.passThreshold ?? MIN_PASS_SCORE_PERCENT,
      );
      const lessonState = lessonHist.passed
        ? "done"
        : bestScore >= 0
          ? "active"
          : "blocked";

      const card = eedEl("section", "hist-lesson");
      card.dataset.state = lessonState;

      const head = eedEl("div", "hist-lesson-head");
      const chev = eedEl("span", "hist-chev", isExpanded ? "▾" : "▸");

      const meta = eedEl("div", "hist-lesson-meta");
      const titleRow = eedEl("div", "hist-lesson-title-row");
      const titleEl = eedEl(
        "span",
        "hist-lesson-title",
        lessonHist.lessonTitle,
      );
      titleEl.title = lessonHist.lessonTitle;
      titleRow.appendChild(titleEl);

      if (lessonHist.subjectCode) {
        titleRow.appendChild(eedEl("span", "role-tag", lessonHist.subjectCode));
      }
      if (idStr === activeLessonId) {
        titleRow.appendChild(eedEl("span", "role-tag", "Current"));
      }

      const attemptCount = lessonHist.entries.length;
      const subLine = eedEl(
        "div",
        "hist-lesson-sub",
        `${attemptCount} ${attemptCount === 1 ? "attempt" : "attempts"} • Need ${passThreshold}% • ${eedFmtClock(lessonHist.updatedAt)}`,
      );
      meta.append(titleRow, subLine);

      const statusText = lessonHist.passed
        ? `Passed ${Math.max(0, bestScore)}%`
        : bestScore >= 0
          ? `Best ${bestScore}%`
          : "No score";
      const statusPill = eedEl("span", "hist-status-pill", statusText);

      const delLessonBtn = eedEl("button", "row-del", "\u00d7");
      delLessonBtn.type = "button";
      delLessonBtn.title = "Remove this lesson from history";
      delLessonBtn.setAttribute(
        "aria-label",
        "Remove this lesson from history",
      );
      delLessonBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        removeLessonHistory(idStr);
      });

      head.addEventListener("click", () => {
        if (ui.expandedHistoryIds.has(idStr)) {
          ui.expandedHistoryIds.delete(idStr);
        } else {
          ui.expandedHistoryIds.add(idStr);
        }
        renderProgressionWidget();
      });

      head.append(chev, meta, statusPill, delLessonBtn);
      card.appendChild(head);

      if (isExpanded) {
        const body = eedEl("div", "hist-lesson-body");
        [...lessonHist.entries].reverse().forEach((entry) => {
          body.appendChild(eedBuildHistoryCard(entry));
        });
        card.appendChild(body);
      }

      ui.list.appendChild(card);
    });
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
    const bufGb =
      activeModelProfile.maxBufferSize > 0
        ? ` • ${(activeModelProfile.maxBufferSize / (1024 * 1024 * 1024)).toFixed(1)}GB buf`
        : "";
    hwInfo.innerHTML = `Tier: <strong>${activeModelProfile.tier.toUpperCase()}</strong> (${activeModelProfile.device.toUpperCase()} • ${activeModelProfile.cores}c • ${activeModelProfile.ramGb || "?"}GB${bufGb})`;
    bannerTop.appendChild(hwInfo);

    if (activeModelProfile.isManualMain) {
      const resetBtn = eedEl("button", "auto-tier-btn", "Default (1.7B)");
      resetBtn.type = "button";
      resetBtn.title = "Reset Main model back to default Qwen3-1.7B";
      resetBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        resetMainModelToAuto();
      });
      bannerTop.appendChild(resetBtn);
    }

    const activeLine = eedEl("div");
    const modeLabel = activeModelProfile.isManualMain
      ? " (Manual)"
      : " (Default)";
    activeLine.innerHTML = `Main: <strong>${activeModelProfile.textLabel}</strong>${modeLabel} • Vision: <strong>${activeModelProfile.visionLabel}</strong>`;
    banner.append(bannerTop, activeLine);
    ui.list.appendChild(banner);

    const mainHead = eedEl("div", "cat-head");
    mainHead.innerHTML = `<span>Main Models</span><span>Batch quiz reasoning & math</span>`;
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

    const subjects = getStoredSubjects();
    const completedSubjects = subjects.filter(isSubjectComplete).length;
    const subjSuffix =
      subjects.length > 0
        ? ` • ${completedSubjects}/${subjects.length} subj`
        : "";

    eedSetText(
      ui.sub,
      stats.count === 0
        ? `Queue is empty${subjSuffix}`
        : `${stats.active} running, ${stats.done} done` +
            (stats.blocked ? `, ${stats.blocked} blocked` : "") +
            subjSuffix,
    );

    if (ui.verPill) {
      eedSetText(ui.verPill, `v${SCRIPT_VERSION}`);
    }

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

    const downloadedCount = AI_CONFIG.modelCatalog.filter(
      (m) => downloadedModelsMap.get(m.repoId)?.isDownloaded,
    ).length;
    const historyLessonCount = getStoredLessonHistories().length;

    const counts = {
      videos: String(stats.count),
      history: `${historyLessonCount}/${MAX_HISTORY_LESSONS}`,
      models: `${downloadedCount}/${AI_CONFIG.modelCatalog.length}`,
    };

    for (const [f, btn] of Object.entries(ui.tabs)) {
      eedSetText(btn.querySelector("b"), counts[f] ?? "0");
      btn.setAttribute("aria-selected", String(ui.filter === f));
    }
    ui.clearBtn.hidden =
      stats.count === 0 || ui.filter === "models" || ui.filter === "history";

    if (ui.filter === "models") {
      eedRenderModelsTab(ui);
      return;
    }

    if (ui.filter === "history") {
      eedRenderHistoryTab(ui);
      return;
    }

    if (ui.rows.size === 0 && ui.list.children.length > 0) {
      ui.list.innerHTML = "";
    }

    const rank = { active: 0, blocked: 1, done: 2 };
    const entries = ids
      .map((id, i) => ({ id, i, task: tasks[id] || {} }))
      .map((e) => ({ ...e, state: eedTaskState(e.task) }))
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
        "No videos in the queue. Start auto-run and they will show up here.",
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
    if (!eedEnsureUI()) return;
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
      setAutoBtnText(isAuto ? "Stop auto-run" : "Auto-complete all courses");
    }
  }

  function addAutoButton() {
    if (!injectStyles()) return;
    if (eedUI.auto) return;
    const btn = eedEl("button", "auto");
    btn.type = "button";
    btn.innerHTML = `<span class="auto-dot" aria-hidden="true"></span><span class="auto-label"></span><span class="auto-dot" aria-hidden="true"></span>`;
    eedRoot.appendChild(btn);
    eedUI.auto = btn;
    updateAutoBtnUI();

    btn.addEventListener("click", async () => {
      if (sessionStorage.getItem(AUTO_RUN_KEY)) {
        sessionStorage.removeItem(AUTO_RUN_KEY);
        activeTaskToken++;
        isTaskRunning = false;
        activeDownloadState = null;
        resetSubjectAttempts();
        updateAutoBtnUI();
      } else {
        sessionStorage.setItem(AUTO_RUN_KEY, "1");
        activeTaskToken++;
        isTaskRunning = false;
        resetSubjectAttempts();
        updateAutoBtnUI();
        executeCurrentTask();
      }
    });
  }

  function eedShowModal({ tone, icon, title, bodyNodes, button }) {
    if (!injectStyles()) return;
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

  function showQuizSafetyStopPopup(bestScore, passThreshold, attemptsDone) {
    const p1 = eedEl("p");
    p1.append(
      `The quiz did not reach the `,
      eedEl("strong", null, `${passThreshold}%`),
      ` pass threshold after `,
      eedEl("strong", null, `${attemptsDone}`),
      ` attempts (best score achieved: `,
      eedEl("strong", null, `${Math.max(0, bestScore)}%`),
      `).`,
    );
    const p2 = eedEl(
      "p",
      null,
      "Auto-run paused instead of skipping the unpassed quiz. You can switch to another model in the Models tab or click Auto-complete to retry.",
    );
    eedShowModal({
      tone: "warn",
      icon: "!",
      title: "Quiz pass threshold not reached",
      bodyNodes: [p1, p2],
      button: "Dismiss",
    });
  }

  function showCompletionPopup(customTitle = "All courses completed") {
    const brokenCount = getStoredSubjects().filter(isSubjectBroken).length;
    const msg =
      brokenCount > 0
        ? `All available subjects reached 100% progress (${brokenCount} broken subject(s) were tagged and skipped).`
        : "All enrolled subjects have reached 100% progress.";
    const p = eedEl("p", null, msg);
    eedShowModal({
      tone: "ok",
      icon: "\u2713",
      title: customTitle,
      bodyNodes: [p],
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
        syncCountdownSec = HEARTBEAT_INTERVAL_SEC;
        return;
      }

      syncCountdownSec--;
      if (syncCountdownSec < 0) syncCountdownSec = HEARTBEAT_INTERVAL_SEC;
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

      syncCountdownSec = HEARTBEAT_INTERVAL_SEC;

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

        const targetLessonId = task.lessonid || id;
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

          const serverViewTime = Number(task.viewTime || 0);
          const safeAnchor =
            serverViewTime > 0
              ? serverViewTime
              : Math.min(HEARTBEAT_STEP_SEC, Number(task.position || 5));
          const nextPosition =
            task.fullTime > 0
              ? Math.min(Number(task.fullTime), safeAnchor + HEARTBEAT_STEP_SEC)
              : safeAnchor + HEARTBEAT_STEP_SEC;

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
            const newViewTime = Number(hbData.view_time ?? task.viewTime ?? 0);
            task.percent = hbData.percent ?? task.percent;
            task.viewTime = newViewTime;
            task.fullTime = hbData.full_time ?? task.fullTime;
            task.position = newViewTime > 0 ? newViewTime : safeAnchor;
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

              if (task.subjectId) {
                const stillActiveInSubj = Object.values(tasks).some(
                  (t) =>
                    t &&
                    String(t.id) !== String(id) &&
                    Number(t.subjectId) === Number(task.subjectId) &&
                    Number(t.percent) < 100 &&
                    t.status !== "Completed" &&
                    !String(t.status || "").includes("Unfinishable"),
                );
                if (!stillActiveInSubj) {
                  subjectProgressCache.delete(Number(task.subjectId));
                  await fetchSubjectProgressPercent(
                    task.subjectId,
                    task.recid,
                    true,
                  );
                }
              }
            }
          } else if (hbData && hbData.success === false) {
            task.status = "Unfinishable Error";
            if (task.subjectId) {
              setSubjectTag(task.subjectId, "broken", "Heartbeat rejected");
            }
          }
        } catch (_) {
          task.status = "Error";
        }

        tasks[id] = task;
        await new Promise((r) => setTimeout(r, 1000));
      }

      saveStoredTasks(tasks);
      renderProgressionWidget();
    }, HEARTBEAT_INTERVAL_SEC * 1000);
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

  function selectChoiceInLiveDOM(choiceIndex, preferredChoiceText = "") {
    const items = [...document.querySelectorAll(".options .option-item")];
    if (items.length === 0) return false;

    const cleanTarget = normStr(preferredChoiceText);
    if (cleanTarget) {
      const textMatchedIdx = items.findIndex((item) => {
        const node = item.querySelector(".option-text") || item;
        return normStr(normalizeText(node.innerHTML)) === cleanTarget;
      });
      if (textMatchedIdx >= 0) {
        return triggerInputSelection(items[textMatchedIdx]);
      }
    }

    if (choiceIndex >= 0 && items[choiceIndex]) {
      return triggerInputSelection(items[choiceIndex]);
    }

    return false;
  }

  function smartClickNext(maxWait = 450) {
    return new Promise((resolve) => {
      const tryFind = () => {
        const found = [
          ...document.querySelectorAll("button:not([disabled])"),
        ].find((b) => {
          if (b.offsetParent === null) return false;
          const txt = (b.innerText || b.textContent || "").trim();
          return (
            /^(next|ถัดไป|ต่อไป|ข้อถัดไป)$/i.test(txt) ||
            /next|ถัดไป/i.test(txt)
          );
        });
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

  function smartClickPrev(maxWait = 350) {
    return new Promise((resolve) => {
      const tryFind = () => {
        const found = [
          ...document.querySelectorAll("button:not([disabled])"),
        ].find((b) => {
          if (b.offsetParent === null) return false;
          const txt = (b.innerText || b.textContent || "").trim();
          return /^(prev|previous|back|ก่อนหน้า|ย้อนกลับ|ข้อก่อนหน้า)$/i.test(
            txt,
          );
        });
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

  function clickQuestionNavPill(questionNumber1Based) {
    const targetStr = String(questionNumber1Based);
    const navButtons = [
      ...document.querySelectorAll(
        "main button, .quiz-nav button, .question-nav button, .pagination button, .pagination a, .card button",
      ),
    ];
    const pill = navButtons.find((el) => {
      if (el.offsetParent === null || el.disabled) return false;
      if (el.closest(".options")) return false;
      const txt = (el.innerText || el.textContent || "").trim();
      return txt === targetStr;
    });
    if (pill) {
      pill.click();
      return true;
    }
    return false;
  }

  function clickMatchingButton(regex, maxWait = 4000) {
    return new Promise((resolve) => {
      const start = Date.now();
      const iv = setInterval(() => {
        const btns = [...document.querySelectorAll("button")];
        const target = btns.find((b) => {
          if (b.closest("#eedRoot")) return false;
          if (b.offsetParent === null || b.disabled) return false;
          const text = (b.innerText || b.textContent || "").trim();
          return regex.test(text);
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
      }, 45);
    });
  }

  function getVisibleModalText() {
    const modalSelectors = [
      ".swal-modal",
      ".swal-title",
      ".swal-text",
      ".swal2-popup",
      ".swal2-title",
      ".swal2-html-container",
      ".modal.show .modal-content",
      ".modal-content",
      ".modal-dialog",
      "[role='dialog']",
      ".quiz-result",
      ".score-box",
    ];
    const seen = new Set();
    const parts = [];
    for (const sel of modalSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.closest("#eedRoot")) continue;
        if (
          el.offsetParent === null &&
          getComputedStyle(el).display === "none"
        ) {
          continue;
        }
        const txt = (el.innerText || el.textContent || "")
          .replace(/\s+/g, " ")
          .trim();
        if (txt && !seen.has(txt)) {
          seen.add(txt);
          parts.push(txt);
        }
      }
    }
    return parts.join(" | ");
  }

  function scrapeVisibleResultText() {
    const modalTxt = getVisibleModalText();
    if (modalTxt) return modalTxt;

    const containers = [...document.querySelectorAll("main .card-body")];
    return containers
      .map((el) =>
        (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim(),
      )
      .filter(Boolean)
      .join(" | ");
  }

  async function waitAndConfirmModal() {
    lastModalScoreSnapshot = "";
    await clickMatchingButton(/confirm|ยืนยัน|ส่ง|submit/i, 3000);
    await new Promise((r) => setTimeout(r, 200));

    await clickMatchingButton(/yes|ใช่/i, 5000);
    await new Promise((r) => setTimeout(r, 450));

    const okayRegex = /^(okay|ตกลง|ok)$/i;
    const start = Date.now();
    while (Date.now() - start < 8000) {
      const snap = getVisibleModalText();
      if (snap) lastModalScoreSnapshot = snap;
      const btns = [...document.querySelectorAll("button")];
      const okBtn = btns.find((b) => {
        if (b.closest("#eedRoot")) return false;
        if (b.offsetParent === null || b.disabled) return false;
        const text = (b.innerText || b.textContent || "").trim();
        return okayRegex.test(text);
      });
      if (okBtn) {
        const modalBox =
          okBtn.closest(
            ".swal-modal, .swal2-popup, .modal-content, .modal-dialog, [role='dialog']",
          ) || okBtn.parentElement?.parentElement;
        const boxText = modalBox
          ? (modalBox.innerText || modalBox.textContent || "")
              .replace(/\s+/g, " ")
              .trim()
          : "";
        const preClickSnap = [boxText, getVisibleModalText()]
          .filter(Boolean)
          .join(" | ");
        if (preClickSnap) lastModalScoreSnapshot = preClickSnap;
        okBtn.click();
        okBtn.dispatchEvent(new Event("click", { bubbles: true }));
        break;
      }
      await new Promise((r) => setTimeout(r, 120));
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

  function buildQuestionSignature(qPayload) {
    if (!qPayload) return "";
    const normalizedChoices = [...qPayload.choices]
      .map((c) => normStr(c.text) || c.images.join(","))
      .sort()
      .join("|");
    return `${normStr(qPayload.questionText)}|${qPayload.questionImgUrls.join(",")}|${normalizedChoices}`;
  }

  function isPreTestItem(item) {
    if (!item || item.item_type !== "Q") return false;
    const typeQuiz = normStr(item.type_quiz);
    const lessonType = normStr(item.lesson_type);
    if (typeQuiz === "pre" || lessonType === "pre") return true;
    if (typeQuiz === "post" || lessonType === "post") return false;
    return /ก่อนเรียน|pre[\s\-_]?test/i.test(String(item.title || ""));
  }

  function mapLessons(apiData, subjectId) {
    const lessons = [];
    const sections = Array.isArray(apiData)
      ? apiData
      : Array.isArray(apiData?.data)
        ? apiData.data
        : Array.isArray(apiData?.items)
          ? apiData.items
          : [];

    sections.forEach((section) => {
      if (section && Array.isArray(section.child)) {
        section.child.forEach((item) => {
          const isQuiz = item.item_type === "Q";
          const isPreTest = isPreTestItem(item);
          const targetUrl = isQuiz
            ? "/subject/" + subjectId + "/quiz/" + item.itemid
            : "/subject/" + subjectId + "/topic/" + item.itemid + "/lesson";

          const stuPct = Number(item.student_percent ?? 0);
          const calcPct =
            Number(item.item_score) > 0
              ? (Number(item.stu_score || 0) / Number(item.item_score)) * 100
              : 0;
          const bestQuizPct = Math.max(stuPct, calcPct);
          const passThreshold = Number(
            item.percent_pass ?? MIN_PASS_SCORE_PERCENT,
          );

          const isViewSuccess =
            String(item.view_success || "").toUpperCase() === "Y";

          const isComplete = isQuiz
            ? isPreTest
              ? isViewSuccess
              : bestQuizPct >= passThreshold
            : isViewSuccess ||
              item.item_complete === "Y" ||
              Number(item.percent) >= 100;

          lessons.push({
            id: String(item.itemid),
            title: item.title,
            type: item.item_type,
            typeQuiz: item.type_quiz || "",
            lessonType: item.lesson_type || "",
            isPreTest,
            passThreshold,
            studentPercent: bestQuizPct,
            url: targetUrl,
            viewSuccess: !isQuiz || isPreTest ? isViewSuccess : false,
            canView: true,
            complete: isComplete,
          });
        });
      }
    });
    return lessons;
  }

  function scrapeLessonsFromUI(subjectId) {
    const links = [
      ...document.querySelectorAll(
        `#sidebar a[href*="/subject/${subjectId}/"], a[href*="/subject/${subjectId}/topic/"], a[href*="/subject/${subjectId}/quiz/"]`,
      ),
    ];
    const seen = new Set();
    const uiLessons = [];

    for (const a of links) {
      const href = a.getAttribute("href") || "";
      const match = href.match(/\/(topic|quiz)\/(\d+)/);
      if (!match) continue;

      const kind = match[1];
      const id = String(match[2]);
      if (seen.has(id)) continue;
      seen.add(id);

      const urlPath = new URL(href, location.origin).pathname;
      const title = (
        a.querySelector("span")?.textContent ||
        a.textContent ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim();

      const isQuizKind = kind === "quiz";
      const isPreTest =
        isQuizKind &&
        !/หลังเรียน|post[\s\-_]?test/i.test(title) &&
        /ก่อนเรียน|pre[\s\-_]?test/i.test(title);

      const rowContainer = a.closest("li") || a.parentElement || a;
      const uiComplete = Boolean(
        a.querySelector(
          ".fa-check, .fa-circle-check, .text-success, [data-complete='true']",
        ) ||
        a.classList.contains("text-success") ||
        a.classList.contains("completed") ||
        a.classList.contains("done") ||
        rowContainer.classList.contains("completed") ||
        rowContainer.classList.contains("done"),
      );

      uiLessons.push({
        id,
        title,
        type: isQuizKind ? "Q" : "L",
        typeQuiz: isPreTest ? "Pre" : "",
        lessonType: isPreTest ? "Pre" : "",
        isPreTest,
        passThreshold: MIN_PASS_SCORE_PERCENT,
        url: urlPath,
        viewSuccess: !isQuizKind || isPreTest ? uiComplete : false,
        canView: true,
        complete: uiComplete,
      });
    }

    return uiLessons;
  }

  function reconcileLessonsWithUI(apiLessons, subjectId) {
    const uiLessons = scrapeLessonsFromUI(subjectId);
    if (uiLessons.length === 0) return apiLessons;
    if (!apiLessons || apiLessons.length === 0) return uiLessons;

    const uiMap = new Map(uiLessons.map((u) => [u.id, u]));
    const merged = apiLessons.map((apiItem) => {
      const uiMatch = uiMap.get(apiItem.id);
      if (!uiMatch) return apiItem;
      uiMap.delete(apiItem.id);

      const hasExplicitApiType =
        normStr(apiItem.typeQuiz) !== "" ||
        normStr(apiItem.lessonType) === "pre" ||
        normStr(apiItem.lessonType) === "post";
      const isPreTest = hasExplicitApiType
        ? Boolean(apiItem.isPreTest)
        : Boolean(apiItem.isPreTest || uiMatch.isPreTest);

      return {
        ...apiItem,
        title: uiMatch.title || apiItem.title,
        url: uiMatch.url || apiItem.url,
        isPreTest,
        viewSuccess:
          apiItem.type !== "Q" || isPreTest
            ? Boolean(apiItem.viewSuccess || uiMatch.viewSuccess)
            : false,
        canView: true,
        complete:
          apiItem.type !== "Q" || isPreTest
            ? Boolean(apiItem.complete || uiMatch.complete)
            : Boolean(apiItem.complete),
      };
    });

    for (const extraUiItem of uiMap.values()) {
      merged.push(extraUiItem);
    }

    return merged;
  }

  function isLessonAlreadyDoneOrQueued(lesson, tasks = getStoredTasks()) {
    if (!lesson) return true;
    if (lesson.complete) return true;
    if ((lesson.type !== "Q" || lesson.isPreTest) && lesson.viewSuccess) {
      return true;
    }
    const task = tasks?.[String(lesson.id)];
    if (!task) return false;
    const status = String(task.status || "");
    if (status.includes("Unfinishable")) return true;
    if (Number(task.percent) >= 100 || status === "Completed") return true;
    if (Number(task.viewTime || 0) >= 1 || Number(task.percent || 0) > 0) {
      return true;
    }
    return false;
  }

  async function fetchCourseLessons(subjectId, forceRefresh = false) {
    if (!subjectId) return [];
    if (!forceRefresh && lessonsLoaded && courseLessons.length > 0) {
      courseLessons = reconcileLessonsWithUI(courseLessons, subjectId);
      return courseLessons;
    }
    if (forceRefresh) {
      lessonsLoaded = false;
      lessonsPromise = null;
    }
    if (lessonsPromise) return lessonsPromise;

    lessonsPromise = (async () => {
      try {
        const tokens = getTokens();
        const storedSubj = getStoredSubjects().find(
          (s) => Number(s.course_id) === Number(subjectId),
        );
        const realRecId =
          storedSubj?.recid || capturedRecId || sniffedHeartbeatPayload?.recid;
        const url =
          "https://e-ed.e-tech.ac.th/api/course/" +
          subjectId +
          "/v2Items" +
          (realRecId ? "?recid=" + realRecId : "");
        const res = await _origFetch(url, {
          method: "GET",
          headers: buildEedApiHeaders(tokens),
          credentials: "include",
        });
        if (!res.ok) throw new Error("API error");
        const apiLessons = mapLessons(await res.json(), subjectId);
        courseLessons = reconcileLessonsWithUI(apiLessons, subjectId);
        lessonsLoaded = true;
        return courseLessons;
      } catch (_) {
        lessonsPromise = null;
        const uiFallback = scrapeLessonsFromUI(subjectId);
        if (uiFallback.length > 0) {
          courseLessons = uiFallback;
          return courseLessons;
        }
        return [];
      }
    })();
    return lessonsPromise;
  }

  async function finishSubjectAndAdvance(subjectId, subjectObj = null) {
    if (subjectObj) {
      incrementSubjectAttemptCount(subjectObj);
    } else if (subjectId) {
      incrementSubjectAttemptCount(subjectId);
    }
    sessionStorage.removeItem(TARGET_SUBJECT_KEY);
    setAutoBtnText("Auto: Subject finished! Checking next course...");
    await new Promise((r) => setTimeout(r, 400));

    navigateToPathSPA("/");
  }

  async function goToNextLesson(currentId) {
    const subjectId = getSubjectId();
    if (!subjectId) {
      navigateToPathSPA("/");
      return;
    }
    try {
      setAutoBtnText("Auto: Checking lesson completion status...");
      let allItems = await fetchCourseLessons(subjectId, true);
      const tasks = getStoredTasks();
      const index = allItems.findIndex((l) => l.id === String(currentId));

      const searchOrder =
        index >= 0
          ? [...allItems.slice(index + 1), ...allItems.slice(0, index)]
          : allItems;

      let next = searchOrder.find(
        (item) => !isLessonAlreadyDoneOrQueued(item, tasks),
      );

      if (next) {
        navigateToPathSPA(next.url);
      } else {
        const progressData = await fetchSubjectProgressPercent(
          subjectId,
          null,
          true,
        );
        const learnPct = Number(
          progressData?.learn_percent ?? scrapeSubjectProgressFromDOM() ?? -1,
        );
        if (learnPct >= MIN_PASS_VIEW_PERCENT) {
          setSubjectTag(subjectId, "completed", "100% progress");
        }
        await finishSubjectAndAdvance(subjectId);
      }
    } catch (_) {
      navigateToPathSPA("/");
    }
  }

  async function waitForContentReady(taskToken = activeTaskToken) {
    await new Promise((r) => setTimeout(r, 300));
    const maxTime = Date.now() + 15000;
    while (Date.now() < maxTime) {
      if (
        location.pathname.includes("/lesson") ||
        /\/topic\/\d+/.test(location.pathname)
      ) {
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
      await new Promise((r) => setTimeout(r, 90));
    }
    return false;
  }
  // #endregion

  // #region Dashboard & Subject Entry Orchestrator
  async function waitForBackgroundVideosToSettle(taskToken = activeTaskToken) {
    const maxWait = Date.now() + 600000;
    while (Date.now() < maxWait) {
      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return false;
      }
      const tasks = getStoredTasks();
      const pending = Object.values(tasks).filter(
        (t) =>
          t &&
          t.percent < 100 &&
          t.status !== "Completed" &&
          !String(t.status || "").includes("Unfinishable"),
      );
      if (pending.length === 0) return true;
      setAutoBtnText(
        `Auto: Waiting for ${pending.length} background video(s) to hit 100%...`,
      );
      await new Promise((r) => setTimeout(r, 2000));
    }
    return true;
  }

  async function openSubjectFromDashboardUI(
    nextSubj,
    taskToken = activeTaskToken,
  ) {
    const waitForRouteLeave = async (maxMs = 1200) => {
      const end = Date.now() + maxMs;
      while (Date.now() < end) {
        if (!isDashboardRoute(location.pathname)) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return !isDashboardRoute(location.pathname);
    };

    const liveCard = findLiveDashboardCardForSubject(nextSubj);

    if (liveCard) {
      const btn = liveCard.btnEl;
      const btnText = (btn?.innerText || btn?.textContent || "").trim();

      if (btn && /^(register|ลงทะเบียน|ลงทะเบียนเรียน)$/i.test(btnText)) {
        setAutoBtnText(
          `Auto: Registering ${nextSubj.code || nextSubj.name_th}...`,
        );
        btn.click();
        btn.dispatchEvent(new Event("click", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 500));

        await clickMatchingButton(/confirm|ยืนยัน|yes|ใช่|ตกลง|ok/i, 3000);
        if (await waitForRouteLeave(1500)) {
          return;
        }
      }

      const updatedCard = findLiveDashboardCardForSubject(nextSubj) || liveCard;
      const targetClickEl = updatedCard.btnEl || updatedCard.cardEl;
      if (targetClickEl) {
        targetClickEl.click();
        targetClickEl.dispatchEvent(new Event("click", { bubbles: true }));
        if (await waitForRouteLeave(1200)) {
          return;
        }
      }
    }

    if (nextSubj.course_id > 0) {
      navigateToPathSPA(`/subject/${nextSubj.course_id}`);
    } else {
      incrementSubjectAttemptCount(nextSubj);
      setAutoBtnText("Auto: Could not open subject card, skipping...");
      await new Promise((r) => setTimeout(r, 500));
      if (taskToken === activeTaskToken) {
        await handleDashboardOrchestration(taskToken);
      }
    }
  }

  async function handleDashboardOrchestration(taskToken = activeTaskToken) {
    try {
      setAutoBtnText("Auto: Comparing UI & API subjects...");

      const uiWaitStart = Date.now();
      while (
        scrapeSubjectsFromDashboardUI().length === 0 &&
        Date.now() - uiWaitStart < 3500
      ) {
        if (taskToken !== activeTaskToken) return;
        await new Promise((r) => setTimeout(r, 200));
      }

      const apiSubjects = await refreshDashboardSubjectsFromNetwork();
      if (taskToken !== activeTaskToken) return;
      const subjects = reconcileDashboardSubjects(apiSubjects);

      if (subjects.length === 0) {
        if (!sessionStorage.getItem(DASHBOARD_RELOAD_KEY)) {
          sessionStorage.setItem(DASHBOARD_RELOAD_KEY, "1");
          setAutoBtnText("Auto: Reloading dashboard to capture subjects...");
          await new Promise((r) => setTimeout(r, 500));
          location.reload();
          return;
        }

        sessionStorage.removeItem(DASHBOARD_RELOAD_KEY);
        sessionStorage.removeItem(AUTO_RUN_KEY);
        updateAutoBtnUI();
        alert(
          "Could not detect any subjects on the dashboard UI or API. Please ensure you are logged in on (/) and try again.",
        );
        return;
      }

      const nextSubj = getNextIncompleteSubject(subjects);

      if (!nextSubj) {
        const hadPending = Object.values(getStoredTasks()).some(
          (t) =>
            t &&
            t.percent < 100 &&
            t.status !== "Completed" &&
            !String(t.status || "").includes("Unfinishable"),
        );
        await waitForBackgroundVideosToSettle(taskToken);
        if (
          !sessionStorage.getItem(AUTO_RUN_KEY) ||
          taskToken !== activeTaskToken
        ) {
          return;
        }

        if (hadPending) {
          const recheckSubj = getNextIncompleteSubject(getStoredSubjects());
          if (recheckSubj) {
            await handleDashboardOrchestration(taskToken);
            return;
          }
        }

        sessionStorage.removeItem(AUTO_RUN_KEY);
        resetSubjectAttempts();
        updateAutoBtnUI();
        showCompletionPopup("All courses completed!");
        return;
      }

      const displayName =
        nextSubj.code || nextSubj.name_th || `Subject #${nextSubj.course_id}`;
      const knownLearnPct = subjectProgressCache.get(
        Number(nextSubj.course_id),
      );
      const statusTag = !nextSubj.register
        ? "Register"
        : knownLearnPct !== undefined
          ? `${knownLearnPct}% progress`
          : "Checking progress";
      setAutoBtnText(`Auto: Opening ${displayName} (${statusTag})...`);

      if (nextSubj.course_id > 0) {
        sessionStorage.setItem(TARGET_SUBJECT_KEY, String(nextSubj.course_id));
      }
      if (nextSubj.recid > 0) capturedRecId = nextSubj.recid;
      if (nextSubj.open_id) capturedOpenId = nextSubj.open_id;

      courseLessons = [];
      lessonsLoaded = false;
      lessonsPromise = null;

      await openSubjectFromDashboardUI(nextSubj, taskToken);
    } finally {
      isTaskRunning = false;
    }
  }

  async function handleSubjectOverviewPage(taskToken = activeTaskToken) {
    try {
      const subjectId = getSubjectId();
      if (!subjectId) return;
      const cid = Number(subjectId);

      const subjects = getStoredSubjects();
      const subjObj = subjects.find((s) => Number(s.course_id) === cid);

      if (subjObj && isSubjectComplete(subjObj)) {
        setAutoBtnText("Auto: Subject already 100%! Returning to list...");
        navigateToPathSPA("/");
        return;
      }

      setAutoBtnText("Auto: Checking subject registration...");
      await ensureSubjectRegistered(subjObj);

      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return;
      }

      setAutoBtnText("Auto: Checking subject progress...");
      let learnPct = null;

      const progressData = await fetchSubjectProgressPercent(
        subjectId,
        subjObj?.recid,
        true,
      );
      if (progressData && Number.isFinite(Number(progressData.learn_percent))) {
        learnPct = Number(progressData.learn_percent);
      }

      if (learnPct === null && subjectProgressCache.has(cid)) {
        learnPct = subjectProgressCache.get(cid);
      }

      if (learnPct === null) {
        const domWaitEnd = Date.now() + 1800;
        while (Date.now() < domWaitEnd) {
          if (taskToken !== activeTaskToken) return;
          if (subjectProgressCache.has(cid)) {
            learnPct = subjectProgressCache.get(cid);
            break;
          }
          const domPct = scrapeSubjectProgressFromDOM();
          if (domPct !== null) {
            learnPct = domPct;
            applyProgressPercentDataToSubject(subjectId, {
              learn_percent: domPct,
            });
            break;
          }
          await new Promise((r) => setTimeout(r, 150));
        }
      }

      if (learnPct !== null && learnPct >= MIN_PASS_VIEW_PERCENT) {
        setSubjectTag(cid, "completed", "100% progress");
        setAutoBtnText("Auto: Subject 100% completed! Returning to list...");
        await new Promise((r) => setTimeout(r, 250));
        navigateToPathSPA("/");
        return;
      }

      const pctLabel = learnPct !== null ? ` (${learnPct}%)` : "";
      setAutoBtnText(`Auto: Loading subject lessons${pctLabel}...`);
      const lessons = await fetchCourseLessons(subjectId);
      if (taskToken !== activeTaskToken) return;

      if (!lessons || lessons.length === 0) {
        const domLessonLink = document.querySelector(
          `a[href*="/subject/${subjectId}/topic/"], a[href*="/subject/${subjectId}/quiz/"]`,
        );
        if (domLessonLink) {
          domLessonLink.click();
          return;
        }

        setAutoBtnText("Auto: No lessons found, skipping subject...");
        await finishSubjectAndAdvance(subjectId, subjObj);
        return;
      }

      const tasks = getStoredTasks();
      const firstIncomplete = lessons.find(
        (l) => !isLessonAlreadyDoneOrQueued(l, tasks),
      );
      const targetLesson = firstIncomplete || lessons[0];

      navigateToPathSPA(targetLesson.url);
    } finally {
      isTaskRunning = false;
    }
  }
  // #endregion

  // #region Video & Lesson Automation
  function inspectYouTubeIframeHealth(ytIframe) {
    if (!ytIframe) {
      return { broken: true, reason: "Missing YouTube iframe" };
    }
    const src = String(
      ytIframe.getAttribute("src") || ytIframe.src || "",
    ).trim();
    if (!src) {
      return { broken: true, reason: "Empty YouTube iframe src" };
    }
    const embedMatch = src.match(/\/embed\/([^?&/]+)/i);
    if (embedMatch) {
      const vidId = String(embedMatch[1] || "").trim();
      if (!vidId || /^(null|undefined|none|error)$/i.test(vidId)) {
        return { broken: true, reason: "Invalid YouTube video ID" };
      }
    }
    if (
      lastBrokenYouTubeError &&
      Date.now() - lastBrokenYouTubeError.timestamp < 30000
    ) {
      return {
        broken: true,
        reason: `YouTube player error (${lastBrokenYouTubeError.code})`,
      };
    }
    return { broken: false, reason: "" };
  }

  async function handleBrokenVideoAndSkipSubject(
    subjectId,
    topicId,
    title,
    reason,
  ) {
    setReloadRetryCount(topicId, 0);

    const tasks = getStoredTasks();
    tasks[topicId] = {
      id: String(topicId),
      subjectId: Number(subjectId || 0),
      title: title,
      percent: 0,
      viewTime: 0,
      fullTime: 0,
      status: `Unfinishable (${reason})`,
    };
    saveStoredTasks(tasks);
    renderProgressionWidget();

    if (subjectId) {
      setSubjectTag(subjectId, "broken", reason);
    }

    setAutoBtnText(`Auto: ${reason} — tagging subject as broken & skipping...`);
    await new Promise((r) => setTimeout(r, 700));
    await finishSubjectAndAdvance(subjectId);
  }

  async function performSkipVideoForCurrentTab(taskToken = activeTaskToken) {
    const topicId = getCurrentLessonIdFromUrl();
    const subjectId = getSubjectId();

    sniffedHeartbeatPayload = null;
    lastBrokenYouTubeError = null;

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

      await handleBrokenVideoAndSkipSubject(
        subjectId,
        topicId,
        title,
        "Missing Video",
      );
      return false;
    }

    const initialHealth = inspectYouTubeIframeHealth(ytIframe);
    if (initialHealth.broken) {
      await handleBrokenVideoAndSkipSubject(
        subjectId,
        topicId,
        title,
        initialHealth.reason,
      );
      return false;
    }

    setAutoBtnText("Auto: Forcing system session intercept...");

    let waitAttempts = 0;
    while (
      (!sniffedHeartbeatPayload ||
        String(sniffedHeartbeatPayload.itemid || "") !== String(topicId) ||
        !capturedHeaders["app-no"]) &&
      waitAttempts < 30
    ) {
      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return false;
      }

      const healthCheck = inspectYouTubeIframeHealth(ytIframe);
      if (healthCheck.broken) {
        await handleBrokenVideoAndSkipSubject(
          subjectId,
          topicId,
          title,
          healthCheck.reason,
        );
        return false;
      }

      if (ytIframe && ytIframe.contentWindow && waitAttempts % 4 === 0) {
        try {
          ytIframe.contentWindow.postMessage(
            JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
            "*",
          );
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

    const postWaitHealth = inspectYouTubeIframeHealth(ytIframe);
    if (postWaitHealth.broken) {
      await handleBrokenVideoAndSkipSubject(
        subjectId,
        topicId,
        title,
        postWaitHealth.reason,
      );
      return false;
    }

    const matchedPayload =
      sniffedHeartbeatPayload &&
      String(sniffedHeartbeatPayload.itemid || "") === String(topicId)
        ? sniffedHeartbeatPayload
        : null;

    const exactLessonId = matchedPayload?.lessonid;
    const exactRecId = matchedPayload?.recid || capturedRecId;
    const initialPosition = eedClamp(
      Number(matchedPayload?.position || 5),
      1,
      15,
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

      await handleBrokenVideoAndSkipSubject(
        subjectId,
        topicId,
        title,
        "Broken Video Session",
      );
      return false;
    }

    const reqHeaders = buildEedApiHeaders(tokens, {
      "content-type": "application/json",
      "app-no": appNo,
    });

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
      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return false;
      }

      const loopHealth = inspectYouTubeIframeHealth(ytIframe);
      if (loopHealth.broken) {
        await handleBrokenVideoAndSkipSubject(
          subjectId,
          topicId,
          title,
          loopHealth.reason,
        );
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

        await handleBrokenVideoAndSkipSubject(
          subjectId,
          topicId,
          title,
          "Unresponsive Video",
        );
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
          tasks[topicId].position = vTime > 0 ? vTime : initialPosition;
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

  async function processAllLessonSubTabs(taskToken = activeTaskToken) {
    try {
      const topicId = getCurrentLessonIdFromUrl();
      const subjectId = getSubjectId();

      if (subjectId && topicId) {
        const latestLessons = await fetchCourseLessons(subjectId, true);
        const currentLesson = latestLessons.find(
          (l) => l.id === String(topicId),
        );
        if (currentLesson && isLessonAlreadyDoneOrQueued(currentLesson)) {
          setAutoBtnText("Auto: Lesson already finished! Skipping...");
          await new Promise((r) => setTimeout(r, 250));
          isTaskRunning = false;
          await goToNextLesson(topicId);
          return;
        }
      }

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
          const success = await performSkipVideoForCurrentTab(taskToken);
          if (!success) return;
        }
      } else {
        for (let i = 0; i < subTabs.length; i++) {
          if (
            !sessionStorage.getItem(AUTO_RUN_KEY) ||
            taskToken !== activeTaskToken
          ) {
            return;
          }

          subTabs = getSubTabs();
          const tab = subTabs[i];
          if (!tab) continue;

          setAutoBtnText(`Auto: Subtab ${i + 1}/${subTabs.length}`);

          if (!tab.classList.contains("active")) {
            tab.click();
            await new Promise((r) => setTimeout(r, 800));
          }

          await waitForContentReady(taskToken);

          const hasVideos = !!(
            document.querySelector("iframe[src*='youtube']") ||
            document.querySelector(".lesson-youtube-block")
          );
          if (hasVideos) {
            const success = await performSkipVideoForCurrentTab(taskToken);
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

      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return;
      }

      setAutoBtnText("Auto: All subtabs completed! Moving to next topic...");
      await new Promise((r) => setTimeout(r, 300));
      isTaskRunning = false;
      await goToNextLesson(topicId);
    } finally {
      isTaskRunning = false;
    }
  }
  // #endregion

  // #region Hardware Detection, Repo File Resolution & Memory-Safe Model Loader
  function getCatalogEntry(repoId) {
    return AI_CONFIG.modelCatalog.find((m) => m.repoId === repoId) || null;
  }

  function isOOMError(err) {
    const msg = String(err?.message || err || "");
    return /bad_alloc|out of memory|memory|buffer|allocation|create a session|rangeerror|exceeds the supported range/i.test(
      msg,
    );
  }

  function isMissingModelFileError(err) {
    const msg = String(err?.message || err || "");
    return /could not locate file|404|not found|entry not found|no such file|locale/i.test(
      msg,
    );
  }

  function getLowMemorySessionOptions() {
    return {
      enableMemPattern: false,
      enableCpuMemArena: false,
      executionMode: "sequential",
    };
  }

  async function resolveAvailableDtypesForRepo(repoId, hasShaderF16) {
    const catalog = getCatalogEntry(repoId);
    const baseOrder = catalog?.preferredDtypes || [
      "q4f16",
      "q8",
      "q4",
      "bnb4",
      "int8",
    ];
    const preferred = hasShaderF16
      ? baseOrder
      : [
          ...baseOrder.filter((d) => d !== "q4f16"),
          ...(baseOrder.includes("q4f16") ? ["q4f16"] : []),
        ];

    try {
      let fileMetaMap = repoFilesCache.get(repoId);
      if (!fileMetaMap) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        let res = await _origFetch(
          `https://huggingface.co/api/models/${repoId}?blobs=true`,
          { signal: controller.signal },
        ).catch(() => null);
        if (!res || !res.ok) {
          res = await _origFetch(
            `https://huggingface.co/api/models/${repoId}`,
            { signal: controller.signal },
          );
        }
        clearTimeout(timer);
        if (res && res.ok) {
          const meta = await res.json();
          fileMetaMap = new Map();
          for (const s of meta?.siblings || []) {
            const fname = String(s.rfilename || "");
            const fsize = Number(s.size || s.lfs?.size || 0);
            if (fname) fileMetaMap.set(fname, fsize);
          }
          repoFilesCache.set(repoId, fileMetaMap);
        }
      }

      if (fileMetaMap && fileMetaMap.size > 0) {
        const safeUnder2GiB = [];
        const over2GiB = [];
        const MAX_SAFE_SINGLE_FILE = 2147483648;

        for (const dtype of preferred) {
          const suffix = `_${dtype}.onnx`;
          const dataSuffix = `_${dtype}.onnx_data`;
          let found = false;
          let maxBytes = 0;

          for (const [fname, fsize] of fileMetaMap.entries()) {
            if (fname.endsWith(suffix) || fname.endsWith(dataSuffix)) {
              found = true;
              if (fsize > maxBytes) maxBytes = fsize;
            }
          }

          if (found) {
            if (maxBytes >= MAX_SAFE_SINGLE_FILE) {
              over2GiB.push(dtype);
            } else {
              safeUnder2GiB.push(dtype);
            }
          }
        }

        const ordered = [...safeUnder2GiB, ...over2GiB];
        if (ordered.length > 0) return ordered;
      }
    } catch (_) {}

    return preferred;
  }

  async function disposeCurrentTextPipeline() {
    if (!textPipelinePromise) return;
    try {
      const existingPipe = await textPipelinePromise.catch(() => null);
      await existingPipe?.dispose?.();
    } catch (_) {}
    textPipelinePromise = null;
  }

  function applyMainModelSelection(repoId) {
    const entry = getCatalogEntry(repoId);
    if (!entry || entry.category !== "main") return false;

    if (activeModelProfile.textModel !== repoId) {
      disposeCurrentTextPipeline();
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
    if (activeModelProfile.textModel !== MID_TIER_MODEL_ID) {
      disposeCurrentTextPipeline();
    }
    activeModelProfile.textModel = MID_TIER_MODEL_ID;
    activeModelProfile.textLabel = AI_CONFIG.tiers.mid.textLabel;
    activeModelProfile.activeLabel = AI_CONFIG.tiers.mid.textLabel;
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

      const device = hasWebGPU && !isSoftware ? "webgpu" : "wasm";

      let tier = "mid";
      if (
        device === "webgpu" &&
        maxBufferSize >= 2600 * 1024 * 1024 &&
        (isDiscrete || cores >= 10) &&
        (ramGb === 0 || ramGb >= 8)
      ) {
        tier = "high";
      }

      const dtype = device === "webgpu" ? "q4f16" : "q8";
      const tierModels = AI_CONFIG.tiers[tier];

      activeModelProfile = {
        tier,
        device,
        dtype,
        hasShaderF16,
        maxBufferSize,
        gpuName: adapterName || (hasWebGPU ? "WebGPU Adapter" : "CPU / WASM"),
        cores,
        ramGb,
        textModel: MID_TIER_MODEL_ID,
        textLabel: AI_CONFIG.tiers.mid.textLabel,
        visionModel: tierModels.visionModel,
        visionLabel: tierModels.visionLabel,
        activeLabel: AI_CONFIG.tiers.mid.textLabel,
        isManualMain: false,
      };

      try {
        const savedMain = localStorage.getItem(STORAGE_KEY_SELECTED_MAIN);
        if (savedMain && !applyMainModelSelection(savedMain)) {
          localStorage.removeItem(STORAGE_KEY_SELECTED_MAIN);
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
              if (/\.onnx$/i.test(urlObj.pathname)) {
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
        entry.isDownloaded = entry.hasWeights;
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

  async function buildTextPipelineWithDtypeFallback(
    tf,
    repoId,
    label,
    device,
    hasShaderF16,
  ) {
    const candidateDtypes = await resolveAvailableDtypesForRepo(
      repoId,
      hasShaderF16,
    );
    let lastErr = null;

    for (const dtype of candidateDtypes) {
      const onProgress = createDownloadTracker(repoId, label);
      try {
        const pipe = await tf.pipeline("text-generation", repoId, {
          device,
          dtype,
          session_options: getLowMemorySessionOptions(),
          progress_callback: onProgress,
        });
        activeModelProfile.dtype = dtype;
        return pipe;
      } catch (err) {
        lastErr = err;
        if (isMissingModelFileError(err)) {
          continue;
        }
        throw err;
      }
    }

    throw lastErr || new Error(`No compatible ONNX weights found for ${label}`);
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
        const pipe = await buildTextPipelineWithDtypeFallback(
          tf,
          item.repoId,
          item.label,
          profile.device,
          profile.hasShaderF16,
        );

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

        const candidateDtypes = await resolveAvailableDtypesForRepo(
          item.repoId,
          profile.hasShaderF16,
        );
        let loaded = false;
        let lastVisionErr = null;

        for (const dtype of candidateDtypes) {
          const onProgress = createDownloadTracker(item.repoId, item.label);
          try {
            const processor = await tf.AutoProcessor.from_pretrained(
              item.repoId,
              {
                progress_callback: onProgress,
              },
            );
            const model = await ModelClass.from_pretrained(item.repoId, {
              device: profile.device,
              dtype,
              session_options: getLowMemorySessionOptions(),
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
            loaded = true;
            break;
          } catch (err) {
            lastVisionErr = err;
            if (isMissingModelFileError(err)) continue;
            throw err;
          }
        }

        if (!loaded) {
          throw lastVisionErr || new Error(`Failed to load ${item.label}`);
        }
      }

      activeDownloadState = null;
      updateAutoBtnUI();
      await refreshDownloadedModelsList();
    } catch (err) {
      activeDownloadState = null;
      updateAutoBtnUI();
      await deleteCachedModel(item.repoId);

      const extraHint =
        isOOMError(err) && item.repoId === HIGH_TIER_MODEL_ID
          ? "\n\nYour browser/GPU ran out of buffer memory (std::bad_alloc) for Qwen3-4B. Please use Qwen3-1.7B instead."
          : "";
      alert(`Failed to download ${item.label}:\n${err.message}${extraHint}`);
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
        setAutoBtnDownloadProgress(null);
        if (sessionStorage.getItem(AUTO_RUN_KEY)) {
          setAutoBtnText(`AI: ${label} ready — preparing solver...`);
        } else {
          updateAutoBtnUI();
        }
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

        const fallbackOrder = [profile.textModel, MID_TIER_MODEL_ID];
        const uniqueChain = [];
        let startReached = false;
        for (const repoId of fallbackOrder) {
          if (repoId === profile.textModel) startReached = true;
          if (startReached && !uniqueChain.includes(repoId)) {
            uniqueChain.push(repoId);
          }
        }

        let lastError = null;
        for (const candidateRepoId of uniqueChain) {
          const entry = getCatalogEntry(candidateRepoId) || {
            repoId: candidateRepoId,
            label: "Qwen3-1.7B",
          };

          activeModelProfile.textModel = entry.repoId;
          activeModelProfile.textLabel = entry.label;
          activeModelProfile.activeLabel = entry.label;
          setAutoBtnDownloadProgress(
            0,
            `Loading ${entry.label} (${profile.device})...`,
          );
          renderProgressionWidget();

          try {
            const pipe = await buildTextPipelineWithDtypeFallback(
              tf,
              entry.repoId,
              entry.label,
              profile.device,
              profile.hasShaderF16,
            );

            activeDownloadState = null;
            setAutoBtnDownloadProgress(null);
            if (sessionStorage.getItem(AUTO_RUN_KEY)) {
              setAutoBtnText(`AI: ${entry.label} loaded — starting quiz...`);
            } else {
              updateAutoBtnUI();
            }
            await refreshDownloadedModelsList();
            return pipe;
          } catch (err) {
            lastError = err;
            await deleteCachedModel(entry.repoId);

            if (
              candidateRepoId !== MID_TIER_MODEL_ID &&
              (isOOMError(err) || isMissingModelFileError(err))
            ) {
              forceSamplingOnRetry = true;
              setAutoBtnText(
                `${entry.label} memory/file issue — stepping down to Qwen3-1.7B...`,
              );
              await new Promise((r) => setTimeout(r, 600));
              continue;
            }

            if (
              candidateRepoId === MID_TIER_MODEL_ID &&
              profile.device === "webgpu"
            ) {
              activeModelProfile.device = "wasm";
              const pipe = await buildTextPipelineWithDtypeFallback(
                tf,
                entry.repoId,
                entry.label,
                "wasm",
                false,
              );
              activeDownloadState = null;
              setAutoBtnDownloadProgress(null);
              if (sessionStorage.getItem(AUTO_RUN_KEY)) {
                setAutoBtnText(`AI: ${entry.label} (WASM) ready...`);
              } else {
                updateAutoBtnUI();
              }
              await refreshDownloadedModelsList();
              return pipe;
            }

            throw err;
          }
        }

        throw lastError || new Error("Unable to initialize text model.");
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
          const candidateDtypes = await resolveAvailableDtypesForRepo(
            repoId,
            profile.hasShaderF16,
          );
          let lastErr = null;

          for (const dtype of candidateDtypes) {
            const onProgress = createDownloadTracker(repoId, label);
            activeModelProfile.activeLabel = label;
            setAutoBtnDownloadProgress(
              0,
              `Loading ${label} (${profile.device})...`,
            );
            renderProgressionWidget();

            try {
              const processor = await tf.AutoProcessor.from_pretrained(repoId, {
                progress_callback: onProgress,
              });
              const model = await ModelClass.from_pretrained(repoId, {
                device: profile.device,
                dtype,
                session_options: getLowMemorySessionOptions(),
                progress_callback: onProgress,
              });
              return { processor, model, RawImage: tf.RawImage };
            } catch (err) {
              lastErr = err;
              if (isMissingModelFileError(err)) continue;
              throw err;
            }
          }

          throw lastErr || new Error(`Failed to load vision model ${label}`);
        };

        let bundle;
        try {
          bundle = await loadTargetVision(
            profile.visionModel,
            profile.visionLabel,
          );
        } catch (primaryErr) {
          await deleteCachedModel(profile.visionModel);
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
        setAutoBtnDownloadProgress(null);
        if (sessionStorage.getItem(AUTO_RUN_KEY)) {
          setAutoBtnText(`AI: ${profile.visionLabel} ready...`);
        } else {
          updateAutoBtnUI();
        }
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

  // #region Stateful Quiz Memory, Certainty-Guided Iterative Solver & Batch AI Solver
  function getQuizMemory(quizId) {
    try {
      const all = JSON.parse(sessionStorage.getItem(QUIZ_MEMORY_KEY) || "{}");
      return all[String(quizId)] || null;
    } catch (_) {
      return null;
    }
  }

  function saveQuizMemory(quizId, memObj) {
    try {
      const all = JSON.parse(sessionStorage.getItem(QUIZ_MEMORY_KEY) || "{}");
      all[String(quizId)] = memObj;
      sessionStorage.setItem(QUIZ_MEMORY_KEY, JSON.stringify(all));
    } catch (_) {}
  }

  function clearQuizProgressState(quizId) {
    try {
      const esc = JSON.parse(
        sessionStorage.getItem(QUIZ_ESCALATION_KEY) || "{}",
      );
      delete esc[String(quizId)];
      sessionStorage.setItem(QUIZ_ESCALATION_KEY, JSON.stringify(esc));

      const mem = JSON.parse(sessionStorage.getItem(QUIZ_MEMORY_KEY) || "{}");
      delete mem[String(quizId)];
      sessionStorage.setItem(QUIZ_MEMORY_KEY, JSON.stringify(mem));
    } catch (_) {}
    if (eedUI.panel) renderProgressionWidget();
  }

  function getChoiceKey(choice, fallbackIdx = 0) {
    if (!choice) return `idx:${fallbackIdx}`;
    const txt = normStr(choice.text);
    if (txt) return `txt:${txt}`;
    if (Array.isArray(choice.images) && choice.images.length > 0) {
      return `img:${choice.images.join(",")}`;
    }
    return `idx:${fallbackIdx}`;
  }

  function resolveChoiceIndexByKey(choices, choiceKey, fallbackIdx = 0) {
    if (!Array.isArray(choices) || choices.length === 0) return 0;
    if (choiceKey) {
      const found = choices.findIndex(
        (c, idx) => getChoiceKey(c, idx) === choiceKey,
      );
      if (found >= 0) return found;
    }
    return eedClamp(Number(fallbackIdx) || 0, 0, choices.length - 1);
  }

  function getRemainingChoiceIndices(qItem, triedKeysSet) {
    const remaining = [];
    for (let idx = 0; idx < qItem.choices.length; idx++) {
      const cKey = getChoiceKey(qItem.choices[idx], idx);
      if (!triedKeysSet || !triedKeysSet.has(cKey)) {
        remaining.push(idx);
      }
    }
    return remaining;
  }

  function pickAllowedFallbackIndex(totalChoices, excludedSet) {
    for (let i = 0; i < totalChoices; i++) {
      if (!excludedSet || !excludedSet.has(i)) return i;
    }
    return 0;
  }

  function shuffleArrayInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function pickNextLowCertaintyTarget(questions, memory, baseCerts) {
    const eligible = [];
    for (const qItem of questions) {
      if (memory.lockedBySig?.[qItem.sig] || memory.skippedBySig?.[qItem.sig]) {
        continue;
      }
      const triedSet = new Set(
        Array.isArray(memory.triedKeysBySig?.[qItem.sig])
          ? memory.triedKeysBySig[qItem.sig]
          : [],
      );
      const remaining = getRemainingChoiceIndices(qItem, triedSet);
      if (remaining.length === 0) {
        memory.lockedBySig[qItem.sig] = true;
        memory.skippedBySig[qItem.sig] = true;
        continue;
      }
      eligible.push({
        qItem,
        cert: Number(baseCerts[qItem.sig] ?? DEFAULT_VISION_CERTAINTY),
      });
    }

    if (eligible.length === 0) return null;

    eligible.sort((a, b) => a.cert - b.cert);
    const lowestCert = eligible[0].cert;
    const lowestTier = eligible.filter((e) => e.cert === lowestCert);
    shuffleArrayInPlace(lowestTier);
    return lowestTier[0].qItem;
  }

  function parseSingleAIResponse(rawContent, totalChoices, excludedSet = null) {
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
        const rawVal = obj.choice ?? obj.ans ?? obj.pick;
        const rawCert = Number(
          obj.c ?? obj.certainty ?? obj.conf ?? DEFAULT_VISION_CERTAINTY,
        );
        const certainty = Number.isFinite(rawCert)
          ? eedClamp(Math.round(rawCert), 1, 10)
          : DEFAULT_VISION_CERTAINTY;
        if (rawVal !== undefined && rawVal !== null) {
          const num = Number(rawVal);
          if (Number.isInteger(num) && num >= 1 && num <= totalChoices) {
            const idx = num - 1;
            if (!excludedSet || !excludedSet.has(idx)) {
              return { type: "choice", index: idx, certainty };
            }
          }
        }
      } catch (_) {}
    }

    const numMatches = [...cleaned.matchAll(/\b(\d+)\b/g)];
    for (const m of numMatches) {
      const num = Number(m[1]);
      if (num >= 1 && num <= totalChoices) {
        const idx = num - 1;
        if (!excludedSet || !excludedSet.has(idx)) {
          return { type: "choice", index: idx, certainty: 3 };
        }
      }
    }

    return {
      type: "choice",
      index: pickAllowedFallbackIndex(totalChoices, excludedSet),
      certainty: 2,
    };
  }

  function parseBatchAIResponse(rawContent, batchItems) {
    const cleaned = String(rawContent)
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .replace(/```json|```/gi, "")
      .trim();

    const parsedAnswers = new Map();
    const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrayMatch) {
      try {
        const arr = JSON.parse(arrayMatch[0]);
        if (Array.isArray(arr)) {
          for (const entry of arr) {
            if (!entry || typeof entry !== "object") continue;
            const qNum = Number(entry.q ?? entry.question ?? entry.id);
            const ansNum = Number(
              entry.ans ?? entry.answer ?? entry.choice ?? entry.pick,
            );
            const rawCert = Number(
              entry.c ?? entry.certainty ?? entry.conf ?? entry.confidence ?? 5,
            );
            const certainty = Number.isFinite(rawCert)
              ? eedClamp(Math.round(rawCert), 1, 10)
              : 5;

            const item = batchItems.find((b) => b.qNumber === qNum);
            if (
              item &&
              Number.isInteger(ansNum) &&
              ansNum >= 1 &&
              ansNum <= item.choices.length
            ) {
              const realIdx = ansNum - 1;
              if (!item.excludedSet || !item.excludedSet.has(realIdx)) {
                parsedAnswers.set(item.qIndex, {
                  choiceIndex: realIdx,
                  certainty,
                });
              }
            }
          }
        }
      } catch (_) {}
    }

    if (parsedAnswers.size < batchItems.length) {
      for (const item of batchItems) {
        if (parsedAnswers.has(item.qIndex)) continue;
        const objRegex = new RegExp(
          `"q"\\s*:\\s*${item.qNumber}\\b[^{}]*?"(?:ans|pick|choice)"\\s*:\\s*(\\d+)`,
          "i",
        );
        const m = cleaned.match(objRegex);
        if (m) {
          const ansNum = Number(m[1]);
          if (
            Number.isInteger(ansNum) &&
            ansNum >= 1 &&
            ansNum <= item.choices.length
          ) {
            const realIdx = ansNum - 1;
            if (!item.excludedSet || !item.excludedSet.has(realIdx)) {
              const certMatch = cleaned.match(
                new RegExp(
                  `"q"\\s*:\\s*${item.qNumber}\\b[^{}]*?"(?:c|certainty|conf)"\\s*:\\s*(\\d+)`,
                  "i",
                ),
              );
              const parsedCert = certMatch
                ? eedClamp(Math.round(Number(certMatch[1])), 1, 10)
                : 4;
              parsedAnswers.set(item.qIndex, {
                choiceIndex: realIdx,
                certainty: parsedCert,
              });
            }
          }
        }
      }
    }

    return parsedAnswers;
  }

  async function solveSingleVisualQuestion(
    qItem,
    base64Images,
    excludedSet = null,
  ) {
    const { qNumber, questionText, choices } = qItem;
    const totalChoices = choices.length;
    const isRetry = Boolean(excludedSet && excludedSet.size > 0);

    const systemPrompt = [
      "You are a precise exam-solving assistant.",
      "Select the single best choice (1-based index) for the given visual question.",
      isRetry
        ? "NEVER pick any choice marked [ALREADY TRIED - DO NOT PICK]; choose strictly from the remaining untried options."
        : "",
      "Rate your certainty 1-10 in 'c' (1-3 = pure guess, 4-6 = unsure / 50-50, 7-8 = fairly confident, 9-10 = 100% certain).",
      `Respond ONLY with JSON: {"choice": <integer from 1 to ${totalChoices}>, "c": <integer 1-10>}.`,
      "Do not include explanations or markdown outside the JSON object.",
    ]
      .filter(Boolean)
      .join(" ");

    const choicesBlock = choices
      .map((c, idx) => {
        const isExcluded = Boolean(excludedSet && excludedSet.has(idx));
        return `${idx + 1}. ${c.text || "(Image choice)"}${c.images.length > 0 ? ` [${c.images.length} image(s)]` : ""}${isExcluded ? " [ALREADY TRIED - DO NOT PICK]" : ""}`;
      })
      .join("\n");

    const promptText = `Question ${qNumber}:\n${questionText || "(See attached image)"}\n\nChoices:\n${choicesBlock}`;

    try {
      const { processor, model, RawImage } = await getVisionBundle();
      activeModelProfile.activeLabel = activeModelProfile.visionLabel;
      renderProgressionWidget();
      setAutoBtnText(
        `AI Q${qNumber}: Visual scan (${activeModelProfile.visionLabel})...`,
      );
      await new Promise((r) => setTimeout(r, 15));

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
        max_new_tokens: 128,
        do_sample: isRetry,
        temperature: isRetry ? 0.3 : 0.1,
      });

      const promptLen = inputs.input_ids.dims.at(-1);
      const trimmedIds = outputs.slice(null, [promptLen, null]);
      const rawReply = processor.batch_decode(trimmedIds, {
        skip_special_tokens: true,
      })[0];

      activeModelProfile.activeLabel = activeModelProfile.textLabel;
      renderProgressionWidget();

      const parsed = parseSingleAIResponse(rawReply, totalChoices, excludedSet);
      const chosenIdx =
        parsed.type === "choice"
          ? parsed.index
          : pickAllowedFallbackIndex(totalChoices, excludedSet);
      return {
        index: chosenIdx,
        certainty: DEFAULT_VISION_CERTAINTY,
      };
    } catch (_) {
      return null;
    }
  }

  async function askInBrowserAIBatch(
    batchItems,
    batchLabelText,
    isEliminationRetry,
    taskToken = activeTaskToken,
  ) {
    const generator = await getTextGenerator();
    activeModelProfile.activeLabel = activeModelProfile.textLabel;
    renderProgressionWidget();

    const systemPrompt = [
      "/no_think",
      "You are an accurate exam-solving assistant.",
      "Solve each multiple-choice question using the EXACT original choice numbers (1, 2, 3, ...).",
      isEliminationRetry
        ? "This is a targeted retry for a low-certainty question. NEVER pick any choice marked [ALREADY TRIED - DO NOT PICK]; choose strictly from the remaining untried options."
        : "",
      "For each question, write a short 1-sentence reason in 'why', pick the 1-based original choice integer in 'ans', and rate certainty 1-10 in 'c' using strict calibration: 1-3 = pure guess, 4-6 = unsure / 50-50, 7-8 = fairly confident, 9-10 = 100% certain.",
      'Respond ONLY with a JSON array: [{"q": 1, "why": "short reason", "ans": 3, "c": 7}].',
      "Include every question number. No markdown or extra text.",
    ]
      .filter(Boolean)
      .join(" ");

    const formattedQuestions = batchItems
      .map((item) => {
        const choicesBlock = item.choices
          .map((c, idx) => {
            const isExcluded = Boolean(
              item.excludedSet && item.excludedSet.has(idx),
            );
            return `  ${idx + 1}. ${c.text || "(Choice)"}${isExcluded ? " [ALREADY TRIED - DO NOT PICK]" : ""}`;
          })
          .join("\n");

        const combinedMathText = `${item.questionText}\n${item.ocrText || ""}\n${choicesBlock}`;
        const mathHints = extractInlineMathHints(combinedMathText);

        let block = `Question ${item.qNumber}: ${item.questionText || "(See OCR text)"}`;
        if (item.ocrText) {
          block += `\n  [Image OCR]: ${item.ocrText}`;
        }
        if (mathHints.length > 0) {
          block += `\n  [Exact math.js]: ${mathHints.join("; ")}`;
        }
        if (
          isEliminationRetry &&
          item.priorTriedTexts &&
          item.priorTriedTexts.length > 0
        ) {
          block += `\n  [Low Certainty (${item.priorCertainty}/10) - Already Tried]: ${item.priorTriedTexts.join(" | ")} -> Pick a DIFFERENT untried option.`;
        }
        block += `\nChoices (Original Order):\n${choicesBlock}`;
        return block;
      })
      .join("\n\n---\n\n");

    setAutoBtnText(
      `AI ${batchLabelText}: Preparing inference (${activeModelProfile.textLabel})...`,
    );
    await new Promise((r) => setTimeout(r, 20));

    let generatedTokens = 0;
    const maxBatchTokens = Math.min(512, Math.max(200, batchItems.length * 90));

    const output = await generator(
      [
        { role: "system", content: systemPrompt },
        { role: "user", content: formattedQuestions },
      ],
      {
        max_new_tokens: maxBatchTokens,
        do_sample: isEliminationRetry || forceSamplingOnRetry,
        temperature: forceSamplingOnRetry ? 0.35 : 0.2,
        top_p: 0.85,
        repetition_penalty: 1.08,
        callback_function: () => {
          generatedTokens++;
          if (generatedTokens === 1 || generatedTokens % 6 === 0) {
            setAutoBtnText(
              `AI ${batchLabelText}: Generating (${generatedTokens}/${maxBatchTokens} tok)...`,
            );
          }
        },
      },
    );

    const generated = output?.[0]?.generated_text;
    const rawReply = Array.isArray(generated)
      ? generated[generated.length - 1]?.content || ""
      : String(generated || "");

    const resolvedMap = parseBatchAIResponse(rawReply, batchItems);

    const missingItems = batchItems.filter(
      (item) => !resolvedMap.has(item.qIndex),
    );
    for (const item of missingItems) {
      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        break;
      }
      setAutoBtnText(`AI Q${item.qNumber}: Single-question recovery...`);
      await new Promise((r) => setTimeout(r, 15));

      const singleChoices = item.choices
        .map((c, idx) => {
          const isEx = item.excludedSet && item.excludedSet.has(idx);
          return `${idx + 1}. ${c.text || "(Choice)"}${isEx ? " [ALREADY TRIED - DO NOT PICK]" : ""}`;
        })
        .join("\n");

      const singleOut = await generator(
        [
          {
            role: "system",
            content:
              '/no_think Pick the single best untried 1-based choice integer and rate certainty 1-10 (1-3 = pure guess, 4-6 = unsure, 7-8 = likely, 9-10 = 100% certain). Respond ONLY with JSON: {"why": "short reason", "choice": 2, "c": 5}',
          },
          {
            role: "user",
            content: `Question: ${item.questionText}\n${item.ocrText ? `OCR: ${item.ocrText}\n` : ""}Choices:\n${singleChoices}`,
          },
        ],
        {
          max_new_tokens: 140,
          do_sample: isEliminationRetry || forceSamplingOnRetry,
          temperature: 0.25,
          top_p: 0.85,
          repetition_penalty: 1.08,
        },
      );

      const sGen = singleOut?.[0]?.generated_text;
      const sReply = Array.isArray(sGen)
        ? sGen[sGen.length - 1]?.content || ""
        : String(sGen || "");
      const parsedSingle = parseSingleAIResponse(
        sReply,
        item.choices.length,
        item.excludedSet,
      );
      resolvedMap.set(item.qIndex, {
        choiceIndex:
          parsedSingle.type === "choice"
            ? parsedSingle.index
            : pickAllowedFallbackIndex(item.choices.length, item.excludedSet),
        certainty: parsedSingle.certainty ?? 3,
      });
    }

    return resolvedMap;
  }

  async function collectAllQuizQuestionsFromDOM(taskToken = activeTaskToken) {
    const collected = [];
    const seenSignatures = new Set();
    const maxQuestions = 150;

    if (clickQuestionNavPill(1)) {
      await new Promise((r) => setTimeout(r, 90));
    }

    while (collected.length < maxQuestions) {
      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return [];
      }

      let qPayload = null;
      let sig = "";
      for (let attempt = 0; attempt < 20; attempt++) {
        qPayload = extractCurrentQuestionFromDOM();
        if (qPayload && qPayload.choices.length > 0) {
          sig = buildQuestionSignature(qPayload);
          if (sig && !seenSignatures.has(sig)) break;
        }
        await new Promise((r) => setTimeout(r, 30));
      }

      if (!qPayload || qPayload.choices.length === 0 || !sig) {
        break;
      }

      if (seenSignatures.has(sig)) {
        break;
      }

      seenSignatures.add(sig);
      const qIndex = collected.length;
      collected.push({
        qIndex,
        qNumber: qIndex + 1,
        sig,
        questionText: qPayload.questionText,
        questionImgUrls: qPayload.questionImgUrls,
        choices: qPayload.choices,
        ocrText: "",
        isVisual: false,
      });

      setAutoBtnText(`AI Scout: Collected Q${collected.length}...`);

      let movedNext = await smartClickNext(150);
      if (!movedNext) {
        const disabledNext = [
          ...document.querySelectorAll("button[disabled]"),
        ].find(
          (b) =>
            b.offsetParent !== null &&
            /next|ถัดไป|ต่อไป/i.test(b.innerText || b.textContent || ""),
        );
        if (disabledNext) {
          selectChoiceInLiveDOM(0);
          await new Promise((r) => setTimeout(r, 45));
          movedNext = await smartClickNext(200);
        }
      }

      if (!movedNext) {
        break;
      }

      await new Promise((r) => setTimeout(r, 40));
    }

    return collected;
  }

  async function returnToFirstQuizQuestion(totalQuestions) {
    if (totalQuestions <= 1) return true;

    if (clickQuestionNavPill(1)) {
      await new Promise((r) => setTimeout(r, 100));
      return true;
    }

    let prevSteps = 0;
    let lastSig = buildQuestionSignature(extractCurrentQuestionFromDOM());
    while (prevSteps < totalQuestions + 3) {
      const clickedPrev = await smartClickPrev(150);
      if (!clickedPrev) break;
      await new Promise((r) => setTimeout(r, 40));
      const newSig = buildQuestionSignature(extractCurrentQuestionFromDOM());
      if (newSig && newSig === lastSig) break;
      lastSig = newSig;
      prevSteps++;
    }

    return prevSteps > 0;
  }

  async function applyAnswersInSingleSweep(
    questions,
    answerBySigMap,
    answerByIdxMap,
    alreadyAtStart = false,
    taskToken = activeTaskToken,
  ) {
    const total = questions.length;
    if (total === 0) return;

    setAutoBtnText(`AI: Applying ${total} answers in one sweep...`);

    let needNavToStart = !alreadyAtStart;
    if (alreadyAtStart && total > 1) {
      const curFirst = extractCurrentQuestionFromDOM();
      const curFirstSig = buildQuestionSignature(curFirst);
      if (
        curFirstSig &&
        questions[0]?.sig &&
        curFirstSig !== questions[0].sig
      ) {
        needNavToStart = true;
      }
    }

    if (needNavToStart) {
      await returnToFirstQuizQuestion(total);
    }

    const questionBySig = new Map(questions.map((q) => [q.sig, q]));
    const questionByText = new Map(
      questions.map((q) => [normStr(q.questionText), q]),
    );
    const visitedSigs = new Set();

    for (let step = 0; step < total; step++) {
      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return;
      }

      let curPayload = null;
      let curSig = "";
      for (let w = 0; w < 18; w++) {
        curPayload = extractCurrentQuestionFromDOM();
        if (curPayload && curPayload.choices.length > 0) {
          curSig = buildQuestionSignature(curPayload);
          if (curSig && !visitedSigs.has(curSig)) break;
        }
        await new Promise((r) => setTimeout(r, 30));
      }

      if (curSig) visitedSigs.add(curSig);

      const matchedQ =
        (curSig && questionBySig.get(curSig)) ||
        (curPayload?.questionText &&
          questionByText.get(normStr(curPayload.questionText))) ||
        questions[step];

      let chosenIndex = 0;
      if (matchedQ && answerBySigMap.has(matchedQ.sig)) {
        chosenIndex = answerBySigMap.get(matchedQ.sig);
      } else if (curSig && answerBySigMap.has(curSig)) {
        chosenIndex = answerBySigMap.get(curSig);
      } else if (answerByIdxMap.has(step)) {
        chosenIndex = answerByIdxMap.get(step);
      }

      const preferredChoiceText = matchedQ?.choices?.[chosenIndex]?.text || "";
      selectChoiceInLiveDOM(chosenIndex, preferredChoiceText);

      if (step % 5 === 0 || step === total - 1) {
        setAutoBtnText(
          `AI: Applying answers (${step + 1}/${total}) -> #${chosenIndex + 1}`,
        );
      }

      if (step < total - 1) {
        await new Promise((r) => setTimeout(r, AI_CONFIG.stepDelayMs));
        const nextOk = await smartClickNext(300);
        if (!nextOk) {
          clickQuestionNavPill(step + 2);
        }
        await new Promise((r) => setTimeout(r, 35));
      }
    }
  }

  async function waitForRealisticQuizPacing(
    quizStartTime,
    totalQuestions,
    attemptIndex = 0,
    taskToken = activeTaskToken,
  ) {
    if (totalQuestions <= 0) return;

    const isRetake = attemptIndex >= 1;
    const minSec = isRetake ? QUIZ_RETAKE_MIN_SEC_PER_Q : QUIZ_MIN_SEC_PER_Q;
    const maxSec = isRetake ? QUIZ_RETAKE_MAX_SEC_PER_Q : QUIZ_MAX_SEC_PER_Q;

    const secPerQuestion = minSec + Math.random() * (maxSec - minSec);
    const targetTotalMs = Math.round(totalQuestions * secPerQuestion * 1000);

    const minReviewBufferMs = isRetake
      ? eedClamp(Math.round(totalQuestions * 250), 1500, 4000)
      : eedClamp(Math.round(totalQuestions * 1200), 5000, 18000);

    const effectiveEndTime = Math.max(
      quizStartTime + targetTotalMs,
      Date.now() + minReviewBufferMs,
    );

    while (
      sessionStorage.getItem(AUTO_RUN_KEY) &&
      taskToken === activeTaskToken
    ) {
      const remainingMs = effectiveEndTime - Date.now();
      if (remainingMs <= 0) break;

      const remainingSec = Math.ceil(remainingMs / 1000);
      setAutoBtnText(
        `Auto: Attempt #${attemptIndex + 1} pacing (${eedFmtTime(remainingSec)} before submit)...`,
      );
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  function parseScoreFromTextBlock(rawText, passThreshold) {
    if (!rawText) return null;

    const pctMatch = rawText.match(/(\d+(?:\.\d+)?)\s*%/);
    if (pctMatch) {
      const pct = Math.round(Number(pctMatch[1]));
      return {
        percent: pct,
        passed: pct >= passThreshold,
      };
    }

    const fracMatch = rawText.match(
      /(?:score|คะแนน|ได้|ผลคะแนน)?\s*(\d+(?:\.\d+)?)\s*(?:\/|เต็ม|จาก|from|of)\s*(\d+(?:\.\d+)?)/i,
    );
    if (fracMatch && Number(fracMatch[2]) > 0) {
      const s = Number(fracMatch[1]);
      const t = Number(fracMatch[2]);
      const pct = Math.round((s / t) * 100);
      return {
        percent: pct,
        score: s,
        total: t,
        passed: pct >= passThreshold,
      };
    }

    return null;
  }

  async function detectQuizResultAfterSubmit(submitTimestamp) {
    const passThreshold = MIN_PASS_SCORE_PERCENT;
    const pollEnd = Date.now() + 3500;

    while (Date.now() < pollEnd) {
      if (
        lastSniffedQuizResult &&
        lastSniffedQuizResult.timestamp >= submitTimestamp - 2000 &&
        Number.isFinite(lastSniffedQuizResult.percent)
      ) {
        return {
          ...lastSniffedQuizResult,
          passed:
            typeof lastSniffedQuizResult.passed === "boolean"
              ? lastSniffedQuizResult.passed
              : lastSniffedQuizResult.percent >= passThreshold,
        };
      }

      const modalText = [lastModalScoreSnapshot, getVisibleModalText()]
        .filter(Boolean)
        .join(" | ");
      const parsedFromModal = parseScoreFromTextBlock(modalText, passThreshold);
      if (parsedFromModal) {
        return parsedFromModal;
      }

      const pageText = scrapeVisibleResultText();
      const parsedFromPage = parseScoreFromTextBlock(pageText, passThreshold);
      if (parsedFromPage) {
        return parsedFromPage;
      }

      const combinedText = `${modalText} | ${pageText}`;
      if (/ไม่ผ่าน|not pass|failed|try again/i.test(combinedText)) {
        return { percent: 0, passed: false };
      }

      await new Promise((r) => setTimeout(r, 250));
    }

    return null;
  }

  function getQuizEscalationAttempts(quizId) {
    try {
      const map = JSON.parse(
        sessionStorage.getItem(QUIZ_ESCALATION_KEY) || "{}",
      );
      return Number(map[String(quizId)] || 0);
    } catch (_) {
      return 0;
    }
  }

  function incrementQuizEscalationAttempts(quizId) {
    try {
      const map = JSON.parse(
        sessionStorage.getItem(QUIZ_ESCALATION_KEY) || "{}",
      );
      map[String(quizId)] = Number(map[String(quizId)] || 0) + 1;
      sessionStorage.setItem(QUIZ_ESCALATION_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  async function resetQuizViewInPlaceWithoutReload(
    totalQuestions,
    taskToken = activeTaskToken,
  ) {
    lastSniffedQuizResult = null;
    lastModalScoreSnapshot = "";

    await new Promise((r) => setTimeout(r, 350));

    const modalOkBtns = [
      ...document.querySelectorAll(
        ".swal-modal button, .swal2-popup button, .modal.show button, .modal-content button, [role='dialog'] button",
      ),
    ].filter((b) => {
      if (b.closest("#eedRoot") || b.offsetParent === null || b.disabled) {
        return false;
      }
      const txt = (b.innerText || b.textContent || "").trim();
      return /^(okay|ok|ตกลง|retry|retake|try again|ทำแบบทดสอบอีกครั้ง|ทำอีกครั้ง|ทดสอบใหม่|เริ่มทำแบบทดสอบ|เริ่มทำ)$/i.test(
        txt,
      );
    });

    if (modalOkBtns.length > 0) {
      modalOkBtns[0].click();
      modalOkBtns[0].dispatchEvent(new Event("click", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 450));
    } else {
      const clickedRetry = await clickMatchingButton(
        /^(okay|retry|retake|try again|ทำแบบทดสอบอีกครั้ง|ทำอีกครั้ง|ทดสอบใหม่|เริ่มทำแบบทดสอบ|เริ่มทำ)$/i,
        700,
      );
      if (clickedRetry) {
        await new Promise((r) => setTimeout(r, 450));
      }
    }

    if (document.querySelector("main .question-text, .question-text")) {
      await returnToFirstQuizQuestion(totalQuestions);
      await new Promise((r) => setTimeout(r, 150));
      return true;
    }

    const ready = await waitForContentReady(taskToken);
    if (!ready) {
      navigateToPathSPA(location.pathname);
      await waitForContentReady(taskToken);
    }
    return true;
  }

  async function performQuizAnswer(taskToken = activeTaskToken) {
    try {
      await detectDevicePerformance();
      if (taskToken !== activeTaskToken) return;

      const quizId = getCurrentLessonIdFromUrl() || location.pathname;
      const subjectIdForQuiz = getSubjectId();
      let isCurrentPreTest = false;
      let passThreshold = MIN_PASS_SCORE_PERCENT;

      if (subjectIdForQuiz && getCurrentLessonIdFromUrl()) {
        const latestLessons = await fetchCourseLessons(subjectIdForQuiz, true);
        const currentQuiz = latestLessons.find(
          (l) => l.id === String(getCurrentLessonIdFromUrl()),
        );
        if (currentQuiz) {
          isCurrentPreTest = Boolean(currentQuiz.isPreTest);
          if (Number(currentQuiz.passThreshold) > 0) {
            passThreshold = Number(currentQuiz.passThreshold);
          }
          if (isLessonAlreadyDoneOrQueued(currentQuiz)) {
            setAutoBtnText("Auto: Quiz already finished! Skipping...");
            await new Promise((r) => setTimeout(r, 250));
            isTaskRunning = false;
            await goToNextLesson(getCurrentLessonIdFromUrl());
            return;
          }
        }
      } else {
        isCurrentPreTest = /ก่อนเรียน|pre[\s\-_]?test/i.test(
          resolveQuizLessonTitle(quizId),
        );
      }

      const quizStartTime = Date.now();
      const attemptIndex = getQuizEscalationAttempts(quizId);
      let memory = getQuizMemory(quizId);

      let questions = [];
      let usedCachedBank = false;

      if (
        attemptIndex >= 1 &&
        memory &&
        Array.isArray(memory.questions) &&
        memory.questions.length > 0
      ) {
        const firstDomQ = extractCurrentQuestionFromDOM();
        const firstDomSig = buildQuestionSignature(firstDomQ);
        const matchesKnownBank =
          !firstDomSig || memory.questions.some((q) => q.sig === firstDomSig);

        if (matchesKnownBank) {
          questions = memory.questions.map((q, idx) => ({
            ...q,
            qIndex: idx,
            qNumber: idx + 1,
          }));
          usedCachedBank = true;
          setAutoBtnText(
            `AI Attempt #${attemptIndex + 1}: Reusing cached ${questions.length} Qs...`,
          );
        }
      }

      if (!usedCachedBank) {
        setAutoBtnText("AI Scout: Scanning all quiz questions...");
        questions = await collectAllQuizQuestionsFromDOM(taskToken);
        if (
          !sessionStorage.getItem(AUTO_RUN_KEY) ||
          taskToken !== activeTaskToken
        ) {
          return;
        }

        if (questions.length === 0) {
          isTaskRunning = false;
          await goToNextLesson(getCurrentLessonIdFromUrl());
          return;
        }
      }

      const maxSafetyAttempts = Math.max(
        12,
        questions.length * QUIZ_SAFETY_ATTEMPTS_PER_Q,
      );

      if (!memory) {
        memory = {
          bestScore: -1,
          bestAnswersBySig: {},
          bestCertaintyBySig: {},
          latestAnswersBySig: {},
          latestCertaintyBySig: {},
          triedKeysBySig: {},
          lockedBySig: {},
          skippedBySig: {},
          stickyTargetSig: null,
          lastMutatedSig: null,
          lastWasFinalOption: false,
          attemptHistory: [],
          questions: [],
        };
      }
      if (!memory.bestAnswersBySig) memory.bestAnswersBySig = {};
      if (!memory.bestCertaintyBySig) memory.bestCertaintyBySig = {};
      if (!memory.latestAnswersBySig) memory.latestAnswersBySig = {};
      if (!memory.latestCertaintyBySig) memory.latestCertaintyBySig = {};
      if (!memory.triedKeysBySig) memory.triedKeysBySig = {};
      if (!memory.lockedBySig) memory.lockedBySig = {};
      if (!memory.skippedBySig) memory.skippedBySig = {};
      if (!Array.isArray(memory.attemptHistory)) memory.attemptHistory = [];

      const answerByIdxMap = new Map();
      const answerBySigMap = new Map();
      const newlySolvedCertBySig = {};
      const isEliminationMode = attemptIndex >= 1;

      if (!isEliminationMode) {
        const textBatchPool = [];

        for (const qItem of questions) {
          if (
            !sessionStorage.getItem(AUTO_RUN_KEY) ||
            taskToken !== activeTaskToken
          ) {
            return;
          }

          const allImgUrls = [
            ...qItem.questionImgUrls,
            ...qItem.choices.flatMap((c) => c.images),
          ];

          if (allImgUrls.length === 0) {
            textBatchPool.push(qItem);
            continue;
          }

          setAutoBtnText(
            `AI Q${qItem.qNumber}: Loading ${allImgUrls.length} image(s)...`,
          );
          const base64Images = [];
          for (const url of allImgUrls) {
            const b64 = await gmFetchImageAsBase64(url);
            if (b64) base64Images.push(b64);
          }

          if (base64Images.length === 0) {
            textBatchPool.push(qItem);
            continue;
          }

          if (isDiagramOrVisualQuestion(qItem.questionText, qItem.choices)) {
            qItem.isVisual = true;
            const visRes = await solveSingleVisualQuestion(qItem, base64Images);
            if (visRes !== null) {
              answerByIdxMap.set(qItem.qIndex, visRes.index);
              answerBySigMap.set(qItem.sig, visRes.index);
              newlySolvedCertBySig[qItem.sig] = visRes.certainty;
            } else {
              textBatchPool.push(qItem);
            }
          } else {
            setAutoBtnText(`AI Q${qItem.qNumber}: Extracting OCR text...`);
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
              qItem.isVisual = true;
              const visRes = await solveSingleVisualQuestion(
                qItem,
                base64Images,
              );
              if (visRes !== null) {
                answerByIdxMap.set(qItem.qIndex, visRes.index);
                answerBySigMap.set(qItem.sig, visRes.index);
                newlySolvedCertBySig[qItem.sig] = visRes.certainty;
              } else {
                textBatchPool.push(qItem);
              }
            } else {
              qItem.ocrText = ocrTexts.join(" | ");
              textBatchPool.push(qItem);
            }
          }
        }

        const itemsToQuery = textBatchPool.map((qItem) => ({
          ...qItem,
          excludedSet: null,
          priorTriedTexts: [],
          priorCertainty: null,
        }));

        for (let i = 0; i < itemsToQuery.length; i += AI_BATCH_SIZE) {
          if (
            !sessionStorage.getItem(AUTO_RUN_KEY) ||
            taskToken !== activeTaskToken
          ) {
            return;
          }
          const batch = itemsToQuery.slice(i, i + AI_BATCH_SIZE);
          const startQ = batch[0].qNumber;
          const endQ = batch[batch.length - 1].qNumber;
          const label =
            startQ === endQ ? `Q${startQ}` : `Batch Q${startQ}-Q${endQ}`;

          const batchMap = await askInBrowserAIBatch(
            batch,
            label,
            false,
            taskToken,
          );
          for (const [qIdx, resObj] of batchMap.entries()) {
            const choiceIdx =
              typeof resObj === "object" ? resObj.choiceIndex : Number(resObj);
            const certVal =
              typeof resObj === "object" && resObj.certainty !== undefined
                ? resObj.certainty
                : 5;
            const qObj = questions[qIdx];
            answerByIdxMap.set(qIdx, choiceIdx);
            if (qObj) {
              answerBySigMap.set(qObj.sig, choiceIdx);
              newlySolvedCertBySig[qObj.sig] = certVal;
            }
          }
          await new Promise((r) => setTimeout(r, 15));
        }

        memory.lastMutatedSig = null;
        memory.stickyTargetSig = null;
        memory.lastWasFinalOption = false;
      } else {
        const baseAnswers =
          Object.keys(memory.bestAnswersBySig).length > 0
            ? memory.bestAnswersBySig
            : memory.latestAnswersBySig;
        const baseCerts =
          Object.keys(memory.bestCertaintyBySig).length > 0
            ? memory.bestCertaintyBySig
            : memory.latestCertaintyBySig;

        const baselineBest = Math.max(0, Number(memory.bestScore ?? 0));

        let targetQ = null;
        if (memory.stickyTargetSig) {
          const candidate = questions.find(
            (q) => q.sig === memory.stickyTargetSig,
          );
          if (
            candidate &&
            !memory.lockedBySig[candidate.sig] &&
            !memory.skippedBySig[candidate.sig]
          ) {
            const triedSet = new Set(
              Array.isArray(memory.triedKeysBySig[candidate.sig])
                ? memory.triedKeysBySig[candidate.sig]
                : [],
            );
            const remaining = getRemainingChoiceIndices(candidate, triedSet);
            if (remaining.length > 0) {
              targetQ = candidate;
            } else {
              memory.lockedBySig[candidate.sig] = true;
              memory.skippedBySig[candidate.sig] = true;
            }
          }
          if (!targetQ) {
            memory.stickyTargetSig = null;
          }
        }

        if (!targetQ) {
          targetQ = pickNextLowCertaintyTarget(questions, memory, baseCerts);
        }

        if (!targetQ) {
          saveQuizMemory(quizId, memory);
          sessionStorage.removeItem(AUTO_RUN_KEY);
          updateAutoBtnUI();
          showQuizSafetyStopPopup(baselineBest, passThreshold, attemptIndex);
          return;
        }

        memory.stickyTargetSig = targetQ.sig;
        memory.lastMutatedSig = targetQ.sig;
        memory.lastWasFinalOption = false;

        for (const qItem of questions) {
          const baseKey = baseAnswers[qItem.sig];
          const baseAnsIdx = resolveChoiceIndexByKey(qItem.choices, baseKey, 0);

          if (qItem.sig !== targetQ.sig) {
            answerByIdxMap.set(qItem.qIndex, baseAnsIdx);
            answerBySigMap.set(qItem.sig, baseAnsIdx);
            continue;
          }

          const triedKeySet = new Set(
            Array.isArray(memory.triedKeysBySig[qItem.sig])
              ? memory.triedKeysBySig[qItem.sig]
              : [],
          );
          const remainingIndices = getRemainingChoiceIndices(
            qItem,
            triedKeySet,
          );

          if (remainingIndices.length === 0) {
            memory.lockedBySig[qItem.sig] = true;
            memory.skippedBySig[qItem.sig] = true;
            answerByIdxMap.set(qItem.qIndex, baseAnsIdx);
            answerBySigMap.set(qItem.sig, baseAnsIdx);
          } else if (remainingIndices.length === 1) {
            const finalIdx = remainingIndices[0];
            memory.lastWasFinalOption = true;
            answerByIdxMap.set(qItem.qIndex, finalIdx);
            answerBySigMap.set(qItem.sig, finalIdx);
            newlySolvedCertBySig[qItem.sig] = Number(baseCerts[qItem.sig] ?? 3);
            setAutoBtnText(
              `AI Attempt #${attemptIndex + 1}: Final remaining option on Q${qItem.qNumber} (best ${baselineBest}%/${passThreshold}%)...`,
            );
          } else if (remainingIndices.length === 2) {
            const randomPickIdx =
              remainingIndices[
                Math.floor(Math.random() * remainingIndices.length)
              ];
            answerByIdxMap.set(qItem.qIndex, randomPickIdx);
            answerBySigMap.set(qItem.sig, randomPickIdx);
            newlySolvedCertBySig[qItem.sig] = Number(baseCerts[qItem.sig] ?? 4);
            setAutoBtnText(
              `AI Attempt #${attemptIndex + 1}: 2 options left on Q${qItem.qNumber} — picking randomly (best ${baselineBest}%/${passThreshold}%)...`,
            );
          } else {
            const excludedIdxSet = new Set();
            for (let idx = 0; idx < qItem.choices.length; idx++) {
              if (!remainingIndices.includes(idx)) excludedIdxSet.add(idx);
            }

            const priorCert = Number(
              baseCerts[qItem.sig] ?? DEFAULT_VISION_CERTAINTY,
            );
            const priorTriedTexts = [...excludedIdxSet]
              .map((idx) => qItem.choices[idx]?.text)
              .filter(Boolean);

            setAutoBtnText(
              `AI Attempt #${attemptIndex + 1} (${activeModelProfile.textLabel}): Retrying Q${qItem.qNumber} (cert ${priorCert}/10, ${remainingIndices.length} options left | best ${baselineBest}%/${passThreshold}%)...`,
            );

            let pickedIdx = remainingIndices[0];
            let pickedCert = priorCert;

            if (qItem.isVisual) {
              const allImgUrls = [
                ...qItem.questionImgUrls,
                ...qItem.choices.flatMap((c) => c.images),
              ];
              const base64Images = [];
              for (const url of allImgUrls) {
                const b64 = await gmFetchImageAsBase64(url);
                if (b64) base64Images.push(b64);
              }

              if (base64Images.length > 0) {
                const visRes = await solveSingleVisualQuestion(
                  qItem,
                  base64Images,
                  excludedIdxSet,
                );
                if (
                  visRes !== null &&
                  remainingIndices.includes(visRes.index)
                ) {
                  pickedIdx = visRes.index;
                  pickedCert = visRes.certainty;
                }
              }
            } else {
              const batchMap = await askInBrowserAIBatch(
                [
                  {
                    ...qItem,
                    excludedSet: excludedIdxSet,
                    priorTriedTexts,
                    priorCertainty: priorCert,
                  },
                ],
                `Q${qItem.qNumber}`,
                true,
                taskToken,
              );
              const resObj = batchMap.get(qItem.qIndex);
              if (resObj && remainingIndices.includes(resObj.choiceIndex)) {
                pickedIdx = resObj.choiceIndex;
                pickedCert = resObj.certainty ?? priorCert;
              }
            }

            answerByIdxMap.set(qItem.qIndex, pickedIdx);
            answerBySigMap.set(qItem.sig, pickedIdx);
            newlySolvedCertBySig[qItem.sig] = pickedCert;
          }
        }
      }

      for (const qItem of questions) {
        const chosenIdx = answerBySigMap.has(qItem.sig)
          ? Number(answerBySigMap.get(qItem.sig))
          : 0;
        const chosenKey = getChoiceKey(qItem.choices[chosenIdx], chosenIdx);

        const triedArr = Array.isArray(memory.triedKeysBySig[qItem.sig])
          ? memory.triedKeysBySig[qItem.sig]
          : [];
        if (!triedArr.includes(chosenKey)) {
          triedArr.push(chosenKey);
        }
        memory.triedKeysBySig[qItem.sig] = triedArr;

        memory.latestAnswersBySig[qItem.sig] = chosenKey;
        if (newlySolvedCertBySig[qItem.sig] !== undefined) {
          memory.latestCertaintyBySig[qItem.sig] =
            newlySolvedCertBySig[qItem.sig];
        } else if (memory.latestCertaintyBySig[qItem.sig] === undefined) {
          memory.latestCertaintyBySig[qItem.sig] =
            memory.bestCertaintyBySig[qItem.sig] ?? DEFAULT_VISION_CERTAINTY;
        }
      }

      memory.questions = questions.map((q) => ({
        sig: q.sig,
        questionText: q.questionText,
        questionImgUrls: q.questionImgUrls,
        choices: q.choices,
        ocrText: q.ocrText || "",
        isVisual: Boolean(q.isVisual),
      }));
      saveQuizMemory(quizId, memory);

      await applyAnswersInSingleSweep(
        questions,
        answerBySigMap,
        answerByIdxMap,
        usedCachedBank,
        taskToken,
      );

      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return;
      }

      await waitForRealisticQuizPacing(
        quizStartTime,
        questions.length,
        attemptIndex,
        taskToken,
      );

      if (
        !sessionStorage.getItem(AUTO_RUN_KEY) ||
        taskToken !== activeTaskToken
      ) {
        return;
      }

      const attemptNum = attemptIndex + 1;
      const mutatedSig = memory.lastMutatedSig;
      const targetQObj = mutatedSig
        ? questions.find((q) => q.sig === mutatedSig)
        : null;
      const pickedIdx = targetQObj
        ? Number(answerBySigMap.get(targetQObj.sig) ?? 0)
        : -1;
      const pickedChoiceText =
        targetQObj && pickedIdx >= 0
          ? targetQObj.choices[pickedIdx]?.text || `Option #${pickedIdx + 1}`
          : "";

      const submitTimestamp = Date.now();
      lastSniffedQuizResult = null;
      setAutoBtnText("Auto: Submitting quiz...");
      const finished = await clickMatchingButton(
        /ส่งคำตอบ|finish|submit/i,
        3000,
      );
      if (finished) {
        await waitAndConfirmModal();
      }

      const result = await detectQuizResultAfterSubmit(submitTimestamp);
      const lessonHistoryMeta = {
        lessonTitle: resolveQuizLessonTitle(quizId),
        subjectCode: resolveCurrentSubjectCode(),
        passThreshold,
      };

      if (isCurrentPreTest) {
        let preTestDone = Boolean(result && Number.isFinite(result.percent));
        if (subjectIdForQuiz && getCurrentLessonIdFromUrl()) {
          const refreshedLessons = await fetchCourseLessons(
            subjectIdForQuiz,
            true,
          );
          const updatedPreTest = refreshedLessons.find(
            (l) => l.id === String(getCurrentLessonIdFromUrl()),
          );
          if (updatedPreTest?.viewSuccess || updatedPreTest?.complete) {
            preTestDone = true;
          }
        }

        if (preTestDone) {
          const scoreVal =
            result && Number.isFinite(result.percent)
              ? Number(result.percent)
              : null;
          upsertLessonHistoryEntry(
            quizId,
            { ...lessonHistoryMeta, passed: true },
            {
              attemptNum,
              isRetry: isEliminationMode,
              timestamp: Date.now(),
              score: scoreVal,
              rawScore: result?.score ?? null,
              rawTotal: result?.total ?? null,
              passThreshold,
              qNumber: targetQObj ? targetQObj.qNumber : null,
              questionText: targetQObj ? targetQObj.questionText : "",
              choiceIndex: pickedIdx >= 0 ? pickedIdx + 1 : null,
              choiceText: pickedChoiceText,
              outcome: "Pre-test Done ✓ (view_success)",
              state: "done",
              model: activeModelProfile.textLabel,
            },
          );
          clearQuizProgressState(quizId);
          setAutoBtnText(
            "Auto: Pre-test submitted (view_success)! Advancing...",
          );
          await new Promise((r) => setTimeout(r, 400));
          isTaskRunning = false;
          await goToNextLesson(getCurrentLessonIdFromUrl());
          return;
        }
      }

      if (result && result.passed === true && Number.isFinite(result.percent)) {
        const passScore = Number(result.percent);
        upsertLessonHistoryEntry(
          quizId,
          { ...lessonHistoryMeta, passed: true },
          {
            attemptNum,
            isRetry: isEliminationMode,
            timestamp: Date.now(),
            score: passScore,
            rawScore: result.score ?? null,
            rawTotal: result.total ?? null,
            passThreshold,
            qNumber: targetQObj ? targetQObj.qNumber : null,
            questionText: targetQObj ? targetQObj.questionText : "",
            choiceIndex: pickedIdx >= 0 ? pickedIdx + 1 : null,
            choiceText: pickedChoiceText,
            outcome: attemptIndex === 0 ? "Passed ✓ (1st Try)" : "Passed ✓",
            state: "done",
            model: activeModelProfile.textLabel,
          },
        );
        clearQuizProgressState(quizId);
        const fracLabel =
          result.score !== null && result.total !== null
            ? ` (${result.score}/${result.total})`
            : "";
        setAutoBtnText(
          `Auto: Quiz passed (${result.percent}%${fracLabel})! Advancing...`,
        );
        await new Promise((r) => setTimeout(r, 400));
        isTaskRunning = false;
        await goToNextLesson(getCurrentLessonIdFromUrl());
        return;
      }

      if (!result || !Number.isFinite(result.percent)) {
        const unreadableEntry = {
          attemptNum,
          isRetry: isEliminationMode,
          timestamp: Date.now(),
          score: null,
          rawScore: null,
          rawTotal: null,
          passThreshold,
          qNumber: targetQObj ? targetQObj.qNumber : null,
          questionText: targetQObj ? targetQObj.questionText : "",
          choiceIndex: pickedIdx >= 0 ? pickedIdx + 1 : null,
          choiceText: pickedChoiceText,
          outcome: "Score Unreadable",
          state: "blocked",
          model: activeModelProfile.textLabel,
        };
        memory.attemptHistory.push(unreadableEntry);
        saveQuizMemory(quizId, memory);
        upsertLessonHistoryEntry(
          quizId,
          { ...lessonHistoryMeta, passed: false },
          unreadableEntry,
        );

        incrementQuizEscalationAttempts(quizId);
        const nextAttemptNum = getQuizEscalationAttempts(quizId) + 1;

        if (nextAttemptNum > maxSafetyAttempts) {
          sessionStorage.removeItem(AUTO_RUN_KEY);
          updateAutoBtnUI();
          showQuizSafetyStopPopup(
            Math.max(0, Number(memory.bestScore ?? 0)),
            passThreshold,
            nextAttemptNum - 1,
          );
          return;
        }

        setAutoBtnText(
          `Auto: Score unreadable — retrying Attempt #${nextAttemptNum}...`,
        );
        await resetQuizViewInPlaceWithoutReload(questions.length, taskToken);
        if (
          sessionStorage.getItem(AUTO_RUN_KEY) &&
          taskToken === activeTaskToken
        ) {
          await performQuizAnswer(taskToken);
        }
        return;
      }

      const currentScore = Number(result.percent);
      const prevBest = Number(memory.bestScore ?? -1);
      let historyOutcome = "Unchanged =";
      let historyState = "active";

      if (prevBest < 0) {
        memory.bestScore = currentScore;
        historyOutcome = "Initial Baseline";
        historyState = "active";
        for (const q of questions) {
          const idx = Number(answerBySigMap.get(q.sig) ?? 0);
          memory.bestAnswersBySig[q.sig] = getChoiceKey(q.choices[idx], idx);
          memory.bestCertaintyBySig[q.sig] = Number(
            memory.latestCertaintyBySig[q.sig] ?? DEFAULT_VISION_CERTAINTY,
          );
        }
        memory.stickyTargetSig = null;
      } else if (currentScore > prevBest) {
        const delta = currentScore - prevBest;
        memory.bestScore = currentScore;
        historyOutcome = `New Best ↑ (+${delta}%)`;
        historyState = "done";
        for (const q of questions) {
          const idx = Number(answerBySigMap.get(q.sig) ?? 0);
          memory.bestAnswersBySig[q.sig] = getChoiceKey(q.choices[idx], idx);
          memory.bestCertaintyBySig[q.sig] = Number(
            memory.latestCertaintyBySig[q.sig] ?? DEFAULT_VISION_CERTAINTY,
          );
        }
        if (mutatedSig) {
          memory.lockedBySig[mutatedSig] = true;
        }
        memory.stickyTargetSig = null;
      } else if (currentScore < prevBest) {
        const delta = currentScore - prevBest;
        historyOutcome = `Dropped ↓ (${delta}%)`;
        historyState = "blocked";
        if (mutatedSig) {
          memory.lockedBySig[mutatedSig] = true;
        }
        memory.stickyTargetSig = null;
      } else if (mutatedSig) {
        const mutatedQ = questions.find((q) => q.sig === mutatedSig);
        const triedSet = new Set(
          Array.isArray(memory.triedKeysBySig[mutatedSig])
            ? memory.triedKeysBySig[mutatedSig]
            : [],
        );
        const remainingAfterThis = mutatedQ
          ? getRemainingChoiceIndices(mutatedQ, triedSet)
          : [];

        if (memory.lastWasFinalOption || remainingAfterThis.length === 0) {
          memory.lockedBySig[mutatedSig] = true;
          memory.skippedBySig[mutatedSig] = true;
          memory.stickyTargetSig = null;
          historyOutcome = "Unchanged = (Exhausted)";
        } else {
          memory.stickyTargetSig = mutatedSig;
          historyOutcome = `Unchanged = (${remainingAfterThis.length} left)`;
        }
      }

      const attemptEntry = {
        attemptNum,
        isRetry: isEliminationMode,
        timestamp: Date.now(),
        score: currentScore,
        rawScore: result.score ?? null,
        rawTotal: result.total ?? null,
        passThreshold,
        qNumber: targetQObj ? targetQObj.qNumber : null,
        questionText: targetQObj ? targetQObj.questionText : "",
        choiceIndex: pickedIdx >= 0 ? pickedIdx + 1 : null,
        choiceText: pickedChoiceText,
        outcome: historyOutcome,
        state: historyState,
        model: activeModelProfile.textLabel,
      };
      memory.attemptHistory.push(attemptEntry);

      const hasRemainingCandidates = questions.some((q) => {
        if (memory.lockedBySig[q.sig] || memory.skippedBySig[q.sig]) {
          return false;
        }
        const triedSet = new Set(
          Array.isArray(memory.triedKeysBySig[q.sig])
            ? memory.triedKeysBySig[q.sig]
            : [],
        );
        return getRemainingChoiceIndices(q, triedSet).length > 0;
      });

      saveQuizMemory(quizId, memory);
      upsertLessonHistoryEntry(
        quizId,
        { ...lessonHistoryMeta, passed: false },
        attemptEntry,
      );

      incrementQuizEscalationAttempts(quizId);
      const nextAttemptNum = getQuizEscalationAttempts(quizId) + 1;

      if (!hasRemainingCandidates || nextAttemptNum > maxSafetyAttempts) {
        sessionStorage.removeItem(AUTO_RUN_KEY);
        updateAutoBtnUI();
        showQuizSafetyStopPopup(
          memory.bestScore,
          passThreshold,
          nextAttemptNum - 1,
        );
        return;
      }

      setAutoBtnText(
        `Auto: Scored ${currentScore}% (need ${passThreshold}%, best ${memory.bestScore}%) — Attempt #${nextAttemptNum}/${maxSafetyAttempts}...`,
      );

      await resetQuizViewInPlaceWithoutReload(questions.length, taskToken);

      if (
        sessionStorage.getItem(AUTO_RUN_KEY) &&
        taskToken === activeTaskToken
      ) {
        await performQuizAnswer(taskToken);
      }
    } finally {
      isTaskRunning = false;
    }
  }

  function resolveQuizLessonTitle(quizId) {
    const idStr = String(quizId || "");
    const fromDom = getLessonTitleFromDOM(idStr);
    if (fromDom) return fromDom;
    const fromCourse = courseLessons.find((l) => String(l.id) === idStr)?.title;
    if (fromCourse) return fromCourse;
    return idStr ? `Lesson ${idStr}` : "Quiz Lesson";
  }

  function resolveCurrentSubjectCode() {
    const sid = Number(getSubjectId() || 0);
    if (!sid) return "";
    return (
      getStoredSubjects().find((s) => Number(s.course_id) === sid)?.code || ""
    );
  }
  // #endregion

  // #region Main Router & Initialization
  function isDashboardRoute(pathname) {
    return (
      pathname === "/" ||
      pathname === "/dashboard" ||
      pathname === "/student" ||
      pathname === "/student/dashboard"
    );
  }

  async function executeCurrentTask() {
    if (!sessionStorage.getItem(AUTO_RUN_KEY)) return;
    if (isTaskRunning) return;

    isTaskRunning = true;
    const myToken = ++activeTaskToken;
    updateAutoBtnUI();

    const currentPath = location.pathname;

    if (isDashboardRoute(currentPath)) {
      await handleDashboardOrchestration(myToken);
      return;
    }

    if (/^\/subject\/\d+\/?$/.test(currentPath)) {
      await handleSubjectOverviewPage(myToken);
      return;
    }

    if (currentPath.includes("/lesson") || currentPath.includes("/quiz/")) {
      const ready = await waitForContentReady(myToken);
      if (!ready || myToken !== activeTaskToken) {
        isTaskRunning = false;
        return;
      }

      if (currentPath.includes("/lesson")) {
        await processAllLessonSubTabs(myToken);
      } else if (currentPath.includes("/quiz/")) {
        await performQuizAnswer(myToken);
      }
      return;
    }

    isTaskRunning = false;
  }

  function handleUrlChange() {
    clearTimeout(navDebounceTimer);
    navDebounceTimer = setTimeout(() => {
      if (isDashboardRoute(location.pathname)) {
        reconcileDashboardSubjects(getStoredSubjects());
      } else {
        const subjectId = getSubjectId();
        if (subjectId) {
          const uiLessons = scrapeLessonsFromUI(subjectId);
          if (uiLessons.length > 0) {
            courseLessons = reconcileLessonsWithUI(courseLessons, subjectId);
          }
        }
      }

      if (eedUI.panel) renderProgressionWidget();

      if (sessionStorage.getItem(AUTO_RUN_KEY)) {
        if (!isTaskRunning) {
          executeCurrentTask();
        } else {
          handleUrlChange();
        }
      }
    }, 300);
  }

  function init() {
    if (document.getElementById("eedRoot")) return;
    renderProgressionWidget();
    addAutoButton();
    detectDevicePerformance();
    startGlobalBackgroundPulseLoop();

    if (isDashboardRoute(location.pathname)) {
      setTimeout(() => reconcileDashboardSubjects(getStoredSubjects()), 500);
    }

    const origPush = history.pushState;
    history.pushState = function () {
      origPush.apply(this, arguments);
      handleUrlChange();
    };
    const origReplace = history.replaceState;
    history.replaceState = function () {
      origReplace.apply(this, arguments);
      handleUrlChange();
    };
    window.addEventListener("popstate", handleUrlChange);

    if (sessionStorage.getItem(AUTO_RUN_KEY)) {
      setTimeout(executeCurrentTask, 700);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
  // #endregion
})();
