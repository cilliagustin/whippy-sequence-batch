/* global Papa, luxon */
const { DateTime } = luxon;

const state = {
  step: 1,
  step3Phase: "name", // name | phone | final

  apiKey: "",
  timezoneLabel: "",
  timezoneIana: "",

  headers: [],
  dataRows: [],
  previewRows: [],

  sequenceId: "",
  sequences: [],

  name: {
    mode: "full", // full | first_last | last_first | none
    selectedCols: []
  },
  phone: {
    mode: "full10", // full10 | area_plus_7
    selectedCols: []
  },

  normalized: [], // [{name, phoneE164, phonePretty, rowIndex}]
  invalid: [], // [{rowNumber, reason, raw}]

  channels: [],
  selectedFromPhone: "",

  batching: {
    batchSize: 50,
    intervalValue: 10,
    intervalUnit: "minutes",
    startAtLocal: ""
  },

  tzClockIntervalId: null
};

const el = (id) => document.getElementById(id);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setStep(step) {
  state.step = step;

  el("step1").style.display = step === 1 ? "" : "none";
  el("step2").style.display = step === 2 ? "" : "none";
  el("step3").style.display = step === 3 ? "" : "none";
  el("step4").style.display = step === 4 ? "" : "none";
  el("step5").style.display = step === 5 ? "" : "none";

  for (let i = 1; i <= 5; i++) {
    const nav = el(`stepNav${i}`);
    if (!nav) continue;
    nav.classList.toggle("active", i === step);
  }
}

function updateStats() {
  el("statRows").textContent = String(state.dataRows.length);
  el("statValid").textContent = String(state.normalized.length);
  el("statInvalid").textContent = String(state.invalid.length);
}

