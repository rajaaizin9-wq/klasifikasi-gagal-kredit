/*
 * KreditGuard — antarmuka statis.
 *
 * Semua inferensi berjalan di browser dengan ONNX Runtime Web. Permintaan
 * jaringan hanya untuk artifact model, runtime ONNX dari CDN, dan kurs TWD/IDR.
 */

import { CONFIG } from "./config.js";
import {
  BILL_FIELD_SET,
  EDUCATION_LABELS,
  FEATURE_LABELS,
  FEATURE_ORDER,
  MARRIAGE_LABELS,
  MONEY_FIELDS,
  PAY_LABELS,
  SEX_LABELS,
  THRESHOLD,
  validatePayload,
} from "./contract.js";
import { Predictor } from "./inference.js";
import {
  RateService,
  convertIdrToTwd,
  convertTwdToIdr,
  isRateFresh,
  isRateUsable,
  parseAmountInput,
} from "./fx.js";
import { HistoryStore, createHistoryId } from "./history.js";

const predictor = new Predictor(CONFIG);
const rateService = new RateService({
  url: CONFIG.FX_API_URL,
  maxAgeHours: CONFIG.FX_MAX_AGE_HOURS,
  cacheTtlSeconds: CONFIG.FX_CACHE_TTL_SECONDS,
  timeoutMs: CONFIG.FX_TIMEOUT_MS,
});
const historyStore = new HistoryStore({ limit: CONFIG.HISTORY_LIMIT });

const VIEW_META = {
  dashboard: { eyebrow: "Ringkasan model", title: "Dashboard", doc: "Dashboard" },
  predict: { eyebrow: "Analisis kredit", title: "Klasifikasi Risiko", doc: "Klasifikasi Risiko" },
  history: { eyebrow: "Audit klasifikasi", title: "Riwayat Klasifikasi", doc: "Riwayat Klasifikasi" },
};

const state = {
  view: "dashboard",
  rate: null,
  meta: null,
  models: [],
  modelId: null,
  modelState: "idle",
  modelError: null,
  history: { page: 0, pageSize: 15, total: 0, items: [] },
  submitting: false,
  notifiedModelError: false,
  currency: "idr", // "idr" = Rupiah, "twd" = Taiwan (TWD)
};

const MODEL_STORAGE_KEY = "kreditguard.model.v1";
const CURRENCY_STORAGE_KEY = "kreditguard.currency.v1";

const el = {};
const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", init);

function init() {
  cacheElements();
  bindNavigation();
  bindMenu();
  bindMoneyInputs();
  bindForm();
  bindModelPicker();
  bindActions();

  setCurrency(readStoredCurrency(), { convertInputs: false });

  const initialView = VIEW_META[location.hash.replace("#", "")]
    ? location.hash.replace("#", "")
    : "dashboard";
  switchView(initialView, { updateHash: false });

  renderDashboard();
  setModelState("loading");

  loadModel();
  loadRate({ silent: true });

  window.setInterval(() => {
    if (!document.hidden) loadRate({ silent: true });
  }, 30 * 60 * 1000);
}

function cacheElements() {
  const ids = [
    "sidebar", "sidebarClose", "sidebarScrim", "sidebarApiDot", "sidebarApiLabel",
    "menuToggle", "pageEyebrow", "pageTitle", "apiStatus", "apiDot", "apiStatusText",
    "rateChip", "rateChipValue", "rateChipTime",
    "statTotal", "statClass0", "statClass1", "statModelState", "statModelLabel",
    "recentTableBody", "donutChart", "donutTotal", "legendClass0", "legendClass1",
    "sideRateValue", "sideRateUpdated", "sideRateFetched", "rateLiveBadge",
    "historyTableBody", "historyCount", "historyPageLabel", "prevPageButton",
    "nextPageButton", "predictionForm", "formError", "submitButton", "resetFormButton",
    "fillSafeExampleButton", "fillRiskExampleButton", "refreshRateButton",
    "formRateValue", "formRateUpdated", "formRateMicrocopy",
    "predictIntroText", "limitHint", "billLegendNote", "payLegendNote",
    "modelOptions", "modelPickerCount",
    "chartDialog", "chartCloseButton", "chartDialogImage", "chartDialogTitle",
    "chartDialogCaption", "resultModel",
    "resultPanel", "resultBadge", "resultTitle", "resultSubtitle", "resultClassCard",
    "resultClassLabel", "resultThreshold", "resultProb0", "resultProb1",
    "resultBar0", "resultBar1", "resultInterpretation", "resultTime", "resultRate",
    "resultId", "resultSaved", "resultInputSummary", "closeResultButton",
    "toastRegion",
  ];
  ids.forEach((id) => {
    el[id] = $(id);
  });
  el.views = Array.from(document.querySelectorAll("[data-view-panel]"));
  el.navLinks = Array.from(document.querySelectorAll(".nav-link[data-view]"));
}

/* ========================= Model ========================= */

async function loadModel() {
  setModelState("loading");
  try {
    const meta = await predictor.load();
    state.meta = meta;
    state.models = predictor.models;
    const stored = readStoredModelId();
    const fallback = meta.default_model || (state.models[0] && state.models[0].id);
    state.modelId = state.models.some((model) => model.id === stored)
      ? stored
      : fallback;
    state.modelError = null;
    renderModelOptions();
    setModelState("ready");
    if (!state.rate) loadRate({ silent: true });
  } catch (error) {
    state.models = [];
    state.modelId = null;
    state.modelError = error instanceof Error ? error.message : String(error);
    setModelState("error");
    if (!state.notifiedModelError) {
      showToast(state.modelError, "error", 9000);
      state.notifiedModelError = true;
    }
  }
}

