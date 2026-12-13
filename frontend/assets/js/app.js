(() => {
  "use strict";

  const config = window.KREDIT_CONFIG || {};
  const API_BASE_URL = String(config.API_BASE_URL || "").replace(/\/+$/, "");
  const REQUEST_TIMEOUT_MS = Number(config.REQUEST_TIMEOUT_MS) || 45000;
  const API_CONFIGURED =
    /^https?:\/\//i.test(API_BASE_URL) && !API_BASE_URL.includes("GANTI-APP");

  const FEATURE_NAMES = [
    "LIMIT_BAL", "SEX", "EDUCATION", "MARRIAGE", "AGE",
    "PAY_0", "PAY_2", "PAY_3", "PAY_4", "PAY_5", "PAY_6",
    "BILL_AMT1", "BILL_AMT2", "BILL_AMT3", "BILL_AMT4", "BILL_AMT5", "BILL_AMT6",
    "PAY_AMT1", "PAY_AMT2", "PAY_AMT3", "PAY_AMT4", "PAY_AMT5", "PAY_AMT6",
  ];

  const MONEY_FIELDS = new Set([
    "LIMIT_BAL",
    "BILL_AMT1", "BILL_AMT2", "BILL_AMT3", "BILL_AMT4", "BILL_AMT5", "BILL_AMT6",
    "PAY_AMT1", "PAY_AMT2", "PAY_AMT3", "PAY_AMT4", "PAY_AMT5", "PAY_AMT6",
  ]);

  const BILL_FIELDS = new Set([
    "BILL_AMT1", "BILL_AMT2", "BILL_AMT3", "BILL_AMT4", "BILL_AMT5", "BILL_AMT6",
  ]);

  const FEATURE_LABELS = {
    LIMIT_BAL: "Limit kredit",
    SEX: "Jenis kelamin",
    EDUCATION: "Pendidikan",
    MARRIAGE: "Status pernikahan",
    AGE: "Usia",
    PAY_0: "Status bayar bulan ke-1",
    PAY_2: "Status bayar bulan ke-2",
    PAY_3: "Status bayar bulan ke-3",
    PAY_4: "Status bayar bulan ke-4",
    PAY_5: "Status bayar bulan ke-5",
    PAY_6: "Status bayar bulan ke-6",
    BILL_AMT1: "Tagihan bulan ke-1",
    BILL_AMT2: "Tagihan bulan ke-2",
    BILL_AMT3: "Tagihan bulan ke-3",
    BILL_AMT4: "Tagihan bulan ke-4",
    BILL_AMT5: "Tagihan bulan ke-5",
    BILL_AMT6: "Tagihan bulan ke-6",
    PAY_AMT1: "Pembayaran bulan ke-1",
    PAY_AMT2: "Pembayaran bulan ke-2",
    PAY_AMT3: "Pembayaran bulan ke-3",
    PAY_AMT4: "Pembayaran bulan ke-4",
    PAY_AMT5: "Pembayaran bulan ke-5",
    PAY_AMT6: "Pembayaran bulan ke-6",
  };

  const EDUCATION_LABELS = {
    1: "Pascasarjana / S2–S3",
    2: "Universitas / S1",
    3: "SMA / sederajat",
    4: "Lainnya / tidak diketahui",
  };

  const MARRIAGE_LABELS = {
    1: "Menikah",
    2: "Belum menikah",
    3: "Lainnya / tidak diketahui",
  };

  const PAY_LABELS = {
    "-2": "Tidak ada tagihan",
    "-1": "Dibayar penuh",
    0: "Pembayaran minimum",
    1: "Terlambat 1 bulan",
    2: "Terlambat 2 bulan",
    3: "Terlambat 3 bulan",
    4: "Terlambat 4 bulan",
    5: "Terlambat 5 bulan",
    6: "Terlambat 6 bulan",
    7: "Terlambat 7 bulan",
    8: "Terlambat 8 bulan",
    9: "Terlambat 9 bulan",
  };

  const VIEW_META = {
    dashboard: { eyebrow: "Ringkasan model", title: "Dashboard", doc: "Dashboard" },
    predict: { eyebrow: "Analisis kredit", title: "Prediksi Risiko", doc: "Prediksi Risiko" },
    history: { eyebrow: "Audit prediksi", title: "Riwayat Prediksi", doc: "Riwayat Prediksi" },
  };

  const state = {
    view: "dashboard",
    health: null,
    rate: null,
    dashboard: null,
    history: {
      loaded: false,
      dirty: true,
      page: 0,
      pageSize: 15,
      total: 0,
      items: [],
    },
    healthTimer: null,
    apiOfflineNotified: false,
    submitting: false,
  };

  const el = {};
  const $ = (id) => document.getElementById(id);

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    cacheElements();
    bindNavigation();
    bindMenu();
    bindMoneyInputs();
    bindForm();
    bindActions();
    updateApiStatus("connecting", "Menghubungkan API…");

    if (!API_CONFIGURED) {
      updateApiStatus("offline", "Konfigurasi API");
      showToast(
        "API_BASE_URL belum diatur. Edit frontend/assets/js/config.js dengan URL backend Abasthan.",
        "error",
        9000
      );
      el.statModelState.textContent = "Belum terhubung";
      el.statModelLabel.textContent = "Atur URL API terlebih dahulu";
      return;
    }

    const initialView = VIEW_META[location.hash.replace("#", "")]
      ? location.hash.replace("#", "")
      : "dashboard";
    switchView(initialView, { updateHash: false });

    Promise.allSettled([loadHealth(), loadRate({ silent: true }), loadDashboard()]);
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
      "fillSafeExampleButton", "fillRiskExampleButton", "refreshRateButton", "formRateValue", "formRateUpdated",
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

  /* ========================= API ========================= */

  class ApiError extends Error {
    constructor(message, status = 0, payload = null) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.payload = payload;
    }
  }

  async function apiFetch(path, options = {}) {
    if (!API_CONFIGURED) {
      throw new ApiError("URL API belum dikonfigurasi. Periksa frontend/assets/js/config.js.");
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(API_BASE_URL + path, {
        ...options,
        mode: "cors",
        headers: {
          Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
        signal: controller.signal,
      });

      const text = await response.text();
      let payload = null;
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = text;
        }
      }

      if (!response.ok) {
        throw new ApiError(formatApiError(payload, response.status), response.status, payload);
      }
      return payload;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error && error.name === "AbortError") {
        throw new ApiError("Waktu permintaan habis. Coba lagi.");
      }
      throw new ApiError(
        "Tidak dapat terhubung ke API. Periksa URL backend, koneksi internet, dan konfigurasi CORS.",
        0,
        error
      );
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function formatApiError(payload, status) {
    if (payload && Array.isArray(payload.detail)) {
      const messages = payload.detail.map((entry) => {
        const field = Array.isArray(entry.loc)
          ? entry.loc.filter((part) => part !== "body").join(".")
          : "";
        return `${field ? field + ": " : ""}${entry.msg || "nilai tidak valid"}`;
      });
      return messages.join("; ") || "Input tidak valid.";
    }
    if (payload && typeof payload.detail === "string") return payload.detail;
    if (payload && typeof payload === "string" && payload.length < 300) return payload;
    if (status === 404) return "Endpoint API tidak ditemukan. Periksa URL backend.";
    if (status >= 500) return "Server API mengalami kendala. Coba beberapa saat lagi.";
    return "Permintaan API gagal.";
  }

  async function loadHealth() {
    window.clearTimeout(state.healthTimer);
    try {
      const health = await apiFetch("/health");
      state.health = health;
      state.apiOfflineNotified = false;
      renderHealth(health);
      if (!state.rate) loadRate({ silent: true });
      const delay = health.ready ? 60000 : 6000;
      state.healthTimer = window.setTimeout(loadHealth, delay);
    } catch (error) {
      state.health = null;
      updateApiStatus("offline", "API offline");
      el.statModelState.textContent = "Tidak terhubung";
      el.statModelLabel.textContent = "Tidak dapat memeriksa runtime model";
      if (!state.apiOfflineNotified) {
        showToast(error.message, "error", 6000);
        state.apiOfflineNotified = true;
      }
      state.healthTimer = window.setTimeout(loadHealth, 15000);
    }
  }

  function renderHealth(health) {
    const model = health.model || {};
    if (health.ready) {
      updateApiStatus("online", "API & model siap");
      el.statModelState.textContent = "Siap";
      el.statModelLabel.textContent = `${model.transformed_features || 29} fitur · threshold 0,50`;
      el.statModelState.title = "";
    } else if (["starting", "downloading", "loading"].includes(model.state)) {
      updateApiStatus("loading", "API terhubung · memuat model");
      el.statModelState.textContent = "Memuat…";
      el.statModelLabel.textContent = "Inisialisasi model BPNN";
      el.statModelState.title = "Model sedang dimuat dari Supabase Storage.";
    } else {
      updateApiStatus("warning", "API terhubung · model belum siap");
      el.statModelState.textContent = "Belum siap";
      el.statModelLabel.textContent = model.error || "Periksa konfigurasi model";
      el.statModelState.title = model.error || "";
    }
  }

  function updateApiStatus(mode, label) {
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

  async function loadRate({ silent = false } = {}) {
    try {
      const rate = await apiFetch("/api/exchange-rate");
      state.rate = rate;
      renderRate(rate);
      return rate;
    } catch (error) {
      state.rate = null;
      renderRateUnavailable();
      if (!silent) showToast(error.message, "error", 7000);
      return null;
    }
  }

  function renderRate(rate) {
    const rateText = `Rp ${formatNumber(rate.idr_per_twd, 2, 4)}`;
    el.rateChipValue.textContent = rateText;
    el.rateChipTime.textContent = shortDate(rate.updated_at);
    el.formRateValue.textContent = `1 TWD = ${rateText}`;
    el.formRateUpdated.textContent = `Diperbarui ${formatDateTime(rate.updated_at)}`;
    el.sideRateValue.textContent = rateText;
    el.sideRateUpdated.textContent = formatDateTime(rate.updated_at);
    el.sideRateFetched.textContent = formatDateTime(rate.fetched_at);

    const fetched = new Date(rate.fetched_at).getTime();
    const ttl = Number(rate.cache_ttl_seconds || 3600) * 1000;
    const isLive = Number.isFinite(fetched) && Date.now() - fetched <= ttl;
    el.rateLiveBadge.textContent = isLive ? "Live" : "Cache";
    el.rateLiveBadge.classList.toggle("stale", !isLive);
    el.rateLiveBadge.title = isLive
      ? "Kurs diambil dalam periode cache yang masih valid."
      : "Kurs dari cache; server akan memperbarui sebelum prediksi.";
  }

  function renderRateUnavailable() {
    el.rateChipValue.textContent = "Tidak tersedia";
    el.rateChipTime.textContent = "";
    el.formRateValue.textContent = "Kurs tidak tersedia";
    el.formRateUpdated.textContent = "Prediksi akan ditolak hingga kurs valid diperoleh.";
    el.sideRateValue.textContent = "—";
    el.sideRateUpdated.textContent = "—";
    el.sideRateFetched.textContent = "—";
    el.rateLiveBadge.textContent = "Offline";
    el.rateLiveBadge.classList.add("stale");
  }

  function updateRateFromPrediction(rate) {
    if (!rate || !rate.idr_per_twd) return;
    state.rate = rate;
    renderRate(rate);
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
      history.replaceState(null, "", `#${view}`);
    }

    closeMenu();
    if (view === "history" && (state.history.dirty || !state.history.loaded)) {
      loadHistory(state.history.page);
    }
    if (view === "predict" && !state.rate) loadRate({ silent: true });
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

  async function loadDashboard() {
    if (!API_CONFIGURED) return;
    try {
      const dashboard = await apiFetch("/api/dashboard");
      state.dashboard = dashboard;
      renderDashboard(dashboard);
      if (dashboard.exchange_rate && !state.rate) updateRateFromPrediction(dashboard.exchange_rate);
    } catch (error) {
      renderDashboardUnavailable(error.message);
    }
  }

  function renderDashboard(data) {
    const total = Number(data.total_predictions) || 0;
    const class0 = Number(data.class_0) || 0;
    const class1 = Number(data.class_1) || 0;
    el.statTotal.textContent = formatNumber(total, 0);
    el.statClass0.textContent = formatNumber(class0, 0);
    el.statClass1.textContent = formatNumber(class1, 0);
    el.donutTotal.textContent = formatNumber(total, 0);
    el.legendClass0.textContent = formatNumber(class0, 0);
    el.legendClass1.textContent = formatNumber(class1, 0);
    renderDonut(total, class0, class1);
    renderRecent(data.recent || []);
    if (data.exchange_rate && !state.rate) updateRateFromPrediction(data.exchange_rate);
  }

  function renderDashboardUnavailable(message) {
    el.statTotal.textContent = "—";
    el.statClass0.textContent = "—";
    el.statClass1.textContent = "—";
    el.donutTotal.textContent = "—";
    el.legendClass0.textContent = "—";
    el.legendClass1.textContent = "—";
    renderRecent([], message || "Riwayat belum tersedia.");
    el.donutChart.style.background = "conic-gradient(#e4e7ec 0 100%)";
  }

  function renderDonut(total, class0, class1) {
    if (!total) {
      el.donutChart.style.background = "conic-gradient(#e4e7ec 0 100%)";
      el.donutChart.setAttribute("aria-label", "Belum ada data prediksi");
      return;
    }
    const safeDeg = (class0 / total) * 360;
    el.donutChart.style.background =
      `conic-gradient(#0f9f6e 0deg ${safeDeg}deg, #d92d20 ${safeDeg}deg 360deg)`;
    el.donutChart.setAttribute(
      "aria-label",
      `${class0} prediksi tidak gagal bayar dan ${class1} prediksi gagal bayar dari ${total} total prediksi.`
    );
  }

  function renderRecent(items, emptyMessage = "Belum ada prediksi. Mulai dengan membuat prediksi baru.") {
    el.recentTableBody.replaceChildren();
    if (!Array.isArray(items) || items.length === 0) {
      el.recentTableBody.appendChild(placeholderRow(emptyMessage, 5));
      return;
    }
    items.forEach((item) => {
      const tr = document.createElement("tr");
      tr.appendChild(cell(formatDateTime(item.predicted_at), "Waktu"));
      tr.appendChild(cell(formatRupiah(item.limit_bal_idr), "Limit (Rp)", "mono"));
      tr.appendChild(cell(item.age == null ? "—" : `${item.age} th`, "Usia"));
      const resultCell = document.createElement("td");
      resultCell.dataset.label = "Hasil";
      resultCell.appendChild(resultPill(item.prediction));
      tr.appendChild(resultCell);
      tr.appendChild(cell(formatPercent(item.probability_class_1), "P(Class 1)", "mono"));
      el.recentTableBody.appendChild(tr);
    });
  }

  async function loadHistory(page = 0) {
    if (!API_CONFIGURED) return;
    state.history.loaded = true;
    state.history.dirty = false;
    state.history.page = Math.max(0, page);
    setHistoryLoading();

    const offset = state.history.page * state.history.pageSize;
    try {
      const data = await apiFetch(
        `/api/predictions?limit=${state.history.pageSize}&offset=${offset}`
      );
      state.history.items = Array.isArray(data.items) ? data.items : [];
      state.history.total = Number(data.total) || 0;
      renderHistory();
    } catch (error) {
      state.history.loaded = false;
      state.history.items = [];
      state.history.total = 0;
      el.historyTableBody.replaceChildren(placeholderRow(error.message, 7));
      el.historyCount.textContent = "Riwayat tidak dapat dimuat.";
      el.historyPageLabel.textContent = "—";
      el.prevPageButton.disabled = true;
      el.nextPageButton.disabled = true;
    }
  }

  function setHistoryLoading() {
    el.historyTableBody.replaceChildren(placeholderRow("Memuat riwayat…", 7));
    el.historyCount.textContent = "Memuat…";
    el.historyPageLabel.textContent = "—";
    el.prevPageButton.disabled = true;
    el.nextPageButton.disabled = true;
  }

  function renderHistory() {
    const { items, total, page, pageSize } = state.history;
    el.historyTableBody.replaceChildren();

    if (!items.length) {
      el.historyTableBody.appendChild(
        placeholderRow("Belum ada riwayat prediksi tersimpan.", 7)
      );
    } else {
      items.forEach((item) => {
        const tr = document.createElement("tr");
        tr.appendChild(cell(formatDateTime(item.predicted_at), "Waktu"));
        tr.appendChild(cell(formatRupiah(item.limit_bal_idr), "Limit (Rp)", "mono"));
        tr.appendChild(cell(item.age == null ? "—" : `${item.age} th`, "Usia"));
        const resultCell = document.createElement("td");
        resultCell.dataset.label = "Hasil";
        resultCell.appendChild(resultPill(item.prediction));
        tr.appendChild(resultCell);
        tr.appendChild(cell(formatPercent(item.probability_class_0), "P(Class 0)", "mono"));
        tr.appendChild(cell(formatPercent(item.probability_class_1), "P(Class 1)", "mono"));
        tr.appendChild(
          cell(
            item.exchange_rate_idr_per_twd == null
              ? "—"
              : `Rp ${formatNumber(item.exchange_rate_idr_per_twd, 2, 4)}`,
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
      ? `Menampilkan ${formatNumber(from, 0)}–${formatNumber(to, 0)} dari ${formatNumber(total, 0)} prediksi`
      : "Total 0 prediksi";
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
      const rate = await loadRate({ silent: false });
      el.refreshRateButton.disabled = false;
      el.refreshRateButton.textContent = original;
      if (rate) showToast("Kurs terbaru berhasil dimuat.", "success", 2600);
    });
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
      if (!document.hidden && API_CONFIGURED) {
        if (state.view === "dashboard") loadDashboard();
        loadHealth();
      }
    });
  }

  function bindMoneyInputs() {
    document.querySelectorAll("input[data-money]").forEach((input) => {
      input.addEventListener("focus", () => {
        const parsed = parseMoneyInput(input.value, input.hasAttribute("data-allow-negative"));
        if (parsed !== null) {
          input.value = parsed < 0 ? `-${Math.abs(parsed)}` : String(parsed);
        }
      });
      input.addEventListener("blur", () => {
        const parsed = parseMoneyInput(input.value, input.hasAttribute("data-allow-negative"));
        if (parsed !== null) input.value = formatNumber(parsed, 0);
      });
      input.addEventListener("input", () => input.setCustomValidity(""));
    });
  }

  function parseMoneyInput(value, allowNegative = false) {
    if (value == null) return null;
    let raw = String(value).trim();
    if (!raw) return null;
    const negative = allowNegative && (raw.startsWith("-") || raw.startsWith("−"));
    const digits = raw.replace(/\D/g, "");
    if (!digits) return null;
    const number = Number(digits);
    if (!Number.isSafeInteger(number) || number > 10_000_000_000_000_000) return null;
    return negative && number !== 0 ? -number : number;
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

    FEATURE_NAMES.forEach((name) => {
      const field = el.predictionForm.elements.namedItem(name);
      if (!field) {
        firstInvalid = firstInvalid || null;
        return;
      }
      if (MONEY_FIELDS.has(name)) {
        const parsed = parseMoneyInput(
          field.value,
          BILL_FIELDS.has(name)
        );
        if (parsed === null || (!BILL_FIELDS.has(name) && parsed < 0)) {
          field.setCustomValidity(
            BILL_FIELDS.has(name)
              ? "Masukkan nominal Rupiah yang valid."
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
      const result = await apiFetch("/api/predict", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      renderResult(result);
      updateRateFromPrediction(result.exchange_rate);
      el.resultPanel.hidden = false;
      el.resultPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      state.history.dirty = true;
      showToast("Prediksi berhasil dihitung.", "success", 3000);
      loadDashboard();
      if (state.view === "history") loadHistory(0);
      loadHealth();
    } catch (error) {
      el.formError.textContent = error.message;
      el.formError.hidden = false;
      showToast(error.message, "error", 7000);
      if (error.status === 503) loadHealth();
      if (error.status === 503) loadRate({ silent: true });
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
    if (label) label.textContent = loading ? "Menghitung…" : "Prediksi Sekarang";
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

  function fillExample(kind) {
    const example = EXAMPLE_PRESETS[kind];
    if (!example) return;
    Object.entries(example).forEach(([name, value]) => {
      const field = el.predictionForm.elements.namedItem(name);
      if (!field) return;
      field.value = MONEY_FIELDS.has(name) ? formatNumber(Number(value), 0) : String(value);
      field.setCustomValidity("");
    });
    el.formError.hidden = true;
    showToast(
      kind === "safe"
        ? "Contoh nasabah risiko rendah terisi. Periksa kembali sebelum memprediksi."
        : "Contoh nasabah risiko tinggi terisi. Periksa kembali sebelum memprediksi.",
      "info",
      3300
    );
    el.predictionForm.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ========================= Result ========================= */

  function renderResult(result) {
    const isRisk = Number(result.prediction) === 1;
    el.resultBadge.textContent = "Hasil prediksi model";
    el.resultTitle.textContent = isRisk
      ? "Hasil prediksi model: risiko gagal bayar"
      : "Hasil prediksi model: tidak terindikasi gagal bayar";
    el.resultSubtitle.textContent = isRisk
      ? "Probabilitas Class 1 berada pada atau di atas ambang 0,50."
      : "Probabilitas Class 1 berada di bawah ambang 0,50.";
    el.resultClassCard.classList.remove("is-safe", "is-risk");
    el.resultClassCard.classList.add(isRisk ? "is-risk" : "is-safe");
    el.resultClassLabel.textContent = result.class_label;
    el.resultThreshold.textContent = `Threshold ${formatNumber(result.threshold ?? 0.5, 2, 2)}`;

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
    el.resultRate.textContent = result.exchange_rate
      ? `Rp ${formatNumber(result.exchange_rate.idr_per_twd, 2, 4)} / TWD`
      : "—";
    el.resultId.textContent = result.id || "Tidak tersimpan";
    el.resultId.title = result.id || "";
    el.resultSaved.textContent = result.persistence && result.persistence.saved
      ? "Tersimpan di riwayat"
      : "Tidak tersimpan";
    el.resultSaved.title =
      result.persistence && result.persistence.warning ? result.persistence.warning : "";

    renderResultSummary(result);
    if (result.persistence && !result.persistence.saved && result.persistence.warning) {
      showToast(result.persistence.warning, "error", 7000);
    }
  }

  function renderResultSummary(result) {
    const idr = (result.input && result.input.idr) || {};
    const twd = result.converted_amounts_twd || {};
    el.resultInputSummary.replaceChildren();

    FEATURE_NAMES.forEach((name) => {
      const item = document.createElement("div");
      item.className = "summary-item";
      const label = document.createElement("span");
      label.textContent = FEATURE_LABELS[name];
      const value = document.createElement("strong");
      if (MONEY_FIELDS.has(name)) {
        const twdValue = twd[name];
        value.textContent =
          `${formatRupiah(idr[name])} → ` +
          (twdValue == null ? "—" : `${formatNumber(twdValue, 2, 2)} TWD`);
      } else {
        value.textContent = describeFeature(name, idr[name]);
      }
      item.append(label, value);
      el.resultInputSummary.appendChild(item);
    });
  }

  function describeFeature(name, value) {
    if (value == null) return "—";
    if (name === "SEX") return Number(value) === 1 ? "Laki-laki (1)" : "Perempuan (2)";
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
})();