function digitsOnly(s) {
  return String(s ?? "").replace(/\D/g, "");
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function prettyPhone(e164) {
  const d = digitsOnly(e164);
  let ten = d;

  if (d.length === 11 && d.startsWith("1")) ten = d.slice(1);
  if (ten.length !== 10) return e164;

  const a = ten.slice(0, 3);
  const b = ten.slice(3, 6);
  const c = ten.slice(6);
  return `+1 (${a}) ${b}-${c}`;
}

function normalizePhoneFromCell(raw) {
  const d = digitsOnly(raw);
  if (!d) return { ok: false, reason: "Empty phone" };

  if (d.length === 10) return { ok: true, e164: `+1${d}` };
  if (d.length === 11 && d.startsWith("1")) return { ok: true, e164: `+${d}` };

  return { ok: false, reason: `Invalid length (${d.length})` };
}

function normalizePhoneAreaPlus7(areaRaw, restRaw) {
  const area = digitsOnly(areaRaw);
  const rest = digitsOnly(restRaw);

  const a = area.slice(-3);
  const r = rest.slice(-7);

  if (a.length !== 3) return { ok: false, reason: "Area code is not 3 digits" };
  if (r.length !== 7) return { ok: false, reason: "Prefix+line is not 7 digits" };

  return { ok: true, e164: `+1${a}${r}` };
}

function getNameLimit() {
  if (state.name.mode === "first_last") return 2;
  if (state.name.mode === "none") return 0;
  return 1;
}

function getPhoneLimit() {
  return state.phone.mode === "area_plus_7" ? 2 : 1;
}

function colName(i) {
  return state.headers[i] || `Column ${String.fromCharCode(65 + i)}`;
}

function selectedReadout(cols) {
  if (!cols.length) return "None";
  return cols.map((c) => colName(c)).join(", ");
}

function buildName(row) {
  if (state.name.mode === "none") return "";

  const cols = state.name.selectedCols;

  if (state.name.mode === "full") {
    const v = row[cols[0]] ?? "";
    return String(v).trim();
  }

  if (state.name.mode === "first_last") {
    const first = String(row[cols[0]] ?? "").trim();
    const last = String(row[cols[1]] ?? "").trim();
    return [first, last].filter(Boolean).join(" ").trim();
  }

  const raw = String(row[cols[0]] ?? "").trim();
  if (!raw) return "";

  if (raw.includes(",")) {
    const parts = raw.split(",");
    const last = String(parts[0] ?? "").trim();
    const first = String(parts.slice(1).join(",") ?? "").trim();
    return [first, last].filter(Boolean).join(" ").trim();
  }

  const tokens = raw.split(/\s+/).filter(Boolean);
  if (tokens.length === 2) {
    return `${tokens[1]} ${tokens[0]}`.trim();
  }
  if (tokens.length >= 3) {
    return `${tokens[1]} ${tokens[0]} ${tokens.slice(2).join(" ")}`.trim();
  }
  return raw;
}

function buildPhone(row) {
  const cols = state.phone.selectedCols;

  if (state.phone.mode === "full10") {
    const raw = row[cols[0]];
    return normalizePhoneFromCell(raw);
  }

  const areaRaw = row[cols[0]];
  const restRaw = row[cols[1]];
  return normalizePhoneAreaPlus7(areaRaw, restRaw);
}

function buildNormalized() {
  state.normalized = [];
  state.invalid = [];

  state.dataRows.forEach((row, idx) => {
    const phoneOut = buildPhone(row);
    const csvRowNumber = idx + 2;

    if (!phoneOut.ok) {
      state.invalid.push({
        rowNumber: csvRowNumber,
        reason: phoneOut.reason,
        raw:
          state.phone.mode === "full10"
            ? String(row[state.phone.selectedCols[0]] ?? "")
            : `${String(row[state.phone.selectedCols[0]] ?? "")} | ${String(row[state.phone.selectedCols[1]] ?? "")}`
      });
      return;
    }

    const name = buildName(row);
    const e164 = phoneOut.e164;

    state.normalized.push({
      rowIndex: idx,
      name,
      phoneE164: e164,
      phonePretty: prettyPhone(e164)
    });
  });

  updateStats();
}

function renderErrorReport() {
  const wrap = el("errorReportWrap");
  const tbody = el("errorTable").querySelector("tbody");
  tbody.innerHTML = "";

  if (state.invalid.length === 0) {
    wrap.style.display = "none";
    return;
  }

  wrap.style.display = "";
  el("errorSummary").textContent = `${state.invalid.length} row(s) skipped due to invalid phone formatting.`;

  const max = Math.min(state.invalid.length, 200);
  for (let i = 0; i < max; i++) {
    const r = state.invalid[i];
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(String(r.rowNumber))}</td>
      <td>${escapeHtml(String(r.reason))}</td>
      <td>${escapeHtml(String(r.raw))}</td>
    `;
    tbody.appendChild(tr);
  }

  if (state.invalid.length > max) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="3" class="text-muted small">Showing first ${max} invalid rows</td>`;
    tbody.appendChild(tr);
  }
}

function renderComputedPreview() {
  el("computedPreviewWrap").style.display = "";
  const tbody = el("computedPreviewTable").querySelector("tbody");
  tbody.innerHTML = "";

  const rows = state.normalized.slice(0, 20);
  for (const r of rows) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(r.name || "")}</td>
      <td>${escapeHtml(r.phonePretty || "")}</td>
    `;
    tbody.appendChild(tr);
  }

  renderErrorReport();
}

function renderLiveNamePreview() {
  const wrap = el("liveNamePreviewWrap");
  const tbody = el("liveNamePreviewTable").querySelector("tbody");

  if (state.step3Phase !== "name") {
    wrap.style.display = "none";
    return;
  }

  if (state.name.mode === "none") {
    wrap.style.display = "none";
    return;
  }

  const limit = getNameLimit();
  if (state.name.selectedCols.length !== limit) {
    wrap.style.display = "none";
    return;
  }

  wrap.style.display = "";
  tbody.innerHTML = "";

  const rows = state.previewRows.slice(0, 10);
  rows.forEach((row, idx) => {
    const csvRowNumber = idx + 2;

    let raw = "";
    if (state.name.mode === "full" || state.name.mode === "last_first") {
      raw = String(row[state.name.selectedCols[0]] ?? "");
    } else {
      const a = String(row[state.name.selectedCols[0]] ?? "");
      const b = String(row[state.name.selectedCols[1]] ?? "");
      raw = `${a} | ${b}`;
    }

    const transformed = buildName(row);

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${csvRowNumber}</td>
      <td>${escapeHtml(raw)}</td>
      <td>${escapeHtml(transformed)}</td>
    `;
    tbody.appendChild(tr);
  });
}