function setModelState(kind) {
  state.modelState = kind;
  const meta = state.meta || {};

  if (kind === "ready") {
    setStatus("online", "Model siap");
    el.statModelState.textContent = "Siap";
    el.statModelLabel.textContent =
      `${state.models.length} model · threshold ` +
      `${formatNumber(THRESHOLD, 2, 2)}`;
    el.statModelState.title = `ONNX Runtime Web ${CONFIG.ORT_VERSION} · berjalan di browser`;
    return;
  }
  if (kind === "error") {
    setStatus("warning", "Model gagal dimuat");
    el.statModelState.textContent = "Gagal";
    el.statModelLabel.textContent = "Model ONNX tidak dapat dimuat";
    el.statModelState.title = state.modelError || "";
    return;
  }
  setStatus("loading", "Memuat model ONNX…");
  el.statModelState.textContent = "Memuat…";
  el.statModelLabel.textContent = "23 input → 29 fitur";
  el.statModelState.title = "Mengunduh dan memverifikasi artifact ONNX.";
}

/* ========================= Pemilih model ========================= */

function modelById(id) {
  return state.models.find((model) => model.id === id) || null;
}

function readStoredModelId() {
  try {
    return window.localStorage.getItem(MODEL_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredModelId(id) {
  try {
    window.localStorage.setItem(MODEL_STORAGE_KEY, id);
  } catch {
    /* mode privat / kuota penuh: pilihan tetap berlaku di sesi ini. */
  }
}

function defaultModelId() {
  return (state.meta && state.meta.default_model) || null;
}

function modelMetricItems(metrics) {
  if (!metrics) return [];
  const items = [
    ["Akurasi", metrics.accuracy],
    ["F1", metrics.f1_class_1],
    ["AUC", metrics.roc_auc],
  ];
  return items
    .filter(([, value]) => Number.isFinite(Number(value)))
    .map(([label, value]) => ({
      label,
      value: `${formatNumber(Number(value) * 100, 2, 2)}%`,
    }));
}

function renderModelOptions() {
  if (!el.modelOptions) return;
  el.modelOptions.replaceChildren();

  state.models.forEach((model) => {
    const option = document.createElement("div");
    option.className = "model-option";
    option.dataset.modelId = model.id;
    option.classList.toggle("is-selected", model.id === state.modelId);

    const input = document.createElement("input");
    input.type = "radio";
    input.className = "model-radio";
    input.name = "modelChoice";
    input.id = `model-${model.id}`;
    input.value = model.id;
    input.checked = model.id === state.modelId;

    const label = document.createElement("label");
    label.className = "model-option-main";
    label.htmlFor = input.id;

    const head = document.createElement("span");
    head.className = "model-option-head";
    const title = document.createElement("strong");
    title.textContent = model.label;
    head.appendChild(title);
    if (model.id === defaultModelId()) {
      const badge = document.createElement("span");
      badge.className = "model-badge";
      badge.textContent = "F1 tertinggi";
      head.appendChild(badge);
    }

    const detail = [model.architecture, model.params ? `${model.params} parameter` : null]
      .filter(Boolean)
      .join(" · ");
    const subtitle = document.createElement("span");
    subtitle.className = "model-option-arch";
    subtitle.textContent = detail || "Model BPNN";

    label.append(head, subtitle);

    const metrics = modelMetricItems(model.metrics);
    if (metrics.length) {
      const grid = document.createElement("span");
      grid.className = "model-option-metrics";
      metrics.forEach((metric) => {
        const stat = document.createElement("span");
        stat.className = "model-metric";
        const name = document.createElement("em");
        name.textContent = metric.label;
        const value = document.createElement("b");
        value.textContent = metric.value;
        stat.append(name, value);
        grid.appendChild(stat);
      });
      label.appendChild(grid);
    }

    option.append(input, label);

    if (model.lossChart) {
      const chart = document.createElement("button");
      chart.type = "button";
      chart.className = "model-chart-button";
      chart.dataset.chart = model.lossChart;
      chart.dataset.chartTitle = model.label;
      chart.textContent = "Lihat grafik loss";
      option.appendChild(chart);
    }

    el.modelOptions.appendChild(option);
  });

  updateActiveModel();
}

function updateActiveModel() {
  const model = modelById(state.modelId);
  if (el.modelPickerCount) {
    el.modelPickerCount.textContent = model
      ? `Model aktif: ${model.label}. Klasifikasi berikutnya memakai model ini.`
      : "Model belum tersedia.";
  }
  if (!el.modelOptions) return;
  el.modelOptions.querySelectorAll(".model-option").forEach((node) => {
    node.classList.toggle("is-selected", node.dataset.modelId === state.modelId);
  });
}

function bindModelPicker() {
  if (el.modelOptions) {
    el.modelOptions.addEventListener("change", (event) => {
      const input = event.target.closest('input[name="modelChoice"]');
      if (!input || input.value === state.modelId) return;
      state.modelId = input.value;
      writeStoredModelId(input.value);
      updateActiveModel();
      hideResult();
      const model = modelById(input.value);
      showToast(`Model ${model ? model.label : input.value} dipilih.`, "info", 2400);
    });

    el.modelOptions.addEventListener("click", (event) => {
      const chart = event.target.closest("[data-chart]");
      if (!chart) return;
      openChartDialog(chart.dataset.chart, chart.dataset.chartTitle);
    });
  }

  if (el.chartCloseButton) {
    el.chartCloseButton.addEventListener("click", () => el.chartDialog.close());
  }
  if (el.chartDialog) {
    el.chartDialog.addEventListener("click", (event) => {
      if (event.target === el.chartDialog) el.chartDialog.close();
    });
  }
}

function openChartDialog(path, title) {
  if (!path || !el.chartDialog) return;
  const modelTitle = title || "model";
  el.chartDialogImage.src = `${CONFIG.MODEL_BASE}/${path}`;
  el.chartDialogImage.alt = `Grafik loss ${modelTitle}`;
  el.chartDialogTitle.textContent = `Kurva pelatihan ${modelTitle}`;
  el.chartDialogCaption.textContent =
    "Loss pelatihan dan validasi per epoch, diambil langsung dari artifact penelitian.";
  if (typeof el.chartDialog.showModal === "function") {
    el.chartDialog.showModal();
  } else {
    el.chartDialog.setAttribute("open", "");
  }
}

function setStatus(mode, label) {
  const dot = el.apiDot;
  const sideDot = el.sidebarApiDot;
  [dot, sideDot].forEach((node) => {
    if (!node) return;
    node.classList.remove("is-loading", "is-offline");
    if (mode === "loading" || mode === "warning") node.classList.add("is-loading");
    if (mode === "offline") node.classList.add("is-offline");
  });
  if (el.apiStatusText) el.apiStatusText.textContent = label;
  if (el.sidebarApiLabel) el.sidebarApiLabel.textContent = label;
  if (el.apiStatus) {
    el.apiStatus.classList.toggle("offline", mode === "offline");
    el.apiStatus.title = label;
  }
}

/* ========================= Kurs ========================= */

async function loadRate({ silent = false, force = false } = {}) {
  try {
    const rate = await rateService.getRate({ force });
    state.rate = rate;
    renderRate(rate);
    return rate;
  } catch (error) {
    const fallback = state.rate;
    if (fallback && isRateUsable(fallback, { maxAgeHours: CONFIG.FX_MAX_AGE_HOURS })) {
      renderRate(fallback);
      if (!silent) {
        showToast(
          `${error.message} Memakai kurs terakhir yang masih valid.`,
          "info",
          7000
        );
      }
      return fallback;
    }
    state.rate = null;
    renderRateUnavailable();
    if (!silent) showToast(error.message, "error", 7000);
    return null;
  }
}

function renderRate(rate) {
  if (!rate) {
    renderRateUnavailable();
    return;
  }
  const rateText = `Rp ${formatNumber(rate.idr_per_twd, 2, 4)}`;
  el.rateChipValue.textContent = rateText;
  el.rateChipTime.textContent = shortDate(rate.updated_at);
  if (state.currency === "twd") {
    el.formRateValue.textContent = "Input langsung TWD (NT$)";
    el.formRateUpdated.textContent = `Referensi: 1 TWD = ${rateText}`;
  } else {
    el.formRateValue.textContent = `1 TWD = ${rateText}`;
    el.formRateUpdated.textContent = `Diperbarui ${formatDateTime(rate.updated_at)}`;
  }
  el.sideRateValue.textContent = rateText;
  el.sideRateUpdated.textContent = formatDateTime(rate.updated_at);
  el.sideRateFetched.textContent = formatDateTime(rate.fetched_at);

  const fresh = isRateFresh(rate, {
    cacheTtlSeconds: CONFIG.FX_CACHE_TTL_SECONDS,
    maxAgeHours: CONFIG.FX_MAX_AGE_HOURS,
  });
  const usable = isRateUsable(rate, { maxAgeHours: CONFIG.FX_MAX_AGE_HOURS });
  el.rateLiveBadge.textContent = fresh ? "Live" : usable ? "Cache" : "Kedaluwarsa";
  el.rateLiveBadge.classList.toggle("stale", !usable);
  el.rateLiveBadge.title = fresh
    ? "Kurs masih dalam periode cache dan belum melewati batas umur."
    : usable
      ? "Kurs terakhir masih dalam batas umur 48 jam; akan diperbarui saat jaringan tersedia."
      : "Kurs melewati batas umur 48 jam dan tidak dipakai.";
}

function renderRateUnavailable() {
  el.rateChipValue.textContent = "Tidak tersedia";
  el.rateChipTime.textContent = "";
  if (state.currency === "twd") {
    el.formRateValue.textContent = "Input langsung TWD (NT$)";
    el.formRateUpdated.textContent = "Kurs referensi offline; klasifikasi TWD tetap dapat dijalankan.";
  } else {
    el.formRateValue.textContent = "Kurs tidak tersedia";
    el.formRateUpdated.textContent = "Klasifikasi ditolak hingga kurs valid diperoleh.";
  }
  el.sideRateValue.textContent = "—";
  el.sideRateUpdated.textContent = "—";
  el.sideRateFetched.textContent = "—";
  el.rateLiveBadge.textContent = "Offline";
  el.rateLiveBadge.classList.add("stale");
}

/* ========================= Navigation ========================= */

function bindNavigation() {
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-view]");
    if (!trigger) return;
    event.preventDefault();
    switchView(trigger.dataset.view);
  });

  document.querySelectorAll("[data-view-link]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      switchView(link.dataset.viewLink);
    });
  });

  window.addEventListener("hashchange", () => {
    const view = location.hash.replace("#", "");
    if (VIEW_META[view] && view !== state.view) switchView(view, { updateHash: false });
  });
}

