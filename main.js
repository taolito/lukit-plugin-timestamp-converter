(() => {
  "use strict";

  // =========================================================================
  // Constants & Precision Helpers (BigInt Zero-Loss Engine)
  // =========================================================================

  const NS_PER_MS = 1_000_000n;
  const NS_PER_SEC = 1_000_000_000n;
  const MAX_DATE_MS = 8_640_000_000_000_000;
  const STORAGE_KEY = "lukit:timestamp-converter:prefs";
  const VALID_UNITS = new Set(["s", "ms", "ns"]);
  const TRIGGER_KEYWORDS = new Set(["ts", "timestamp", "时间戳", "time"]);

  const PRESET_TIMEZONES = [
    { id: "Asia/Shanghai", label: "中国标准时间 · 上海/北京" },
    { id: "UTC", label: "协调世界时 · UTC" },
    { id: "Asia/Tokyo", label: "日本标准时间 · 东京" },
    { id: "Asia/Hong_Kong", label: "香港时间 · 香港" },
    { id: "Asia/Taipei", label: "台北时间 · 台北" },
    { id: "Asia/Singapore", label: "新加坡时间 · 新加坡" },
    { id: "Asia/Seoul", label: "韩国标准时间 · 首尔" },
    { id: "Europe/London", label: "英国时间 · 伦敦" },
    { id: "Europe/Paris", label: "中欧时间 · 巴黎" },
    { id: "Europe/Berlin", label: "中欧时间 · 柏林" },
    { id: "America/New_York", label: "美东时间 · 纽约" },
    { id: "America/Chicago", label: "美中时间 · 芝加哥" },
    { id: "America/Los_Angeles", label: "美西时间 · 洛杉矶" },
    { id: "Australia/Sydney", label: "澳东时间 · 悉尼" },
  ];

  function floorDiv(a, b) {
    let q = a / b;
    const r = a % b;
    if (r !== 0n && (r < 0n) !== (b < 0n)) {
      q -= 1n;
    }
    return q;
  }

  function floorMod(a, b) {
    const r = a % b;
    return r < 0n ? r + b : r;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function isValidTimeZone(tz) {
    if (!tz || typeof tz !== "string") return false;
    try {
      Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }

  function getSystemTimeZone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return isValidTimeZone(tz) ? tz : "UTC";
    } catch {
      return "UTC";
    }
  }

  function getTimeZoneOffsetMinutes(timeZone, date = new Date()) {
    const parts = getZonedParts(date, timeZone);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    const utcSec = Math.floor(date.getTime() / 1000) * 1000;
    return Math.round((asUtc - utcSec) / 60_000);
  }

  function formatUtcOffset(offsetMinutes) {
    const sign = offsetMinutes >= 0 ? "+" : "-";
    const abs = Math.abs(offsetMinutes);
    const hh = pad2(Math.floor(abs / 60));
    const mm = pad2(abs % 60);
    return `UTC${sign}${hh}:${mm}`;
  }

  const dtfCache = new Map();
  function getFormatter(timeZone) {
    let fmt = dtfCache.get(timeZone);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
      dtfCache.set(timeZone, fmt);
    }
    return fmt;
  }

  function getZonedParts(date, timeZone) {
    const parts = getFormatter(timeZone).formatToParts(date);
    const map = {};
    for (const p of parts) {
      if (p.type !== "literal") map[p.type] = p.value;
    }
    let hour = Number(map.hour);
    if (hour === 24) hour = 0;
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour,
      minute: Number(map.minute),
      second: Number(map.second),
    };
  }

  function formatDateTimeFromParts(parts, subNano, unit) {
    const base = `${String(parts.year).padStart(4, "0")}-${pad2(parts.month)}-${pad2(
      parts.day
    )} ${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`;
    if (unit === "s") return base;
    if (unit === "ms") {
      const ms = floorDiv(subNano, NS_PER_MS);
      return `${base}.${String(ms).padStart(3, "0")}`;
    }
    return `${base}.${String(subNano).padStart(9, "0")}`;
  }

  function getNowNanoBigInt() {
    const wallMs = Date.now();
    let subMsNano = 0n;
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      const fracMs = performance.now() % 1;
      subMsNano = BigInt(Math.floor(fracMs * 1_000_000));
      if (subMsNano < 0n) subMsNano = 0n;
      if (subMsNano >= NS_PER_MS) subMsNano = NS_PER_MS - 1n;
    }
    return BigInt(wallMs) * NS_PER_MS + subMsNano;
  }

  function nanoToUnitBigInt(totalNs, unit) {
    if (unit === "s") return floorDiv(totalNs, NS_PER_SEC);
    if (unit === "ms") return floorDiv(totalNs, NS_PER_MS);
    return totalNs;
  }

  function timestampBigIntToParts(tsBigInt, unit) {
    if (unit === "s") {
      return { epochSec: tsBigInt, subNano: 0n };
    }
    if (unit === "ms") {
      const epochSec = floorDiv(tsBigInt, 1000n);
      const subMs = floorMod(tsBigInt, 1000n);
      return { epochSec, subNano: subMs * NS_PER_MS };
    }
    const epochSec = floorDiv(tsBigInt, NS_PER_SEC);
    const subNano = floorMod(tsBigInt, NS_PER_SEC);
    return { epochSec, subNano };
  }

  function convertTimestampToDateTime(rawInput, unit, timeZone) {
    const trimmed = rawInput.trim();
    if (!trimmed) return { empty: true };
    if (!/^-?\d+$/.test(trimmed)) {
      return { error: "请输入有效的整数时间戳" };
    }

    let tsBigInt;
    try {
      tsBigInt = BigInt(trimmed);
    } catch {
      return { error: "时间戳格式无效" };
    }

    const { epochSec, subNano } = timestampBigIntToParts(tsBigInt, unit);
    const msNum = Number(epochSec) * 1000;
    if (!Number.isFinite(msNum) || Math.abs(msNum) > MAX_DATE_MS) {
      return { error: "时间戳超出可表示的日期范围" };
    }

    const date = new Date(msNum);
    if (Number.isNaN(date.getTime())) {
      return { error: "无法解析该时间戳" };
    }

    const zoned = getZonedParts(date, timeZone);
    return {
      value: formatDateTimeFromParts(zoned, subNano, unit),
      epochSec,
      subNano,
    };
  }

  const DATETIME_RE =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:\s*(Z|z|([+-])(\d{2}):?(\d{2})?))?)?$/;

  function parseDateTimeString(raw) {
    const trimmed = raw.trim();
    const match = DATETIME_RE.exec(trimmed);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = match[4] !== undefined ? Number(match[4]) : 0;
    const minute = match[5] !== undefined ? Number(match[5]) : 0;
    const second = match[6] !== undefined ? Number(match[6]) : 0;
    const fracStr = match[7] || "";
    const tzToken = match[8] || "";

    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31 ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59 ||
      second < 0 ||
      second > 59
    ) {
      return null;
    }

    const verify = new Date(Date.UTC(year, month - 1, day));
    if (
      verify.getUTCFullYear() !== year ||
      verify.getUTCMonth() + 1 !== month ||
      verify.getUTCDate() !== day
    ) {
      return null;
    }

    const subNano = fracStr ? BigInt(fracStr.padEnd(9, "0")) : 0n;

    let offsetMinutes = null;
    if (tzToken) {
      if (tzToken === "Z" || tzToken === "z") {
        offsetMinutes = 0;
      } else {
        const sign = match[9] === "-" ? -1 : 1;
        const offH = Number(match[10] || 0);
        const offM = Number(match[11] || 0);
        if (offH > 23 || offM > 59) return null;
        offsetMinutes = sign * (offH * 60 + offM);
      }
    }

    return {
      year,
      month,
      day,
      hour,
      minute,
      second,
      subNano,
      fracLen: fracStr.length,
      offsetMinutes,
    };
  }

  function wallClockToEpochSec(parts, timeZone) {
    const targetWallUtcMs = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );

    if (parts.offsetMinutes !== null) {
      const utcMs = targetWallUtcMs - parts.offsetMinutes * 60_000;
      return BigInt(Math.trunc(utcMs / 1000));
    }

    let guessMs = targetWallUtcMs;
    for (let i = 0; i < 3; i += 1) {
      const zoned = getZonedParts(new Date(guessMs), timeZone);
      const zonedAsUtcMs = Date.UTC(
        zoned.year,
        zoned.month - 1,
        zoned.day,
        zoned.hour,
        zoned.minute,
        zoned.second
      );
      const diffMs = targetWallUtcMs - zonedAsUtcMs;
      if (diffMs === 0) break;
      guessMs += diffMs;
    }

    return BigInt(Math.trunc(guessMs / 1000));
  }

  function convertDateTimeToTimestamp(rawInput, unit, timeZone) {
    const trimmed = rawInput.trim();
    if (!trimmed) return { empty: true };

    const parsed = parseDateTimeString(trimmed);
    if (!parsed) {
      return { error: "日期格式无效，示例：2026-12-20 19:03:17" };
    }

    const epochSec = wallClockToEpochSec(parsed, timeZone);
    const totalNs = epochSec * NS_PER_SEC + parsed.subNano;
    const resultBigInt = nanoToUnitBigInt(totalNs, unit);

    return {
      value: resultBigInt.toString(),
      parsed,
      totalNs,
    };
  }


  const UNIT_SCALE_NS = {
    s: NS_PER_SEC,
    ms: NS_PER_MS,
    ns: 1n,
  };

  /**
   * Rescale an integer timestamp string when switching precision:
   * - Finer unit: append trailing zeros (exact BigInt multiply)
   * - Coarser unit: drop low digits (truncate toward zero via BigInt division)
   */
  function rescaleTimestampString(rawInput, fromUnit, toUnit) {
    if (fromUnit === toUnit) return rawInput;
    const trimmed = rawInput.trim();
    if (!trimmed || !/^-?\d+$/.test(trimmed)) return rawInput;

    let ts;
    try {
      ts = BigInt(trimmed);
    } catch {
      return rawInput;
    }

    const fromScale = UNIT_SCALE_NS[fromUnit];
    const toScale = UNIT_SCALE_NS[toUnit];
    if (!fromScale || !toScale) return rawInput;

    if (fromScale > toScale) {
      return (ts * (fromScale / toScale)).toString();
    }
    return (ts / (toScale / fromScale)).toString();
  }

  /**
   * Rescale a date-time input string when switching precision:
   * - s: drop fractional digits
   * - ms: keep/pad 3 fractional digits (.SSS)
   * - ns: keep/pad 9 fractional digits (.nnnnnnnnn)
   * Preserves optional explicit timezone suffix (Z / ±HH:MM) if present.
   */
  function rescaleDateTimeString(rawInput, toUnit) {
    const trimmed = rawInput.trim();
    if (!trimmed) return rawInput;
    const parsed = parseDateTimeString(trimmed);
    if (!parsed) return rawInput;

    const tzMatch = trimmed.match(/(Z|z|[+-]\d{2}:?\d{2})$/);
    const tzSuffix = tzMatch ? tzMatch[1] : "";
    const sep = trimmed.includes("T") ? "T" : " ";

    const base = `${String(parsed.year).padStart(4, "0")}-${pad2(parsed.month)}-${pad2(
      parsed.day
    )}${sep}${pad2(parsed.hour)}:${pad2(parsed.minute)}:${pad2(parsed.second)}`;

    if (toUnit === "s") {
      return `${base}${tzSuffix}`;
    }
    const nanoStr = String(parsed.subNano).padStart(9, "0");
    if (toUnit === "ms") {
      return `${base}.${nanoStr.slice(0, 3)}${tzSuffix}`;
    }
    return `${base}.${nanoStr}${tzSuffix}`;
  }

  // =========================================================================
  // Lukit SDK Bridge & Host Detection
  // =========================================================================

  const lukit =
    window.LukitSDK && typeof window.LukitSDK.createClient === "function"
      ? window.LukitSDK.createClient({ bindEscapeKey: false })
      : null;

  const isInLukitHost = Boolean(
    lukit &&
      (typeof window.__lukitNativeInvoke === "function" ||
        (window.parent && window.parent !== window))
  );

  // =========================================================================
  // Application State
  // =========================================================================

  const systemTimeZone = getSystemTimeZone();
  const state = {
    unit: "ms",
    preferredUnit: "ms",
    timeZone: systemTimeZone,
    timezoneOptions: [],
    tzOpen: false,
    tzActiveIndex: 0,
    isPaused: false,
    lastLiveNano: getNowNanoBigInt(),
    hostThemeControlled: false,
    pickerOpen: false,
    pickerDraft: {
      year: 2026,
      month: 1,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
      subStr: "",
      viewYear: 2026,
      viewMonth: 1,
    },
  };

  // =========================================================================
  // DOM References
  // =========================================================================

  const el = {
    segButtons: Array.from(document.querySelectorAll(".seg-btn")),
    timezoneTrigger: document.getElementById("timezoneTrigger"),
    timezoneTriggerLabel: document.getElementById("timezoneTriggerLabel"),
    timezoneTriggerSysBadge: document.getElementById("timezoneTriggerSysBadge"),
    timezonePopover: document.getElementById("timezonePopover"),
    timezoneListbox: document.getElementById("timezoneListbox"),

    // Current Timestamp (Bottom)
    liveIndicator: document.getElementById("liveIndicator"),
    togglePauseBtn: document.getElementById("togglePauseBtn"),
    fillAboveBtn: document.getElementById("fillAboveBtn"),
    nowTimestampBox: document.getElementById("nowTimestampBox"),
    nowTimestampValue: document.getElementById("nowTimestampValue"),
    nowDatetimeBox: document.getElementById("nowDatetimeBox"),
    nowDatetimeValue: document.getElementById("nowDatetimeValue"),

    // Timestamp -> DateTime
    tsInputBox: document.getElementById("tsInputBox"),
    tsInput: document.getElementById("tsInput"),
    clearTsBtn: document.getElementById("clearTsBtn"),
    tsToDtResultBox: document.getElementById("tsToDtResultBox"),
    tsToDtResultValue: document.getElementById("tsToDtResultValue"),

    // DateTime -> Timestamp
    dtInputBox: document.getElementById("dtInputBox"),
    dtInput: document.getElementById("dtInput"),
    clearDtBtn: document.getElementById("clearDtBtn"),
    dtPickerTrigger: document.getElementById("dtPickerTrigger"),
    dtToTsResultBox: document.getElementById("dtToTsResultBox"),
    dtToTsResultValue: document.getElementById("dtToTsResultValue"),

    // Custom Fluent DateTime Picker Popover
    pickerPopover: document.getElementById("dtPickerPopover"),
    calPrevYearBtn: document.getElementById("calPrevYearBtn"),
    calPrevMonthBtn: document.getElementById("calPrevMonthBtn"),
    calNextMonthBtn: document.getElementById("calNextMonthBtn"),
    calNextYearBtn: document.getElementById("calNextYearBtn"),
    calHeaderLabel: document.getElementById("calHeaderLabel"),
    calendarGrid: document.getElementById("calendarGrid"),
    hourWheel: document.getElementById("hourWheel"),
    minuteWheel: document.getElementById("minuteWheel"),
    secondWheel: document.getElementById("secondWheel"),
    pickerSubsecondRow: document.getElementById("pickerSubsecondRow"),
    pickerSubsecondLabel: document.getElementById("pickerSubsecondLabel"),
    pickerSubsecondInput: document.getElementById("pickerSubsecondInput"),
    pickerNowBtn: document.getElementById("pickerNowBtn"),
    pickerConfirmBtn: document.getElementById("pickerConfirmBtn"),

    // Fluent Toast
    toast: document.getElementById("fluentToast"),
    toastText: document.getElementById("fluentToastText"),
  };

  // =========================================================================
  // Theme Sync (Automatic Host / System Follow, No Manual Toggle)
  // =========================================================================

  function applyThemeInfo(themeInfo) {
    if (!themeInfo) return;
    const resolved = themeInfo.resolvedTheme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = resolved;
    if (themeInfo.material === "acrylic" || themeInfo.material === "mica") {
      document.documentElement.dataset.material = themeInfo.material;
    }
    if (typeof themeInfo.accent === "string" && /^#[0-9a-fA-F]{3,8}$/.test(themeInfo.accent)) {
      document.documentElement.style.setProperty("--accent", themeInfo.accent);
    }
  }

  function initThemeSync() {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const applySystemTheme = () => {
      if (state.hostThemeControlled) return;
      document.documentElement.dataset.theme = mediaQuery.matches ? "dark" : "light";
    };

    applySystemTheme();
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", applySystemTheme);
    }

    if (lukit) {
      lukit.onThemeChange((theme) => {
        state.hostThemeControlled = true;
        applyThemeInfo(theme);
      });

      if (isInLukitHost) {
        lukit.theme
          .get()
          .then((theme) => {
            state.hostThemeControlled = true;
            applyThemeInfo(theme);
          })
          .catch(() => {});
      }
    }
  }

  // =========================================================================
  // Preferences Persistence (Lukit SDK fs.read/write -> localStorage fallback)
  // =========================================================================

  function readLocalPrefs() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeLocalPrefs(prefs) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {}
  }

  async function loadPreferences() {
    let saved = null;
    if (isInLukitHost && lukit?.fs?.read) {
      try {
        const data = await lukit.fs.read();
        if (data && typeof data === "object") {
          saved = data;
        }
      } catch {}
    }

    if (!saved || (!saved.unit && !saved.timeZone)) {
      saved = readLocalPrefs();
    }

    if (saved) {
      if (VALID_UNITS.has(saved.unit)) {
        state.preferredUnit = saved.unit;
        state.unit = saved.unit;
      }
      if (isValidTimeZone(saved.timeZone)) {
        state.timeZone = saved.timeZone;
      }
    }
  }

  function savePreferences() {
    const payload = {
      unit: state.preferredUnit,
      timeZone: state.timeZone,
    };
    writeLocalPrefs(payload);
    if (isInLukitHost && lukit?.fs?.write) {
      lukit.fs.write(payload).catch(() => {});
    }
  }

  // =========================================================================
  // Custom Fluent Timezone Dropdown (WebView2 / Sandboxed Iframe Safe)
  // =========================================================================

  function buildTimeZoneOptions() {
    const now = new Date();
    const list = [];
    const seen = new Set();

    const presetMap = new Map(PRESET_TIMEZONES.map((z) => [z.id, z.label]));

    // 1. Current system timezone always first with isSystem: true
    list.push({
      id: systemTimeZone,
      label: presetMap.get(systemTimeZone) || systemTimeZone,
      offset: formatUtcOffset(getTimeZoneOffsetMinutes(systemTimeZone, now)),
      isSystem: true,
    });
    seen.add(systemTimeZone);

    // 2. Persisted custom timezone if not in presets
    if (state.timeZone && !seen.has(state.timeZone) && isValidTimeZone(state.timeZone)) {
      list.push({
        id: state.timeZone,
        label: presetMap.get(state.timeZone) || state.timeZone,
        offset: formatUtcOffset(getTimeZoneOffsetMinutes(state.timeZone, now)),
        isSystem: false,
      });
      seen.add(state.timeZone);
    }

    // 3. Remaining presets
    for (const tz of PRESET_TIMEZONES) {
      if (seen.has(tz.id) || !isValidTimeZone(tz.id)) continue;
      list.push({
        id: tz.id,
        label: tz.label,
        offset: formatUtcOffset(getTimeZoneOffsetMinutes(tz.id, now)),
        isSystem: false,
      });
      seen.add(tz.id);
    }

    state.timezoneOptions = list;
  }

  function renderTimeZoneTrigger() {
    const current =
      state.timezoneOptions.find((z) => z.id === state.timeZone) || state.timezoneOptions[0];
    if (!current) return;
    el.timezoneTriggerLabel.textContent = `${current.label} (${current.offset})`;
    el.timezoneTriggerSysBadge.hidden = !current.isSystem;
  }

  function renderTimeZoneList() {
    const frag = document.createDocumentFragment();
    state.timezoneOptions.forEach((opt, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tz-option";
      btn.role = "option";
      btn.dataset.tz = opt.id;
      btn.dataset.index = String(idx);

      const isSelected = opt.id === state.timeZone;
      if (isSelected) btn.classList.add("is-selected");
      if (idx === state.tzActiveIndex) btn.classList.add("is-active");
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");

      const left = document.createElement("span");
      left.className = "tz-option-left";

      const nameSpan = document.createElement("span");
      nameSpan.className = "tz-option-name";
      nameSpan.textContent = opt.label;
      left.appendChild(nameSpan);

      if (opt.isSystem) {
        const badge = document.createElement("span");
        badge.className = "tz-system-badge";
        badge.textContent = "当前系统";
        left.appendChild(badge);
      }

      const offsetSpan = document.createElement("span");
      offsetSpan.className = "tz-option-offset";
      offsetSpan.textContent = opt.offset;

      btn.appendChild(left);
      btn.appendChild(offsetSpan);

      btn.addEventListener("mouseenter", () => {
        state.tzActiveIndex = idx;
        syncTimeZoneActiveHighlight();
      });

      btn.addEventListener("click", () => {
        selectTimeZone(opt.id);
        closeTimeZoneDropdown();
      });

      frag.appendChild(btn);
    });

    el.timezoneListbox.innerHTML = "";
    el.timezoneListbox.appendChild(frag);
  }

  function syncTimeZoneActiveHighlight() {
    const items = el.timezoneListbox.querySelectorAll(".tz-option");
    items.forEach((item, i) => {
      const active = i === state.tzActiveIndex;
      item.classList.toggle("is-active", active);
      if (active) {
        item.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function positionTimeZonePopover() {
    if (!state.tzOpen) return;
    const anchorRect = el.timezoneTrigger.getBoundingClientRect();
    const pop = el.timezonePopover;
    const margin = 10;
    const gap = 6;

    const targetW = Math.max(anchorRect.width, 320);
    pop.style.width = `${Math.min(targetW, window.innerWidth - margin * 2)}px`;

    const popRect = pop.getBoundingClientRect();
    const popW = popRect.width || targetW;
    const popH = popRect.height || 260;

    const spaceBelow = window.innerHeight - anchorRect.bottom - margin;
    const spaceAbove = anchorRect.top - margin;

    let top;
    if (spaceBelow >= popH + gap || spaceBelow >= spaceAbove) {
      top = Math.min(anchorRect.bottom + gap, window.innerHeight - popH - margin);
    } else {
      top = Math.max(margin, anchorRect.top - popH - gap);
    }

    let left = anchorRect.right - popW;
    if (left < margin) left = margin;
    if (left + popW > window.innerWidth - margin) {
      left = window.innerWidth - popW - margin;
    }

    pop.style.top = `${Math.round(top)}px`;
    pop.style.left = `${Math.round(left)}px`;
  }

  function openTimeZoneDropdown() {
    if (state.pickerOpen) closePicker();
    buildTimeZoneOptions();
    const selIdx = state.timezoneOptions.findIndex((z) => z.id === state.timeZone);
    state.tzActiveIndex = selIdx >= 0 ? selIdx : 0;
    renderTimeZoneList();

    state.tzOpen = true;
    el.timezonePopover.hidden = false;
    el.timezoneTrigger.setAttribute("aria-expanded", "true");

    requestAnimationFrame(() => {
      positionTimeZonePopover();
      const selectedEl = el.timezoneListbox.querySelector(".tz-option.is-selected");
      if (selectedEl) {
        selectedEl.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function closeTimeZoneDropdown() {
    if (!state.tzOpen) return;
    state.tzOpen = false;
    el.timezonePopover.hidden = true;
    el.timezoneTrigger.setAttribute("aria-expanded", "false");
  }

  function selectTimeZone(tz) {
    if (!isValidTimeZone(tz)) return;
    state.timeZone = tz;
    savePreferences();
    renderTimeZoneTrigger();
    renderLiveNow(true);
    convertTsToDt();
    convertDtToTs();
  }

  // =========================================================================
  // Precision & Placeholders Sync
  // =========================================================================

  function updatePrecisionUI() {
    document.documentElement.dataset.precision = state.unit;

    for (const btn of el.segButtons) {
      const active = btn.dataset.unit === state.unit;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-checked", active ? "true" : "false");
    }

    if (state.unit === "s") {
      el.tsInput.placeholder = "输入秒级时间戳，如 1735689600";
      el.dtInput.placeholder = "YYYY-MM-DD HH:mm:ss";
    } else if (state.unit === "ms") {
      el.tsInput.placeholder = "输入毫秒时间戳，如 1735689600000";
      el.dtInput.placeholder = "YYYY-MM-DD HH:mm:ss.000";
    } else {
      el.tsInput.placeholder = "输入纳秒时间戳，如 1735689600000000000";
      el.dtInput.placeholder = "YYYY-MM-DD HH:mm:ss.000000000";
    }

    syncPickerSubsecondField();
  }

  function setPrecision(unit, { persist = true, adjustInputs = true } = {}) {
    if (!VALID_UNITS.has(unit)) return;
    const prevUnit = state.unit;
    state.unit = unit;
    if (persist) {
      state.preferredUnit = unit;
      savePreferences();
    }
    if (adjustInputs && prevUnit !== unit) {
      if (el.tsInput.value.trim()) {
        el.tsInput.value = rescaleTimestampString(el.tsInput.value, prevUnit, unit);
      }
      if (el.dtInput.value.trim()) {
        el.dtInput.value = rescaleDateTimeString(el.dtInput.value, unit);
      }
      updateClearBtnVisibility();
    }
    updatePrecisionUI();
    renderLiveNow(true);
    convertTsToDt();
    convertDtToTs();
    if (state.pickerOpen) {
      requestAnimationFrame(positionPopover);
    }
  }

  // =========================================================================
  // Live Current Timestamp (Bottom Card)
  // =========================================================================

  let liveTimer = null;

  function renderLiveNow(forceRead = false) {
    if (!state.isPaused || forceRead) {
      if (!state.isPaused) {
        state.lastLiveNano = getNowNanoBigInt();
      }
    }
    const tsBigInt = nanoToUnitBigInt(state.lastLiveNano, state.unit);
    const { epochSec, subNano } = timestampBigIntToParts(tsBigInt, state.unit);
    const zoned = getZonedParts(new Date(Number(epochSec) * 1000), state.timeZone);
    const formattedDt = formatDateTimeFromParts(zoned, subNano, state.unit);

    el.nowTimestampValue.textContent = tsBigInt.toString();
    el.nowTimestampBox.dataset.copyValue = tsBigInt.toString();

    el.nowDatetimeValue.textContent = formattedDt;
    el.nowDatetimeBox.dataset.copyValue = formattedDt;
  }

  function startLiveClock() {
    if (liveTimer) clearInterval(liveTimer);
    renderLiveNow();
    liveTimer = setInterval(() => {
      if (!state.isPaused) {
        renderLiveNow();
      }
    }, 100);
  }

  function togglePause() {
    state.isPaused = !state.isPaused;
    el.togglePauseBtn.textContent = state.isPaused ? "继续" : "暂停";
    el.togglePauseBtn.setAttribute("aria-pressed", state.isPaused ? "true" : "false");
    el.liveIndicator.classList.toggle("is-paused", state.isPaused);
    el.liveIndicator.title = state.isPaused ? "已暂停刷新" : "实时刷新中";
    if (!state.isPaused) {
      renderLiveNow();
    }
  }

  function fillAboveFromNow() {
    const currentTs = el.nowTimestampBox.dataset.copyValue || "";
    const currentDt = el.nowDatetimeBox.dataset.copyValue || "";

    if (currentTs) {
      el.tsInput.value = currentTs;
      updateClearBtnVisibility();
      convertTsToDt();
    }
    if (currentDt) {
      el.dtInput.value = currentDt;
      updateClearBtnVisibility();
      convertDtToTs();
    }
  }

  // =========================================================================
  // Bidirectional Conversion Modules
  // =========================================================================

  function setCopyBoxState(box, valueEl, { empty, error, value, emptyText }) {
    box.classList.toggle("is-empty", Boolean(empty));
    box.classList.toggle("is-error", Boolean(error));
    if (empty) {
      valueEl.textContent = emptyText;
      delete box.dataset.copyValue;
    } else if (error) {
      valueEl.textContent = error;
      delete box.dataset.copyValue;
    } else {
      valueEl.textContent = value;
      box.dataset.copyValue = value;
    }
  }

  function convertTsToDt() {
    const res = convertTimestampToDateTime(el.tsInput.value, state.unit, state.timeZone);
    el.tsInputBox.classList.toggle("is-error", Boolean(res.error));
    setCopyBoxState(el.tsToDtResultBox, el.tsToDtResultValue, {
      ...res,
      emptyText: "等待输入时间戳",
    });
  }

  function convertDtToTs() {
    const res = convertDateTimeToTimestamp(el.dtInput.value, state.unit, state.timeZone);
    el.dtInputBox.classList.toggle("is-error", Boolean(res.error));
    setCopyBoxState(el.dtToTsResultBox, el.dtToTsResultValue, {
      ...res,
      emptyText: "等待输入日期时间",
    });
  }

  function updateClearBtnVisibility() {
    el.clearTsBtn.hidden = el.tsInput.value.length === 0;
    el.clearDtBtn.hidden = el.dtInput.value.length === 0;
  }

  // =========================================================================
  // Click-to-Copy & Fluent Toast
  // =========================================================================

  let toastTimer = null;

  function showToast(message) {
    el.toastText.textContent = message;
    el.toast.hidden = false;
    el.toast.style.animation = "none";
    void el.toast.offsetHeight;
    el.toast.style.animation = "";

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2000);
  }

  async function copyText(text) {
    if (!text) return false;
    if (isInLukitHost && lukit?.clipboard?.write) {
      try {
        await lukit.clipboard.write(text);
        return true;
      } catch {}
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }

    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  function bindCopyBox(box) {
    const triggerCopy = async () => {
      const val = box.dataset.copyValue;
      if (!val) return;
      const ok = await copyText(val);
      if (ok) {
        const preview = val.length > 32 ? `${val.slice(0, 32)}…` : val;
        showToast(`已复制：${preview}`);
      } else {
        showToast("复制失败，请检查剪贴板权限");
      }
    };

    box.addEventListener("click", triggerCopy);
    box.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        triggerCopy();
      }
    });
  }

  // =========================================================================
  // Host Incoming Text Smart Routing (Does NOT overwrite preferredUnit)
  // =========================================================================

  let lastRoutedInput = null;

  function routeHostInput(rawValue) {
    if (typeof rawValue !== "string") return;
    const trimmed = rawValue.trim();
    if (!trimmed || trimmed === lastRoutedInput) return;
    if (TRIGGER_KEYWORDS.has(trimmed.toLowerCase())) return;

    if (/^-?\d{1,20}$/.test(trimmed)) {
      const digitCount = trimmed.startsWith("-") ? trimmed.length - 1 : trimmed.length;
      let detectedUnit = "ms";
      if (digitCount <= 10) {
        detectedUnit = "s";
      } else if (digitCount <= 14) {
        detectedUnit = "ms";
      } else {
        detectedUnit = "ns";
      }

      lastRoutedInput = trimmed;
      setPrecision(detectedUnit, { persist: false, adjustInputs: false });
      el.tsInput.value = trimmed;
      updateClearBtnVisibility();
      convertTsToDt();
      return;
    }

    const parsed = parseDateTimeString(trimmed);
    if (parsed) {
      let detectedUnit = "s";
      if (parsed.fracLen >= 4) {
        detectedUnit = "ns";
      } else if (parsed.fracLen >= 1) {
        detectedUnit = "ms";
      } else {
        detectedUnit = "s";
      }

      lastRoutedInput = trimmed;
      setPrecision(detectedUnit, { persist: false, adjustInputs: false });
      el.dtInput.value = trimmed;
      updateClearBtnVisibility();
      convertDtToTs();
    }
  }

  // =========================================================================
  // Custom Fluent Date & Time Picker Popover
  // =========================================================================

  function buildTimeWheels() {
    const buildCol = (container, count, field) => {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < count; i += 1) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "time-item";
        btn.role = "option";
        btn.dataset.value = String(i);
        btn.textContent = pad2(i);
        btn.addEventListener("click", () => {
          state.pickerDraft[field] = i;
          syncTimeWheelSelection(false);
        });
        frag.appendChild(btn);
      }
      container.innerHTML = "";
      container.appendChild(frag);
    };

    buildCol(el.hourWheel, 24, "hour");
    buildCol(el.minuteWheel, 60, "minute");
    buildCol(el.secondWheel, 60, "second");
  }

  function renderCalendarGrid() {
    const { viewYear, viewMonth, year, month, day } = state.pickerDraft;
    el.calHeaderLabel.textContent = `${viewYear}年 ${pad2(viewMonth)}月`;

    const today = getZonedParts(new Date(), state.timeZone);
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
    const prevMonthDays = new Date(Date.UTC(viewYear, viewMonth - 1, 0)).getUTCDate();

    const frag = document.createDocumentFragment();

    for (let i = firstWeekday - 1; i >= 0; i -= 1) {
      const d = prevMonthDays - i;
      const py = viewMonth === 1 ? viewYear - 1 : viewYear;
      const pm = viewMonth === 1 ? 12 : viewMonth - 1;
      frag.appendChild(createDayCell(py, pm, d, true, today, year, month, day));
    }

    for (let d = 1; d <= daysInMonth; d += 1) {
      frag.appendChild(createDayCell(viewYear, viewMonth, d, false, today, year, month, day));
    }

    const totalCells = firstWeekday + daysInMonth;
    const trailing = totalCells <= 35 ? 35 - totalCells : 42 - totalCells;
    for (let d = 1; d <= trailing; d += 1) {
      const ny = viewMonth === 12 ? viewYear + 1 : viewYear;
      const nm = viewMonth === 12 ? 1 : viewMonth + 1;
      frag.appendChild(createDayCell(ny, nm, d, true, today, year, month, day));
    }

    el.calendarGrid.innerHTML = "";
    el.calendarGrid.appendChild(frag);
  }

  function createDayCell(y, m, d, isOutside, today, selY, selM, selD) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cal-day-btn";
    btn.textContent = String(d);
    if (isOutside) btn.classList.add("is-outside");
    if (y === today.year && m === today.month && d === today.day) {
      btn.classList.add("is-today");
    }
    if (y === selY && m === selM && d === selD) {
      btn.classList.add("is-selected");
      btn.setAttribute("aria-selected", "true");
    }
    btn.addEventListener("click", () => {
      state.pickerDraft.year = y;
      state.pickerDraft.month = m;
      state.pickerDraft.day = d;
      state.pickerDraft.viewYear = y;
      state.pickerDraft.viewMonth = m;
      renderCalendarGrid();
    });
    return btn;
  }

  function syncTimeWheelSelection(scrollIntoView = true) {
    const syncCol = (container, selectedVal) => {
      const items = container.querySelectorAll(".time-item");
      let activeBtn = null;
      items.forEach((btn) => {
        const isSel = Number(btn.dataset.value) === selectedVal;
        btn.classList.toggle("is-selected", isSel);
        btn.setAttribute("aria-selected", isSel ? "true" : "false");
        if (isSel) activeBtn = btn;
      });
      if (scrollIntoView && activeBtn) {
        const targetTop =
          activeBtn.offsetTop - container.clientHeight / 2 + activeBtn.clientHeight / 2;
        container.scrollTop = Math.max(0, targetTop);
      }
    };

    syncCol(el.hourWheel, state.pickerDraft.hour);
    syncCol(el.minuteWheel, state.pickerDraft.minute);
    syncCol(el.secondWheel, state.pickerDraft.second);
  }

  function syncPickerSubsecondField() {
    if (state.unit === "s") {
      el.pickerSubsecondRow.hidden = true;
      return;
    }

    el.pickerSubsecondRow.hidden = false;
    if (state.unit === "ms") {
      el.pickerSubsecondLabel.textContent = "毫秒 (000–999，留空为 0)";
      el.pickerSubsecondInput.placeholder = "000";
      el.pickerSubsecondInput.maxLength = 3;
    } else {
      el.pickerSubsecondLabel.textContent = "纳秒 (9 位，留空为 0)";
      el.pickerSubsecondInput.placeholder = "000000000";
      el.pickerSubsecondInput.maxLength = 9;
    }
  }

  function loadDraftFromInputOrNow() {
    const parsed = parseDateTimeString(el.dtInput.value);
    if (parsed) {
      let displayParts = parsed;
      if (parsed.offsetMinutes !== null) {
        const sec = wallClockToEpochSec(parsed, state.timeZone);
        displayParts = getZonedParts(new Date(Number(sec) * 1000), state.timeZone);
      }
      state.pickerDraft.year = displayParts.year;
      state.pickerDraft.month = displayParts.month;
      state.pickerDraft.day = displayParts.day;
      state.pickerDraft.hour = displayParts.hour;
      state.pickerDraft.minute = displayParts.minute;
      state.pickerDraft.second = displayParts.second;
      state.pickerDraft.viewYear = displayParts.year;
      state.pickerDraft.viewMonth = displayParts.month;

      if (state.unit === "ms") {
        const msVal = Number(floorDiv(parsed.subNano, NS_PER_MS));
        state.pickerDraft.subStr = parsed.fracLen > 0 ? String(msVal).padStart(3, "0") : "";
      } else if (state.unit === "ns") {
        state.pickerDraft.subStr =
          parsed.fracLen > 0 ? String(parsed.subNano).padStart(9, "0") : "";
      } else {
        state.pickerDraft.subStr = "";
      }
      return;
    }

    loadDraftFromNow();
  }

  function loadDraftFromNow() {
    const nowNano = getNowNanoBigInt();
    const { epochSec, subNano } = timestampBigIntToParts(
      nanoToUnitBigInt(nowNano, state.unit),
      state.unit
    );
    const zoned = getZonedParts(new Date(Number(epochSec) * 1000), state.timeZone);
    state.pickerDraft.year = zoned.year;
    state.pickerDraft.month = zoned.month;
    state.pickerDraft.day = zoned.day;
    state.pickerDraft.hour = zoned.hour;
    state.pickerDraft.minute = zoned.minute;
    state.pickerDraft.second = zoned.second;
    state.pickerDraft.viewYear = zoned.year;
    state.pickerDraft.viewMonth = zoned.month;

    if (state.unit === "ms") {
      state.pickerDraft.subStr = String(floorDiv(subNano, NS_PER_MS)).padStart(3, "0");
    } else if (state.unit === "ns") {
      state.pickerDraft.subStr = String(subNano).padStart(9, "0");
    } else {
      state.pickerDraft.subStr = "";
    }
  }

  function applyPickerDraftToInput() {
    const d = state.pickerDraft;
    const rawSub = el.pickerSubsecondInput.value.replace(/\D/g, "");
    let subNano = 0n;

    if (state.unit === "ms") {
      const msDigits = rawSub ? rawSub.slice(0, 3) : "0";
      const msNum = Math.min(999, Number(msDigits) || 0);
      subNano = BigInt(msNum) * NS_PER_MS;
    } else if (state.unit === "ns") {
      const nsDigits = rawSub ? rawSub.slice(0, 9) : "0";
      subNano = BigInt(nsDigits || "0");
    }

    const formatted = formatDateTimeFromParts(d, subNano, state.unit);
    el.dtInput.value = formatted;
    updateClearBtnVisibility();
    convertDtToTs();
  }

  function positionPopover() {
    if (!state.pickerOpen) return;
    const anchorRect = el.dtInputBox.getBoundingClientRect();
    const pop = el.pickerPopover;
    const margin = 10;
    const gap = 6;

    const popRect = pop.getBoundingClientRect();
    const popW = popRect.width || 444;
    const popH = popRect.height || 340;

    const spaceBelow = window.innerHeight - anchorRect.bottom - margin;
    const spaceAbove = anchorRect.top - margin;

    let top;
    if (spaceBelow >= popH + gap || spaceBelow >= spaceAbove) {
      top = Math.min(anchorRect.bottom + gap, window.innerHeight - popH - margin);
    } else {
      top = Math.max(margin, anchorRect.top - popH - gap);
    }

    let left = anchorRect.left;
    if (left + popW > window.innerWidth - margin) {
      left = window.innerWidth - popW - margin;
    }
    if (left < margin) {
      left = margin;
    }

    pop.style.top = `${Math.round(top)}px`;
    pop.style.left = `${Math.round(left)}px`;
  }

  function openPicker() {
    if (state.tzOpen) closeTimeZoneDropdown();
    loadDraftFromInputOrNow();
    syncPickerSubsecondField();
    el.pickerSubsecondInput.value = state.pickerDraft.subStr;
    renderCalendarGrid();

    state.pickerOpen = true;
    el.pickerPopover.hidden = false;
    el.dtPickerTrigger.setAttribute("aria-expanded", "true");

    requestAnimationFrame(() => {
      positionPopover();
      syncTimeWheelSelection(true);
    });
  }

  function closePicker() {
    if (!state.pickerOpen) return;
    state.pickerOpen = false;
    el.pickerPopover.hidden = true;
    el.dtPickerTrigger.setAttribute("aria-expanded", "false");
  }

  // =========================================================================
  // Event Binding
  // =========================================================================

  function bindEvents() {
    // Segmented precision control (manual switch persists preference)
    for (const btn of el.segButtons) {
      btn.addEventListener("click", () => {
        const unit = btn.dataset.unit;
        if (unit) {
          setPrecision(unit, { persist: true });
        }
      });
    }

    // Custom Fluent timezone combobox
    el.timezoneTrigger.addEventListener("click", (event) => {
      event.stopPropagation();
      if (state.tzOpen) {
        closeTimeZoneDropdown();
      } else {
        openTimeZoneDropdown();
      }
    });

    el.timezoneTrigger.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!state.tzOpen) {
          openTimeZoneDropdown();
          return;
        }
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const len = state.timezoneOptions.length;
        state.tzActiveIndex = (state.tzActiveIndex + delta + len) % len;
        syncTimeZoneActiveHighlight();
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (!state.tzOpen) {
          openTimeZoneDropdown();
        } else {
          const picked = state.timezoneOptions[state.tzActiveIndex];
          if (picked) selectTimeZone(picked.id);
          closeTimeZoneDropdown();
        }
      }
    });

    // Current Timestamp (bottom) actions
    el.togglePauseBtn.addEventListener("click", togglePause);
    el.fillAboveBtn.addEventListener("click", fillAboveFromNow);

    // Timestamp -> DateTime input & clear
    el.tsInput.addEventListener("input", () => {
      updateClearBtnVisibility();
      convertTsToDt();
    });

    el.clearTsBtn.addEventListener("click", () => {
      el.tsInput.value = "";
      updateClearBtnVisibility();
      convertTsToDt();
      el.tsInput.focus();
    });

    // DateTime -> Timestamp input & clear & picker trigger
    el.dtInput.addEventListener("input", () => {
      updateClearBtnVisibility();
      convertDtToTs();
    });

    el.clearDtBtn.addEventListener("click", () => {
      el.dtInput.value = "";
      updateClearBtnVisibility();
      convertDtToTs();
      el.dtInput.focus();
    });

    el.dtPickerTrigger.addEventListener("click", (event) => {
      event.stopPropagation();
      if (state.pickerOpen) {
        closePicker();
      } else {
        openPicker();
      }
    });

    // Calendar year/month navigation
    el.calPrevYearBtn.addEventListener("click", () => {
      state.pickerDraft.viewYear -= 1;
      renderCalendarGrid();
    });

    el.calNextYearBtn.addEventListener("click", () => {
      state.pickerDraft.viewYear += 1;
      renderCalendarGrid();
    });

    el.calPrevMonthBtn.addEventListener("click", () => {
      if (state.pickerDraft.viewMonth === 1) {
        state.pickerDraft.viewYear -= 1;
        state.pickerDraft.viewMonth = 12;
      } else {
        state.pickerDraft.viewMonth -= 1;
      }
      renderCalendarGrid();
    });

    el.calNextMonthBtn.addEventListener("click", () => {
      if (state.pickerDraft.viewMonth === 12) {
        state.pickerDraft.viewYear += 1;
        state.pickerDraft.viewMonth = 1;
      } else {
        state.pickerDraft.viewMonth += 1;
      }
      renderCalendarGrid();
    });

    // Subsecond numeric sanitization
    el.pickerSubsecondInput.addEventListener("input", () => {
      const maxLen = state.unit === "ms" ? 3 : 9;
      el.pickerSubsecondInput.value = el.pickerSubsecondInput.value
        .replace(/\D/g, "")
        .slice(0, maxLen);
    });

    el.pickerSubsecondInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        applyPickerDraftToInput();
        closePicker();
      }
    });

    // Picker footer actions
    el.pickerNowBtn.addEventListener("click", () => {
      loadDraftFromNow();
      el.pickerSubsecondInput.value = state.pickerDraft.subStr;
      renderCalendarGrid();
      syncTimeWheelSelection(true);
      applyPickerDraftToInput();
      closePicker();
    });

    el.pickerConfirmBtn.addEventListener("click", () => {
      applyPickerDraftToInput();
      closePicker();
    });

    // Close popovers on outside click
    document.addEventListener("mousedown", (event) => {
      if (
        state.tzOpen &&
        !el.timezonePopover.contains(event.target) &&
        !el.timezoneTrigger.contains(event.target)
      ) {
        closeTimeZoneDropdown();
      }
      if (
        state.pickerOpen &&
        !el.pickerPopover.contains(event.target) &&
        !el.dtPickerTrigger.contains(event.target)
      ) {
        closePicker();
      }
    });

    // Escape key: close open popover first, otherwise escape to Lukit host
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (state.tzOpen) {
        event.preventDefault();
        closeTimeZoneDropdown();
        el.timezoneTrigger.focus();
      } else if (state.pickerOpen) {
        event.preventDefault();
        closePicker();
        el.dtPickerTrigger.focus();
      } else if (isInLukitHost && lukit) {
        lukit.escape();
      }
    });

    // Reposition popovers on viewport resize/scroll
    window.addEventListener("resize", () => {
      positionTimeZonePopover();
      positionPopover();
    });
    window.addEventListener(
      "scroll",
      (event) => {
        if (
          event.target instanceof Node &&
          (el.timezonePopover.contains(event.target) ||
            el.pickerPopover.contains(event.target))
        ) {
          return;
        }
        positionTimeZonePopover();
        positionPopover();
      },
      true
    );

    // Click-to-copy boxes
    bindCopyBox(el.nowTimestampBox);
    bindCopyBox(el.nowDatetimeBox);
    bindCopyBox(el.tsToDtResultBox);
    bindCopyBox(el.dtToTsResultBox);

    // Host incoming Protocol v2 enter & input subscriptions
    if (lukit) {
      lukit.onEnter((ev) => {
        if (ev && ev.theme) {
          state.hostThemeControlled = true;
          applyThemeInfo(ev.theme);
        }
        if (ev && ev.input && typeof ev.input.value === "string" && ev.input.value.trim()) {
          routeHostInput(ev.input.value);
        } else if (
          ev &&
          ev.attachment &&
          ev.attachment.kind === "text" &&
          typeof ev.attachment.text === "string" &&
          ev.attachment.text.trim()
        ) {
          routeHostInput(ev.attachment.text);
        }
      });
      lukit.onInput((value, _meta) => {
        routeHostInput(value);
      });
    }
  }

  // =========================================================================
  // Initialization
  // =========================================================================

  async function init() {
    initThemeSync();
    buildTimeWheels();
    bindEvents();

    await loadPreferences();

    buildTimeZoneOptions();
    renderTimeZoneTrigger();
    updatePrecisionUI();
    updateClearBtnVisibility();
    startLiveClock();
    convertTsToDt();
    convertDtToTs();
  }

  init();
})();