function renderLivePhonePreview() {
  const wrap = el("livePhonePreviewWrap");
  const tbody = el("livePhonePreviewTable").querySelector("tbody");

  if (state.step3Phase !== "phone") {
    wrap.style.display = "none";
    return;
  }

  const limit = getPhoneLimit();
  if (state.phone.selectedCols.length !== limit) {
    wrap.style.display = "none";
    return;
  }

  wrap.style.display = "";
  tbody.innerHTML = "";

  const rows = state.previewRows.slice(0, 10);
  rows.forEach((row, idx) => {
    const csvRowNumber = idx + 2;

    let raw = "";
    if (state.phone.mode === "full10") {
      raw = String(row[state.phone.selectedCols[0]] ?? "");
    } else {
      const a = String(row[state.phone.selectedCols[0]] ?? "");
      const b = String(row[state.phone.selectedCols[1]] ?? "");
      raw = `${a} | ${b}`;
    }

    const out = buildPhone(row);
    const formatted = out.ok ? prettyPhone(out.e164) : "";
    const status = out.ok ? "OK" : out.reason;

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${csvRowNumber}</td>
      <td>${escapeHtml(raw)}</td>
      <td>${escapeHtml(formatted)}</td>
      <td class="${out.ok ? "text-success" : "text-danger"}">${escapeHtml(status)}</td>
    `;
    tbody.appendChild(tr);
  });
}

function highlightClassFor(which, colIndex) {
  const selected = which === "name" ? state.name.selectedCols : state.phone.selectedCols;
  const idx = selected.indexOf(colIndex);
  if (idx < 0) return "";

  if (which === "name") return idx === 0 ? "hl-name-1" : "hl-name-2";
  return idx === 0 ? "hl-phone-1" : "hl-phone-2";
}

function renderPreviewTable() {
  const table = el("csvPreviewTable");
  const thead = table.querySelector("thead");
  const tbody = table.querySelector("tbody");
  thead.innerHTML = "";
  tbody.innerHTML = "";

  const trh = document.createElement("tr");
  state.headers.forEach((h, i) => {
    const th = document.createElement("th");
    th.className = `col-clickable ${highlightClassFor("name", i)} ${highlightClassFor("phone", i)}`.trim();
    th.dataset.col = String(i);
    th.textContent = h || `Column ${String.fromCharCode(65 + i)}`;
    trh.appendChild(th);
  });
  thead.appendChild(trh);

  const rows = state.previewRows;
  for (const row of rows) {
    const tr = document.createElement("tr");
    state.headers.forEach((_, i) => {
      const td = document.createElement("td");
      td.className = `col-clickable ${highlightClassFor("name", i)} ${highlightClassFor("phone", i)}`.trim();
      td.dataset.col = String(i);
      td.textContent = String(row[i] ?? "");
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }

  el("nameSelectedReadout").textContent = selectedReadout(state.name.selectedCols);
  el("phoneSelectedReadout").textContent = selectedReadout(state.phone.selectedCols);

  renderLiveNamePreview();
  renderLivePhonePreview();
}

function updateMappingButtons() {
  const nameLimit = getNameLimit();
  const nameOk = state.name.mode === "none" || state.name.selectedCols.length === nameLimit;
  el("nameMapNext").disabled = !nameOk;

  const phoneLimit = getPhoneLimit();
  const phoneOk = state.phone.selectedCols.length === phoneLimit;
  el("phoneMapNext").disabled = !phoneOk;

  el("step3Next").disabled = state.normalized.length < 1;
}

function setStep3Phase(phase) {
  state.step3Phase = phase;

  el("nameMapControls").style.display = phase === "name" ? "" : "none";
  el("phoneMapControls").style.display = phase === "phone" ? "" : "none";
  el("finalPreviewControls").style.display = phase === "final" ? "" : "none";

  el("computedPreviewWrap").style.display = phase === "final" ? "" : "none";

  if (phase !== "name") el("liveNamePreviewWrap").style.display = "none";
  if (phase !== "phone") el("livePhonePreviewWrap").style.display = "none";

  el("step3PhaseBadge").textContent = phase === "name" ? "Name" : phase === "phone" ? "Phone" : "Preview";
}

function toggleColumnSelection(which, colIndex) {
  const target = which === "name" ? state.name : state.phone;
  const limit = which === "name" ? getNameLimit() : getPhoneLimit();

  if (limit === 0) return;

  const existingIdx = target.selectedCols.indexOf(colIndex);
  if (existingIdx >= 0) {
    target.selectedCols.splice(existingIdx, 1);
  } else {
    target.selectedCols.push(colIndex);
    if (target.selectedCols.length > limit) {
      target.selectedCols = target.selectedCols.slice(-limit);
    }
  }

  renderPreviewTable();
  updateMappingButtons();
}

function updateStep1Button() {
  const hasCsv = state.dataRows.length > 0 && state.headers.length > 0;
  const hasKey = state.apiKey.trim().length > 0;
  const hasTz = state.timezoneIana.trim().length > 0;
  el("step1Submit").disabled = !(hasCsv && hasKey && hasTz);
}

function fillTimezoneSelect() {
  const tz = [
    { label: "(GMT-5:00) Eastern Time (New York)", iana: "America/New_York" },
    { label: "(GMT-5:00) Eastern Time (Detroit)", iana: "America/Detroit" },
    { label: "(GMT-5:00) Eastern Time (Indianapolis)", iana: "America/Indiana/Indianapolis" },
    { label: "(GMT-5:00) Eastern Time (Vincennes, IN)", iana: "America/Indiana/Vincennes" },
    { label: "(GMT-5:00) Eastern Time (Winamac, IN)", iana: "America/Indiana/Winamac" },
    { label: "(GMT-5:00) Eastern Time (Louisville)", iana: "America/Kentucky/Louisville" },
    { label: "(GMT-5:00) Eastern Time (Monticello, KY)", iana: "America/Kentucky/Monticello" },

    { label: "(GMT-6:00) Central Time (Chicago)", iana: "America/Chicago" },
    { label: "(GMT-6:00) Central Time (Knox, IN)", iana: "America/Indiana/Knox" },
    { label: "(GMT-6:00) Central Time (Tell City, IN)", iana: "America/Indiana/Tell_City" },
    { label: "(GMT-6:00) Central Time (Menominee)", iana: "America/Menominee" },
    { label: "(GMT-6:00) Central Time (Beulah, ND)", iana: "America/North_Dakota/Beulah" },
    { label: "(GMT-6:00) Central Time (Center, ND)", iana: "America/North_Dakota/Center" },
    { label: "(GMT-6:00) Central Time (New Salem, ND)", iana: "America/North_Dakota/New_Salem" },

    { label: "(GMT-7:00) Mountain Time (Denver)", iana: "America/Denver" },
    { label: "(GMT-7:00) Mountain Time (Boise)", iana: "America/Boise" },
    { label: "(GMT-7:00) Arizona (Phoenix)", iana: "America/Phoenix" },

    { label: "(GMT-8:00) Pacific Time (Los Angeles)", iana: "America/Los_Angeles" },
    { label: "(GMT-9:00) Alaska Time (Anchorage)", iana: "America/Anchorage" },
    { label: "(GMT-10:00) Hawaii-Aleutian Time (Adak)", iana: "America/Adak" },
    { label: "(GMT-10:00) Hawaii", iana: "Pacific/Honolulu" },

    { label: "(GMT-8:00) Pacific Time", iana: "America/Los_Angeles" },
    { label: "(GMT-7:00) Mountain Time", iana: "America/Denver" },
    { label: "(GMT-7:00) Arizona", iana: "America/Phoenix" },
    { label: "(GMT-6:00) Central Time", iana: "America/Chicago" },
    { label: "(GMT-5:00) Eastern Time", iana: "America/New_York" },

    { label: "(GMT+0:00) UTC", iana: "UTC" },
    { label: "(GMT+0:00) Edinburgh, London", iana: "Europe/London" },
    { label: "(GMT+0:00) Dublin", iana: "Europe/Dublin" },
    { label: "(GMT+0:00) Lisbon", iana: "Europe/Lisbon" },
    { label: "(GMT+2:00) Helsinki, Kiev, Riga, Sofia, Tallinn, Vilnius", iana: "Europe/Helsinki" }
  ];

  const select = el("timezoneSelect");
  tz.forEach((t) => {
    const opt = document.createElement("option");
    opt.value = t.iana;
    opt.textContent = t.label;
    opt.dataset.label = t.label;
    select.appendChild(opt);
  });
}

function startTimezoneClock() {
  const wrap = el("tzClockWrap");

  if (state.tzClockIntervalId) {
    clearInterval(state.tzClockIntervalId);
    state.tzClockIntervalId = null;
  }

  if (!state.timezoneIana) {
    wrap.style.display = "none";
    return;
  }

  wrap.style.display = "";
  el("tzClockLabel").textContent = state.timezoneLabel;

  const tick = () => {
    if (!state.timezoneIana) return;
    const now = DateTime.now().setZone(state.timezoneIana);
    el("tzClockValue").textContent = now.toFormat("yyyy-LL-dd HH:mm:ss");
    validateScheduleInputs();
  };

  tick();
  state.tzClockIntervalId = setInterval(tick, 1000);
}

async function parseCsvFile(file) {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      skipEmptyLines: true,
      complete: (results) => resolve(results),
      error: (err) => reject(err)
    });
  });
}

async function loadSequences() {
  const select = el("sequenceSelect");
  select.disabled = true;
  select.innerHTML = `<option value="">Loading...</option>`;
  el("sequenceHint").textContent = "";

  const res = await fetch(`/api/sequences?limit=50&offset=0`, {
    headers: { "X-WHIPPY-KEY": state.apiKey }
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    select.innerHTML = `<option value="">Failed to load</option>`;
    el("sequenceHint").textContent = data.error ? String(data.error) : `HTTP ${res.status}`;
    return;
  }

  const items = Array.isArray(data.data) ? data.data : [];
  state.sequences = items;

  select.innerHTML = `<option value="">Select a sequence</option>`;
  for (const s of items) {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = s.title || s.id;
    select.appendChild(opt);
  }

  select.disabled = false;
}

async function loadChannels() {
  const select = el("channelSelect");
  select.disabled = true;
  select.innerHTML = `<option value="">Loading...</option>`;
  el("channelHint").textContent = "";

  const res = await fetch(`/api/channels`, {
    headers: { "X-WHIPPY-KEY": state.apiKey }
  });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    select.innerHTML = `<option value="">Failed to load</option>`;
    el("channelHint").textContent = data.error ? String(data.error) : `HTTP ${res.status}`;
    return;
  }

  const items = Array.isArray(data.data) ? data.data : [];
  const phoneChannels = items.filter((c) => c && c.type === "phone" && c.phone);

  state.channels = phoneChannels;

  select.innerHTML = `<option value="">Select a phone channel</option>`;
  for (const c of phoneChannels) {
    const opt = document.createElement("option");
    opt.value = c.phone;
    opt.textContent = `${prettyPhone(c.phone)} | ${c.name || "Unnamed"}`;
    select.appendChild(opt);
  }

  select.disabled = false;
}

function validateScheduleInputs() {
  const startAt = el("startAt").value;
  const batchSize = Number(el("batchSize").value);
  const intervalValue = Number(el("intervalValue").value);
  const intervalUnit = el("intervalUnit").value;

  state.batching.batchSize = Number.isFinite(batchSize) ? batchSize : 0;
  state.batching.intervalValue = Number.isFinite(intervalValue) ? intervalValue : 0;
  state.batching.intervalUnit = intervalUnit;
  state.batching.startAtLocal = startAt;

  const hint = el("startAtHint");

  if (!state.timezoneIana) {
    hint.textContent = "Select a timezone in Step 1.";
    el("startUpload").disabled = true;
    return;
  }

  if (!startAt) {
    hint.textContent = "Pick a date and time in the selected timezone.";
    el("startUpload").disabled = true;
    return;
  }

  const dt = DateTime.fromISO(startAt, { zone: state.timezoneIana });
  if (!dt.isValid) {
    hint.textContent = "Invalid datetime.";
    el("startUpload").disabled = true;
    return;
  }

  const nowTz = DateTime.now().setZone(state.timezoneIana);
  if (dt < nowTz) {
    hint.textContent = `Start time must be now or later in ${state.timezoneLabel}.`;
    el("startUpload").disabled = true;
    return;
  }

  if (!state.selectedFromPhone) {
    hint.textContent = "Select a sending number.";
    el("startUpload").disabled = true;
    return;
  }

  if (state.normalized.length < 1) {
    hint.textContent = "No valid contacts.";
    el("startUpload").disabled = true;
    return;
  }

  if (state.batching.batchSize < 1) {
    hint.textContent = "Batch size must be at least 1.";
    el("startUpload").disabled = true;
    return;
  }

  if (state.batching.intervalValue < 1) {
    hint.textContent = "Interval must be at least 1.";
    el("startUpload").disabled = true;
    return;
  }

  hint.textContent = `Start is ${dt.toFormat("yyyy-LL-dd HH:mm")} (${state.timezoneLabel}).`;
  el("startUpload").disabled = false;
}

function buildBatches() {
  const size = state.batching.batchSize;
  const batches = [];
  for (let i = 0; i < state.normalized.length; i += size) {
    batches.push(state.normalized.slice(i, i + size));
  }
  return batches;
}

function addLogLine(text, variant = "light") {
  const li = document.createElement("li");
  li.className = `list-group-item list-group-item-${variant} small`;
  li.textContent = text;
  el("uploadLog").appendChild(li);
  li.scrollIntoView({ block: "end" });
}

async function postBatch(sequenceId, payload, attempt = 1) {
  const res = await fetch(`/api/sequences/${encodeURIComponent(sequenceId)}/contacts`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-WHIPPY-KEY": state.apiKey
    },
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));

  if (res.status === 429 && attempt <= 5) {
    const waitMs = Math.min(60000, 3000 * Math.pow(2, attempt - 1));
    addLogLine(`Rate limited (429). Waiting ${Math.round(waitMs / 1000)}s then retrying (attempt ${attempt}/5)...`, "warning");
    await sleep(waitMs);
    return postBatch(sequenceId, payload, attempt + 1);
  }

  return { ok: res.ok, status: res.status, data };
}

async function startUpload() {
  setStep(5);
  el("uploadLog").innerHTML = "";
  el("uploadSummary").textContent = "";

  const batches = buildBatches();
  const dt0 = DateTime.fromISO(state.batching.startAtLocal, { zone: state.timezoneIana });
  const unit = state.batching.intervalUnit;
  const stepVal = state.batching.intervalValue;

  el("uploadSummary").textContent = `Batches: ${batches.length}. Total valid contacts: ${state.normalized.length}.`;

  const THROTTLE_MS_BETWEEN_BATCHES = 5000;

  for (let i = 0; i < batches.length; i++) {
    if (i > 0) await sleep(THROTTLE_MS_BETWEEN_BATCHES);

    const dt = dt0.plus({ [unit]: stepVal * i });
    const scheduleAtUtc = dt.toUTC().toISO({ suppressMilliseconds: true });

    const to = batches[i].map((c) => {
      const item = { phone: c.phoneE164 };
      if (c.name && c.name.trim().length > 0) item.name = c.name.trim();
      return item;
    });

    const payload = {
      from: state.selectedFromPhone,
      schedule_at: scheduleAtUtc,
      to
    };

    addLogLine(`Sending batch ${i + 1}/${batches.length} (schedule_at: ${scheduleAtUtc}) ...`, "light");
    const out = await postBatch(state.sequenceId, payload);

    if (out.ok) {
      addLogLine(`Batch ${i + 1} accepted (HTTP ${out.status}).`, "success");
    } else {
      const msg =
        out.data && (out.data.error || out.data.message || out.data.raw)
          ? String(out.data.error || out.data.message || out.data.raw)
          : "Unknown error";
      addLogLine(`Batch ${i + 1} failed (HTTP ${out.status}): ${msg}`, "danger");
      addLogLine("Stopping upload because a batch failed.", "warning");
      break;
    }
  }
}

function resetAll() {
  state.step = 1;
  state.step3Phase = "name";

  state.apiKey = "";
  state.timezoneLabel = "";
  state.timezoneIana = "";

  state.headers = [];
  state.dataRows = [];
  state.previewRows = [];

  state.sequenceId = "";
  state.sequences = [];

  state.name = { mode: "full", selectedCols: [] };
  state.phone = { mode: "full10", selectedCols: [] };

  state.normalized = [];
  state.invalid = [];

  state.channels = [];
  state.selectedFromPhone = "";

  el("csvFile").value = "";
  el("apiKey").value = "";
  el("timezoneSelect").value = "";

  el("sequenceSelect").innerHTML = `<option value="">Loading...</option>`;
  el("channelSelect").innerHTML = `<option value="">Loading...</option>`;

  el("step1Submit").disabled = true;
  el("step2Next").disabled = true;
  el("nameMapNext").disabled = true;
  el("phoneMapNext").disabled = true;
  el("step3Next").disabled = true;
  el("startUpload").disabled = true;

  el("tzClockWrap").style.display = "none";

  el("computedPreviewWrap").style.display = "none";
  el("liveNamePreviewWrap").style.display = "none";
  el("livePhonePreviewWrap").style.display = "none";

  if (state.tzClockIntervalId) {
    clearInterval(state.tzClockIntervalId);
    state.tzClockIntervalId = null;
  }

  updateStats();
  setStep(1);
}

function wireEvents() {
  fillTimezoneSelect();

  el("csvFile").addEventListener("change", async (e) => {
    try {
      const file = e.target.files?.[0];
      if (!file) return;

      const parsed = await parseCsvFile(file);
      const rows = Array.isArray(parsed.data) ? parsed.data : [];

      if (rows.length < 2) {
        state.headers = [];
        state.dataRows = [];
        state.previewRows = [];
        alert("CSV must include a header row and at least 1 data row.");
        updateStep1Button();
        return;
      }

      if (rows.length - 1 > 4000) {
        state.headers = [];
        state.dataRows = [];
        state.previewRows = [];
        alert("CSV has more than 4000 data rows. Please upload 4000 or fewer.");
        updateStep1Button();
        return;
      }

      const headerRow = rows[0].map((v) => String(v ?? "").trim());
      const maxCols = Math.max(...rows.map((r) => r.length));
      const headers = [];
      for (let i = 0; i < maxCols; i++) {
        headers.push(headerRow[i] || `Column ${String.fromCharCode(65 + i)}`);
      }

      const dataRows = rows.slice(1).map((r) => {
        const out = [];
        for (let i = 0; i < maxCols; i++) out.push(r[i] ?? "");
        return out;
      });

      state.headers = headers;
      state.dataRows = dataRows;
      state.previewRows = dataRows.slice(0, 20);

      state.name.selectedCols = [];
      state.phone.selectedCols = [];
      state.normalized = [];
      state.invalid = [];

      renderPreviewTable();
      updateStats();
      updateStep1Button();
    } catch (err) {
      alert(`Failed to parse CSV: ${String(err)}`);
    }
  });

  el("apiKey").addEventListener("input", (e) => {
    state.apiKey = e.target.value || "";
    updateStep1Button();
  });

  el("timezoneSelect").addEventListener("change", (e) => {
    const iana = e.target.value || "";
    state.timezoneIana = iana;

    const opt = e.target.selectedOptions?.[0];
    state.timezoneLabel = opt?.dataset?.label || opt?.textContent || "";

    updateStep1Button();
    startTimezoneClock();
  });

  el("step1Submit").addEventListener("click", async () => {
    setStep(2);
    await loadSequences();
  });

  el("backTo1").addEventListener("click", () => setStep(1));

  el("sequenceSelect").addEventListener("change", (e) => {
    state.sequenceId = e.target.value || "";
    el("step2Next").disabled = !state.sequenceId;
  });

  el("step2Next").addEventListener("click", () => {
    setStep(3);
    setStep3Phase("name");

    state.name.selectedCols = [];
    state.phone.selectedCols = [];
    state.name.mode = "full";
    state.phone.mode = "full10";

    el("nameMode").value = "full";
    el("phoneMode").value = "full10";
    el("noName").checked = false;
    el("nameMode").disabled = false;

    renderPreviewTable();
    updateMappingButtons();
  });

  el("backTo2").addEventListener("click", () => setStep(2));

  el("csvPreviewTable").addEventListener("click", (e) => {
    const cell = e.target.closest("[data-col]");
    if (!cell) return;

    const col = Number(cell.dataset.col);
    if (!Number.isFinite(col)) return;

    if (state.step3Phase === "name") toggleColumnSelection("name", col);
    if (state.step3Phase === "phone") toggleColumnSelection("phone", col);
  });

  el("nameMode").addEventListener("change", (e) => {
    state.name.mode = e.target.value;
    state.name.selectedCols = [];
    renderPreviewTable();
    updateMappingButtons();
  });

  el("noName").addEventListener("change", (e) => {
    if (e.target.checked) {
      state.name.mode = "none";
      state.name.selectedCols = [];
      el("nameMode").disabled = true;
    } else {
      state.name.mode = el("nameMode").value;
      el("nameMode").disabled = false;
    }
    renderPreviewTable();
    updateMappingButtons();
  });

  el("nameMapNext").addEventListener("click", () => {
    setStep3Phase("phone");
    renderPreviewTable();
    updateMappingButtons();
  });

  el("phoneMode").addEventListener("change", (e) => {
    state.phone.mode = e.target.value;
    state.phone.selectedCols = [];
    renderPreviewTable();
    updateMappingButtons();
  });

  el("phoneMapNext").addEventListener("click", () => {
    buildNormalized();
    renderComputedPreview();
    setStep3Phase("final");
    updateMappingButtons();
  });

  el("backToPhone").addEventListener("click", () => {
    setStep3Phase("phone");
    el("computedPreviewWrap").style.display = "none";
    renderPreviewTable();
    updateMappingButtons();
  });

  el("step3Next").addEventListener("click", async () => {
    setStep(4);
    await loadChannels();

    if (state.timezoneIana) {
      const suggested = DateTime.now().setZone(state.timezoneIana).plus({ minutes: 5 });
      el("startAt").value = suggested.toFormat("yyyy-LL-dd'T'HH:mm");
    }

    validateScheduleInputs();
  });

  el("backTo3").addEventListener("click", () => setStep(3));

  el("channelSelect").addEventListener("change", (e) => {
    state.selectedFromPhone = e.target.value || "";
    validateScheduleInputs();
  });

  el("batchSize").addEventListener("input", validateScheduleInputs);
  el("intervalValue").addEventListener("input", validateScheduleInputs);
  el("intervalUnit").addEventListener("change", validateScheduleInputs);
  el("startAt").addEventListener("input", validateScheduleInputs);

  el("startUpload").addEventListener("click", startUpload);

  el("backTo4").addEventListener("click", () => setStep(4));
  el("resetAll").addEventListener("click", resetAll);
}

(function init() {
  wireEvents();
  setStep(1);
  updateStats();
})();