function switchView(view, { updateHash = true } = {}) {
  if (!VIEW_META[view]) view = "dashboard";
  state.view = view;

  el.views.forEach((panel) => {
    const active = panel.dataset.viewPanel === view;
    panel.hidden = !active;
    panel.classList.toggle("is-active", active);
  });

  el.navLinks.forEach((link) => {
    const active = link.dataset.view === view;
    link.classList.toggle("is-active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });

  el.pageEyebrow.textContent = VIEW_META[view].eyebrow;
  el.pageTitle.textContent = VIEW_META[view].title;
  document.title = `${VIEW_META[view].doc} · KreditGuard`;
  if (updateHash && location.hash !== `#${view}`) {
    window.history.replaceState(null, "", `#${view}`);
  }

  closeMenu();
  if (view === "history") loadHistory(state.history.page);
  if (view === "predict" && !state.rate) loadRate({ silent: true });
  if (view === "dashboard") renderDashboard();
  window.scrollTo({ top: 0, behavior: "auto" });
}

function bindMenu() {
  el.menuToggle.addEventListener("click", () => {
    if (el.sidebar.classList.contains("is-open")) closeMenu();
    else openMenu();
  });
  el.sidebarClose.addEventListener("click", closeMenu);
  el.sidebarScrim.addEventListener("click", closeMenu);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeMenu();
      if (!el.resultPanel.hidden) hideResult();
    }
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth > 980) closeMenu();
  });
}

function openMenu() {
  el.sidebar.classList.add("is-open");
  el.sidebarScrim.hidden = false;
  document.body.classList.add("menu-open");
  el.menuToggle.setAttribute("aria-expanded", "true");
  el.sidebarClose.focus();
}

function closeMenu() {
  if (!el.sidebar.classList.contains("is-open")) return;
  el.sidebar.classList.remove("is-open");
  el.sidebarScrim.hidden = true;
  document.body.classList.remove("menu-open");
  el.menuToggle.setAttribute("aria-expanded", "false");
}

/* ========================= Dashboard ========================= */

function renderDashboard() {
  const { total, class0, class1 } = historyStore.totals();
  el.statTotal.textContent = formatNumber(total, 0);
  el.statClass0.textContent = formatNumber(class0, 0);
  el.statClass1.textContent = formatNumber(class1, 0);
  el.donutTotal.textContent = formatNumber(total, 0);
  el.legendClass0.textContent = formatNumber(class0, 0);
  el.legendClass1.textContent = formatNumber(class1, 0);
  renderDonut(total, class0, class1);
  renderRecent(historyStore.list().slice(0, 5));
}

function renderDonut(total, class0) {
  if (!total) {
    el.donutChart.style.background = "conic-gradient(#e4e4e7 0 100%)";
    el.donutChart.setAttribute("aria-label", "Belum ada data klasifikasi");
    return;
  }
  const safeDeg = (class0 / total) * 360;
  el.donutChart.style.background =
    `conic-gradient(#16a34a 0deg ${safeDeg}deg, #dc2626 ${safeDeg}deg 360deg)`;
  el.donutChart.setAttribute(
    "aria-label",
    `${class0} klasifikasi tidak gagal bayar dan ${total - class0} klasifikasi gagal bayar dari ${total} total klasifikasi.`
  );
}

function renderRecent(items) {
  el.recentTableBody.replaceChildren();
  if (!Array.isArray(items) || items.length === 0) {
    el.recentTableBody.appendChild(
      placeholderRow("Belum ada klasifikasi. Mulai dengan membuat klasifikasi baru.", 5)
    );
    return;
  }
  items.forEach((item) => {
    const input = item.input || {};
    const tr = document.createElement("tr");
    tr.appendChild(cell(formatDateTime(item.predicted_at), "Waktu"));
    tr.appendChild(cell(formatAmount(input.LIMIT_BAL, item.input_currency || "idr"), "Limit", "mono"));
    tr.appendChild(cell(input.AGE == null ? "—" : `${input.AGE} th`, "Usia"));
    const resultCell = document.createElement("td");
    resultCell.dataset.label = "Hasil";
    resultCell.appendChild(resultPill(item.prediction));
    tr.appendChild(resultCell);
    tr.appendChild(cell(formatPercent(item.probability_class_1), "P(Class 1)", "mono"));
    el.recentTableBody.appendChild(tr);
  });
}

function loadHistory(page = 0) {
  state.history = {
    ...historyStore.page(page, state.history.pageSize),
  };
  renderHistory();
}

function renderHistory() {
  const { items, total, page, pageSize } = state.history;
  el.historyTableBody.replaceChildren();

  if (!items.length) {
    el.historyTableBody.appendChild(
      placeholderRow("Belum ada riwayat klasifikasi di browser ini.", 8)
    );
  } else {
    items.forEach((item) => {
      const input = item.input || {};
      const tr = document.createElement("tr");
      tr.appendChild(cell(formatDateTime(item.predicted_at), "Waktu"));
      tr.appendChild(cell(formatAmount(input.LIMIT_BAL, item.input_currency || "idr"), "Limit", "mono"));
      tr.appendChild(cell(input.AGE == null ? "—" : `${input.AGE} th`, "Usia"));
      const resultCell = document.createElement("td");
      resultCell.dataset.label = "Hasil";
      resultCell.appendChild(resultPill(item.prediction));
      tr.appendChild(resultCell);
      tr.appendChild(cell(modelLabel(item), "Model"));
      tr.appendChild(cell(formatPercent(item.probability_class_0), "P(Class 0)", "mono"));
      tr.appendChild(cell(formatPercent(item.probability_class_1), "P(Class 1)", "mono"));
      tr.appendChild(
        cell(
          item.exchange_rate && item.exchange_rate.idr_per_twd != null
            ? `Rp ${formatNumber(item.exchange_rate.idr_per_twd, 2, 4)}`
            : item.input_currency === "twd"
              ? "TWD langsung"
              : "—",
          "Kurs",
          "mono"
        )
      );
      el.historyTableBody.appendChild(tr);
    });
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = page + 1;
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  el.historyCount.textContent = total
    ? `Menampilkan ${formatNumber(from, 0)}–${formatNumber(to, 0)} dari ${formatNumber(total, 0)} klasifikasi`
    : "Total 0 klasifikasi";
  el.historyPageLabel.textContent = `Hal. ${current} / ${pages}`;
  el.prevPageButton.disabled = page <= 0;
  el.nextPageButton.disabled = page + 1 >= pages;
}

function placeholderRow(message, colspan) {
  const tr = document.createElement("tr");
  const td = document.createElement("td");
  td.colSpan = colspan;
  td.className = "table-placeholder";
  td.textContent = message;
  tr.appendChild(td);
  return tr;
}

function cell(text, label, className = "") {
  const td = document.createElement("td");
  if (label) td.dataset.label = label;
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

function resultPill(prediction) {
  const pill = document.createElement("span");
  const isRisk = Number(prediction) === 1;
  pill.className = `result-pill ${isRisk ? "risk" : "safe"}`;
  pill.textContent = isRisk ? "Class 1 · Gagal bayar" : "Class 0 · Tidak gagal";
  return pill;
}

function modelLabel(record) {
  const model = (record && record.model) || {};
  return model.label || model.id || "—";
}

/* ========================= Form ========================= */

function bindForm() {
  el.predictionForm.addEventListener("submit", handleSubmit);
  el.resetFormButton.addEventListener("click", () => {
    el.predictionForm.reset();
    clearCustomValidity();
    el.formError.hidden = true;
    el.formError.textContent = "";
    hideResult();
    showToast("Form dikosongkan.", "info", 2600);
  });
  el.fillSafeExampleButton.addEventListener("click", () => fillExample("safe"));
  el.fillRiskExampleButton.addEventListener("click", () => fillExample("risk"));
  el.closeResultButton.addEventListener("click", hideResult);
  el.refreshRateButton.addEventListener("click", async () => {
    const original = el.refreshRateButton.textContent;
    el.refreshRateButton.disabled = true;
    el.refreshRateButton.textContent = "Memuat…";
    const rate = await loadRate({ silent: false, force: true });
    el.refreshRateButton.disabled = false;
    el.refreshRateButton.textContent = original;
    if (rate) showToast("Kurs terbaru berhasil dimuat.", "success", 2600);
  });
  // Handle currency selector change
  document.querySelectorAll('input[name="currency"]').forEach((input) => {
    input.addEventListener("change", () => {
      if (!input.checked) return;
      setCurrency(input.value, { convertInputs: true });
      showToast(
        state.currency === "twd"
          ? "Mata uang input diubah ke Taiwan (TWD / NT$)."
          : "Mata uang input diubah ke Rupiah (IDR).",
        "info",
        2400
      );
    });
  });
}

function readStoredCurrency() {
  try {
    const stored = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    return stored === "twd" ? "twd" : "idr";
  } catch {
    return "idr";
  }
}

function writeStoredCurrency(currency) {
  try {
    window.localStorage.setItem(CURRENCY_STORAGE_KEY, currency);
  } catch {
    /* abaikan bila storage penuh / mode privat */
  }
}

function currencyPlaceholder(name, currency) {
  if (currency === "twd") {
    if (name === "LIMIT_BAL") return "10.000";
    if (name.startsWith("BILL_AMT")) return "2.000";
    if (name.startsWith("PAY_AMT")) return "600";
    return "0";
  }
  if (name === "LIMIT_BAL") return "5.000.000";
  if (name === "BILL_AMT1") return "1.000.000";
  if (name === "BILL_AMT2") return "950.000";
  if (name === "BILL_AMT3") return "900.000";
  if (name === "BILL_AMT4") return "850.000";
  if (name === "BILL_AMT5") return "800.000";
  if (name === "BILL_AMT6") return "750.000";
  return "300.000";
}

function setCurrency(nextCurrency, { convertInputs = true } = {}) {
  const previous = state.currency;
  const currency = nextCurrency === "twd" ? "twd" : "idr";
  state.currency = currency;
  writeStoredCurrency(currency);

  document.querySelectorAll('input[name="currency"]').forEach((radio) => {
    radio.checked = radio.value === currency;
  });

  const isTwd = currency === "twd";
  const prefixText = isTwd ? "NT$" : "Rp";
  const maxDigits = isTwd ? 2 : 0;
  const idrPerTwd = state.rate && Number(state.rate.idr_per_twd) > 0 ? Number(state.rate.idr_per_twd) : null;

  document.querySelectorAll("input[data-money]").forEach((input) => {
    const allowNegative = input.hasAttribute("data-allow-negative");
    const wrap = input.closest(".input-money");
    const prefix = wrap && wrap.querySelector(".input-prefix");
    if (prefix) prefix.textContent = prefixText;

    input.inputMode = isTwd ? "decimal" : "numeric";
    input.placeholder = currencyPlaceholder(input.name, currency);
    input.setCustomValidity("");

    if (convertInputs && previous !== currency && input.value.trim()) {
      const parsed = parseAmountInput(input.value, { currency: previous, allowNegative });
      if (parsed !== null) {
        if (idrPerTwd) {
          const converted = isTwd
            ? convertIdrToTwd(parsed, idrPerTwd)
            : convertTwdToIdr(parsed, idrPerTwd);
          input.value = formatNumber(converted, 0, maxDigits);
        } else {
          input.value = formatNumber(parsed, 0, maxDigits);
        }
      }
    }
  });

  if (el.predictIntroText) {
    el.predictIntroText.textContent = isTwd
      ? "Isi seluruh data nasabah. Nominal menggunakan Dolar Taiwan (TWD / NT$) dan langsung dipakai oleh model BPNN tanpa konversi kurs."
      : "Isi seluruh data nasabah. Nominal menggunakan Rupiah; konversi ke TWD dilakukan satu kali di browser dengan kurs terbaru yang tervalidasi.";
  }
  if (el.limitHint) {
    el.limitHint.textContent = isTwd
      ? "Nominal Dolar Taiwan (TWD / NT$), maks. 2 desimal."
      : "Nominal Rupiah, tanpa desimal.";
  }
  if (el.billLegendNote) {
    el.billLegendNote.textContent = isTwd
      ? "Nominal tagihan per bulan (TWD / NT$)"
      : "Nominal tagihan per bulan (Rupiah)";
  }
  if (el.payLegendNote) {
    el.payLegendNote.textContent = isTwd
      ? "Nominal pembayaran per bulan (TWD / NT$)"
      : "Nominal pembayaran per bulan (Rupiah)";
  }
  if (el.formRateMicrocopy) {
    el.formRateMicrocopy.textContent = isTwd
      ? "Nominal TWD langsung dimasukkan ke preprocessing model BPNN tanpa konversi kurs."
      : "Nominal dikonversi di browser dengan satu kurs yang sama untuk semua field pada satu klasifikasi.";
  }

  if (state.rate) renderRate(state.rate);
  else renderRateUnavailable();
}

function bindActions() {
  el.prevPageButton.addEventListener("click", () => {
    if (state.history.page > 0) loadHistory(state.history.page - 1);
  });
  el.nextPageButton.addEventListener("click", () => {
    const pages = Math.ceil(state.history.total / state.history.pageSize);
    if (state.history.page + 1 < pages) loadHistory(state.history.page + 1);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      loadRate({ silent: true });
      if (state.view === "dashboard") renderDashboard();
    }
  });
}

function bindMoneyInputs() {
  document.querySelectorAll("input[data-money]").forEach((input) => {
    const allowNegative = input.hasAttribute("data-allow-negative");
    input.addEventListener("focus", () => {
      const parsed = parseAmountInput(input.value, {
        currency: state.currency,
        allowNegative,
      });
      if (parsed !== null) {
        input.value = parsed < 0 ? `-${Math.abs(parsed)}` : String(parsed);
      }
    });
    input.addEventListener("blur", () => {
      const parsed = parseAmountInput(input.value, {
        currency: state.currency,
        allowNegative,
      });
      if (parsed !== null) {
        input.value = formatNumber(parsed, 0, state.currency === "twd" ? 2 : 0);
      }
    });
    input.addEventListener("input", () => input.setCustomValidity(""));
  });
}

function clearCustomValidity() {
  el.predictionForm.querySelectorAll("input, select").forEach((input) => {
    input.setCustomValidity("");
  });
}

function collectPayload() {
  clearCustomValidity();
  const payload = {};
  let firstInvalid = null;

  FEATURE_ORDER.forEach((name) => {
    const field = el.predictionForm.elements.namedItem(name);
    if (!field) {
      firstInvalid = firstInvalid || null;
      return;
    }
    if (MONEY_FIELDS.has(name)) {
      const parsed = parseAmountInput(field.value, {
        currency: state.currency,
        allowNegative: BILL_FIELD_SET.has(name),
      });
      if (parsed === null) {
        const currencyName = state.currency === "twd" ? "TWD" : "Rupiah";
        field.setCustomValidity(
          BILL_FIELD_SET.has(name)
            ? `Masukkan nominal ${currencyName} yang valid.`
            : state.currency === "twd"
              ? "Nominal TWD tidak boleh negatif."
              : "Nominal Rupiah harus bilangan bulat dan tidak negatif."
        );
        firstInvalid = firstInvalid || field;
      } else {
        payload[name] = parsed;
      }
    } else {
      const number = Number(field.value);
      if (!Number.isFinite(number)) {
        firstInvalid = firstInvalid || field;
      } else {
        payload[name] = number;
      }
    }
  });

  if (firstInvalid) {
    el.predictionForm.reportValidity();
    throw new Error("Periksa kembali field yang ditandai.");
  }

  const errors = validatePayload(payload);
  if (errors.length) {
    throw new Error(errors[0]);
  }
  return payload;
}

async function handleSubmit(event) {
  event.preventDefault();
  if (state.submitting) return;

  el.formError.hidden = true;
  el.formError.textContent = "";

  if (!el.predictionForm.checkValidity()) {
    el.predictionForm.reportValidity();
    return;
  }

  let payload;
  try {
    payload = collectPayload();
  } catch (error) {
    el.formError.textContent = error.message;
    el.formError.hidden = false;
    return;
  }

  setSubmitting(true);
  try {
    if (!predictor.ready) {
      throw new Error(
        state.modelError
          ? `Model ONNX belum siap: ${state.modelError}`
          : "Model ONNX masih dimuat. Tunggu sebentar lalu coba lagi."
      );
    }

    const inputCurrency = state.currency;
    let rate = state.rate;
    if (inputCurrency === "idr") {
      if (!rate || !isRateFresh(rate, {
        cacheTtlSeconds: CONFIG.FX_CACHE_TTL_SECONDS,
        maxAgeHours: CONFIG.FX_MAX_AGE_HOURS,
      })) {
        rate = await loadRate({ silent: true });
      }
      if (!rate) {
        throw new Error(
          "Kurs TWD-IDR tidak tersedia atau kedaluwarsa. Klasifikasi dihentikan."
        );
      }
    }

    const result = await predictor.predict(payload, rate, state.modelId, {
      currency: inputCurrency,
    });
    const predictedAt = new Date().toISOString();
    const record = {
      id: createHistoryId(),
      predicted_at: predictedAt,
      prediction: result.prediction,
      class_label:
        result.prediction === 1
          ? "Mengalami Gagal Bayar"
          : "Tidak Mengalami Gagal Bayar",
      probability_class_0: result.probability0,
      probability_class_1: result.probability1,
      threshold: THRESHOLD,
      input_currency: inputCurrency,
      input: payload,
      converted_amounts_twd: result.converted,
      exchange_rate: rate
        ? {
            base: rate.base,
            quote: rate.quote,
            idr_per_twd: rate.idr_per_twd,
            updated_at: rate.updated_at,
            fetched_at: rate.fetched_at,
            source: rate.source,
            provider: rate.provider,
          }
        : null,
      model: {
        id: result.model && result.model.id,
        label: result.model && result.model.label,
        file: result.model && result.model.file,
        version: (state.meta && state.meta.version) || "bpnn-onnx",
        runtime: "ONNX Runtime Web",
        transformed_features: result.transformed.length,
      },
    };

    const persistence = historyStore.add(record);
    record.persistence = persistence;

    renderResult(record);
    renderDashboard();
    state.history.page = 0;
    if (state.view === "history") loadHistory(0);
    el.resultPanel.hidden = false;
    el.resultPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    showToast("Klasifikasi berhasil dihitung di browser.", "success", 3000);
  } catch (error) {
    el.formError.textContent = error.message;
    el.formError.hidden = false;
    showToast(error.message, "error", 7000);
    el.formError.scrollIntoView({ behavior: "smooth", block: "center" });
  } finally {
    setSubmitting(false);
  }
}

function setSubmitting(loading) {
  state.submitting = loading;
  el.submitButton.disabled = loading;
  el.submitButton.classList.toggle("is-loading", loading);
  const label = el.submitButton.querySelector(".button-label");
  if (label) label.textContent = loading ? "Menghitung…" : "Klasifikasi Sekarang";
}

const EXAMPLE_PRESETS = {
  safe: {
    LIMIT_BAL: 20_000_000,
    SEX: "1",
    EDUCATION: "2",
    MARRIAGE: "2",
    AGE: "35",
    PAY_0: "-1",
    PAY_2: "-1",
    PAY_3: "-1",
    PAY_4: "-1",
    PAY_5: "-1",
    PAY_6: "-1",
    BILL_AMT1: 500_000,
    BILL_AMT2: 500_000,
    BILL_AMT3: 500_000,
    BILL_AMT4: 500_000,
    BILL_AMT5: 500_000,
    BILL_AMT6: 500_000,
    PAY_AMT1: 500_000,
    PAY_AMT2: 500_000,
    PAY_AMT3: 500_000,
    PAY_AMT4: 500_000,
    PAY_AMT5: 500_000,
    PAY_AMT6: 500_000,
  },
  risk: {
    LIMIT_BAL: 1_000_000,
    SEX: "2",
    EDUCATION: "3",
    MARRIAGE: "1",
    AGE: "29",
    PAY_0: "3",
    PAY_2: "2",
    PAY_3: "3",
    PAY_4: "2",
    PAY_5: "1",
    PAY_6: "0",
    BILL_AMT1: 1_200_000,
    BILL_AMT2: 1_200_000,
    BILL_AMT3: 1_200_000,
    BILL_AMT4: 1_200_000,
    BILL_AMT5: 1_200_000,
    BILL_AMT6: 1_200_000,
    PAY_AMT1: 0,
    PAY_AMT2: 0,
    PAY_AMT3: 0,
    PAY_AMT4: 0,
    PAY_AMT5: 0,
    PAY_AMT6: 0,
  },
};

const EXAMPLE_PRESETS_TWD = {
  safe: {
    LIMIT_BAL: 40_000,
    SEX: "1",
    EDUCATION: "2",
    MARRIAGE: "2",
    AGE: "35",
    PAY_0: "-1",
    PAY_2: "-1",
    PAY_3: "-1",
    PAY_4: "-1",
    PAY_5: "-1",
    PAY_6: "-1",
    BILL_AMT1: 1_000,
    BILL_AMT2: 1_000,
    BILL_AMT3: 1_000,
    BILL_AMT4: 1_000,
    BILL_AMT5: 1_000,
    BILL_AMT6: 1_000,
    PAY_AMT1: 1_000,
    PAY_AMT2: 1_000,
    PAY_AMT3: 1_000,
    PAY_AMT4: 1_000,
    PAY_AMT5: 1_000,
    PAY_AMT6: 1_000,
  },
  risk: {
    LIMIT_BAL: 2_000,
    SEX: "2",
    EDUCATION: "3",
    MARRIAGE: "1",
    AGE: "29",
    PAY_0: "3",
    PAY_2: "2",
    PAY_3: "3",
    PAY_4: "2",
    PAY_5: "1",
    PAY_6: "0",
    BILL_AMT1: 2_400,
    BILL_AMT2: 2_400,
    BILL_AMT3: 2_400,
    BILL_AMT4: 2_400,
    BILL_AMT5: 2_400,
    BILL_AMT6: 2_400,
    PAY_AMT1: 0,
    PAY_AMT2: 0,
    PAY_AMT3: 0,
    PAY_AMT4: 0,
    PAY_AMT5: 0,
    PAY_AMT6: 0,
  },
};

function fillExample(kind) {
  const presets = state.currency === "twd" ? EXAMPLE_PRESETS_TWD : EXAMPLE_PRESETS;
  const example = presets[kind];
  if (!example) return;
  const maxDigits = state.currency === "twd" ? 2 : 0;
  Object.entries(example).forEach(([name, value]) => {
    const field = el.predictionForm.elements.namedItem(name);
    if (!field) return;
    field.value = MONEY_FIELDS.has(name) ? formatNumber(Number(value), 0, maxDigits) : String(value);
    field.setCustomValidity("");
  });
  el.formError.hidden = true;
  showToast(
    kind === "safe"
      ? "Contoh nasabah risiko rendah terisi. Periksa kembali sebelum melakukan klasifikasi."
      : "Contoh nasabah risiko tinggi terisi. Periksa kembali sebelum melakukan klasifikasi.",
    "info",
    3300
  );
  el.predictionForm.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ========================= Result ========================= */

function renderResult(result) {
  const isRisk = Number(result.prediction) === 1;
  el.resultBadge.textContent = "Hasil klasifikasi model";
  el.resultTitle.textContent = isRisk
    ? "Hasil klasifikasi model: risiko gagal bayar"
    : "Hasil klasifikasi model: tidak terindikasi gagal bayar";
  el.resultSubtitle.textContent = isRisk
    ? "Probabilitas Class 1 berada pada atau di atas ambang 0,50."
    : "Probabilitas Class 1 berada di bawah ambang 0,50.";
  el.resultClassCard.classList.remove("is-safe", "is-risk");
  el.resultClassCard.classList.add(isRisk ? "is-risk" : "is-safe");
  el.resultClassLabel.textContent = result.class_label;
  el.resultThreshold.textContent = `Threshold ${formatNumber(result.threshold ?? THRESHOLD, 2, 2)}`;

  const p0 = clamp01(Number(result.probability_class_0));
  const p1 = clamp01(Number(result.probability_class_1));
  el.resultProb0.textContent = formatPercent(p0);
  el.resultProb1.textContent = formatPercent(p1);
  el.resultBar0.style.width = `${p0 * 100}%`;
  el.resultBar1.style.width = `${p1 * 100}%`;
  el.resultInterpretation.textContent = isRisk
    ? `Model mengestimasi probabilitas gagal bayar sebesar ${formatPercent(p1)}. Hasil ini bukan kepastian dan perlu dipertimbangkan bersama informasi lain.`
    : `Model mengestimasi probabilitas tidak gagal bayar sebesar ${formatPercent(p0)}. Hasil ini tetap merupakan estimasi model, bukan jaminan.`;

  el.resultTime.textContent = formatDateTime(result.predicted_at);
  if (result.input_currency === "twd") {
    el.resultRate.textContent = result.exchange_rate
      ? `Input TWD langsung (ref: Rp ${formatNumber(result.exchange_rate.idr_per_twd, 2, 4)} / TWD)`
      : "Input TWD langsung (tanpa konversi)";
  } else {
    el.resultRate.textContent = result.exchange_rate
      ? `Rp ${formatNumber(result.exchange_rate.idr_per_twd, 2, 4)} / TWD`
      : "—";
  }
  const resultModel = result.model || {};
  el.resultModel.textContent = modelLabel(result);
  el.resultModel.title = [resultModel.label, resultModel.file]
    .filter(Boolean)
    .join(" · ");
  el.resultId.textContent = result.id || "Tidak tersimpan";
  el.resultId.title = result.id || "";
  el.resultSaved.textContent = result.persistence && result.persistence.saved
    ? "Tersimpan di browser"
    : "Tidak tersimpan";
  el.resultSaved.title =
    result.persistence && result.persistence.warning ? result.persistence.warning : "";

  renderResultSummary(result);
  if (result.persistence && result.persistence.warning) {
    showToast(
      result.persistence.warning,
      result.persistence.saved ? "info" : "error",
      7000
    );
  }
}

function renderResultSummary(result) {
  const rawInput = result.input || {};
  const twd = result.converted_amounts_twd || {};
  const isTwd = result.input_currency === "twd";
  el.resultInputSummary.replaceChildren();

  FEATURE_ORDER.forEach((name) => {
    const item = document.createElement("div");
    item.className = "summary-item";
    const label = document.createElement("span");
    label.textContent = FEATURE_LABELS[name];
    const value = document.createElement("strong");
    if (MONEY_FIELDS.has(name)) {
      const twdValue = twd[name];
      if (isTwd) {
        value.textContent =
          twdValue == null ? formatTwd(rawInput[name]) : `${formatNumber(twdValue, 0, 2)} TWD (input langsung)`;
      } else {
        value.textContent =
          `${formatRupiah(rawInput[name])} → ` +
          (twdValue == null ? "—" : `${formatNumber(twdValue, 2, 2)} TWD`);
      }
    } else {
      value.textContent = describeFeature(name, rawInput[name]);
    }
    item.append(label, value);
    el.resultInputSummary.appendChild(item);
  });
}

function describeFeature(name, value) {
  if (value == null) return "—";
  if (name === "SEX") return `${SEX_LABELS[Number(value)] || "—"} (${value})`;
  if (name === "EDUCATION") {
    const mapped = [0, 5, 6].includes(Number(value)) ? 4 : Number(value);
    return `${EDUCATION_LABELS[mapped] || mapped} (${mapped})`;
  }
  if (name === "MARRIAGE") {
    const mapped = Number(value) === 0 ? 3 : Number(value);
    return `${MARRIAGE_LABELS[mapped] || mapped} (${mapped})`;
  }
  if (name === "AGE") return `${value} tahun`;
  if (name.startsWith("PAY_") && !name.startsWith("PAY_AMT")) {
    return `${PAY_LABELS[value] || "Status"} (${value})`;
  }
  return String(value);
}

function hideResult() {
  el.resultPanel.hidden = true;
}

/* ========================= Formatting ========================= */

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function formatNumber(value, minDigits = 0, maxDigits = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  }).format(number);
}

function formatRupiah(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  const sign = number < 0 ? "−" : "";
  return `${sign}Rp ${formatNumber(Math.abs(number), 0, 0)}`;
}

function formatTwd(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  const sign = number < 0 ? "−" : "";
  return `${sign}NT$ ${formatNumber(Math.abs(number), 0, 2)}`;
}

function formatAmount(value, currency = "idr") {
  return currency === "twd" ? formatTwd(value) : formatRupiah(value);
}

function formatPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `${formatNumber(number * 100, 2, 2)}%`;
}

function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return (
    new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Jakarta",
    }).format(date) + " WIB"
  );
}

function shortDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

/* ========================= Toast ========================= */

function showToast(message, type = "info", duration = 4500) {
  if (!message) return;
  while (el.toastRegion.children.length >= 3) {
    el.toastRegion.firstElementChild?.remove();
  }
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  el.toastRegion.appendChild(toast);
  window.setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(6px)";
    toast.style.transition = "opacity .18s ease, transform .18s ease";
    window.setTimeout(() => toast.remove(), 200);
  }, duration);
}
