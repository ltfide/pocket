const GIST_FILENAME = "pkt.json";

const DEFAULT_JNL_CATEGORIES = [
  { cd: "01", nm: "Daily", ds: "Routine logs" },
  { cd: "02", nm: "Credentials", ds: "Sensitive data" },
  { cd: "03", nm: "Detox", ds: "Habit tracking" },
  { cd: "04", nm: "Ideas", ds: "Brainstorming" }
];

const DEFAULT_TAB_ORDER = [
  "shopping",
  "budget",
  "tasks",
  "reminders",
  "blueprint",
  "assets",
  "catalysts",
  "journal"
];

function createEmptyAppData() {
  return {
    schema_version: "3.0-en",
    updated_at: 0,
    last_sync_display: "--:--",
    tab_order: [],
    cfl_categories: [],
    jnl_categories: [],
    ui_labels: { tabs: {} },
    shopping: [],
    budget: null,
    allocations: [],
    tasks: [],
    reminders: [],
    blueprint: [],
    ast_accounts: [],
    ast_instruments: [],
    ast_orders: [],
    catalysts: [],
    journal: []
  };
}

let appData = createEmptyAppData();

let activeTabCode = "";
let shopFilter = "all";
let remFilter = "all";
let astFilter = "all";
let ctlFilter = "all";
let expandedBlpMs = new Set();
let blpAccordionInit = false;
let selectedMoodCd = "5";
let pendingShopItem = null;
let pendingSettleAlc = null;
let activeActionTarget = null;
let saveTimeout = null;
let hasPendingLocalPush = false;
let isUnlocked = false;
let addShopMode = "plan";

// Assets form transient state
let astFormState = {
  trsc_typ: "BUY",
  acc_no: "",
  ast_cd: "",
  prc: "",
  qty: "",
  amt: "",
  amtManual: false,
  fee_amt: "",
  tax_amt: "",
  trsc_dt: "",
  rmk: ""
};

function getCflCategories() {
  return (appData.cfl_categories || []).filter(c => {
    if (c.kind) return c.kind === "01" || c.kind === "02";
    const codeStr = String(c.cd || "");
    return codeStr.startsWith("01") || codeStr.startsWith("02");
  });
}

function getJnlCategories() {
  return (Array.isArray(appData.jnl_categories) && appData.jnl_categories.length > 0)
    ? appData.jnl_categories
    : DEFAULT_JNL_CATEGORIES;
}

function isExpenseCategory(ctgrCd) {
  const found = (appData.cfl_categories || []).find(c => c.cd === ctgrCd);
  if (found && found.kind) return found.kind === "01";
  return !String(ctgrCd || "").startsWith("02");
}

function getTabKeys() {
  if (appData && Array.isArray(appData.tab_order) && appData.tab_order.length > 0) {
    return appData.tab_order;
  }
  const labelKeys = Object.keys(appData.ui_labels?.tabs || {});
  return labelKeys.length > 0 ? labelKeys : DEFAULT_TAB_ORDER;
}

function getLabels(key) {
  return (appData.ui_labels && key && appData.ui_labels[key]) ? appData.ui_labels[key] : {};
}

function getArr(key) {
  if (!key) return [];
  if (!Array.isArray(appData[key])) appData[key] = [];
  return appData[key];
}

function getLocalDateStr(dateObj) {
  const d = dateObj || new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getLocalDateTimeStr(dateObj) {
  const d = dateObj || new Date();
  const pad = n => String(n).padStart(2, "0");
  return `${getLocalDateStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ==========================================
// Disguise Clock & Stealth Entry
// ==========================================
function updateClock() {
  const now = new Date();
  const hrs = String(now.getHours()).padStart(2, "0");
  const mins = String(now.getMinutes()).padStart(2, "0");

  const elHrs = document.getElementById("clock-hours");
  const elMins = document.getElementById("clock-minutes");
  const elDate = document.getElementById("clock-date");

  if (elHrs) elHrs.textContent = hrs;
  if (elMins) elMins.textContent = mins;

  if (elDate) {
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    elDate.textContent = `${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
  }
}

function handleSecretEntry() {
  const key = localStorage.getItem("key");
  const pat = localStorage.getItem("pat");
  const gistId = localStorage.getItem("id");

  if (!key || !pat || !gistId) {
    openSettingsModal();
  } else {
    unlockApp();
  }
}

function unlockApp() {
  isUnlocked = true;
  const disguise = document.getElementById("disguise-view");
  const shell = document.getElementById("app-shell");

  if (disguise) disguise.classList.add("hidden");
  if (shell) shell.classList.remove("locked");

  initAndFetchData();
}

let inactivityTimer;
function resetInactivityTimer() {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    if (isUnlocked) {
      lockApp();
    }
  }, 5 * 60 * 1000);
}

function lockApp() {
  isUnlocked = false;
  closeMenuDrawer();
  const disguise = document.getElementById("disguise-view");
  const shell = document.getElementById("app-shell");

  if (disguise) disguise.classList.remove("hidden");
  if (shell) shell.classList.add("locked");

  appData = createEmptyAppData();
  hasPendingLocalPush = false;
  clearTimeout(saveTimeout);

  const container = document.getElementById("dyn-content-area");
  if (container) container.innerHTML = "";
  const drawerNav = document.getElementById("dyn-drawer-nav");
  if (drawerNav) drawerNav.innerHTML = "";
  expandedBlpMs.clear();
  blpAccordionInit = false;
  setTxt("dyn-header-title", "");
  localStorage.removeItem("data");
}

async function initAndFetchData() {
  localStorage.removeItem("data");

  const pat = localStorage.getItem("pat");
  const gistId = localStorage.getItem("id");

  if (pat && gistId) {
    await syncWithGistNow(true);
  }
}

function persistLocalData() {
  appData.updated_at = Math.floor(Date.now() / 1000);
  hasPendingLocalPush = true;

  const now = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = n => String(n).padStart(2, "0");
  appData.last_sync_display = `${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]} · ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  updateHeaderSyncBadge();
  renderDrawerNav();
  triggerGistSyncDebounced();
}

// ==========================================
// Formatting & Utilities
// ==========================================
function fmtRupiah(num) {
  const n = Number(num) || 0;
  const sign = n < 0 ? "-" : "";
  return sign + "Rp " + Math.abs(Math.round(n)).toLocaleString("id-ID");
}

function fmtMoney(val, ccy) {
  const n = Number(val) || 0;
  if (ccy === "USD") {
    const sign = n < 0 ? "-" : "";
    return sign + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return fmtRupiah(n);
}

function parseCleanNumber(val) {
  return Number(String(val).replace(/\D/g, "")) || 0;
}

function parseDecimalStr(val) {
  const s = String(val || "").replace(/,/g, "").trim();
  const n = parseFloat(s);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function formatNumberToIdr(val) {
  if (!val && val !== 0) return "";
  const num = typeof val === "number" ? val : parseCleanNumber(val);
  if (!num && num !== 0) return "";
  return num.toLocaleString("id-ID");
}

function formatShortDate(dStr) {
  if (!dStr) return "";
  const parts = String(dStr).split("T")[0].split("-");
  if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
  return dStr;
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function setTxt(id, txt) {
  const el = document.getElementById(id);
  if (el) el.textContent = txt;
}

function setPh(id, ph) {
  const el = document.getElementById(id);
  if (el) el.placeholder = ph;
}

function setModalLock(locked) {
  const area = document.getElementById("dyn-content-area");
  if (locked) {
    if (area) area.classList.add("modal-open");
    document.body.classList.add("modal-open");
  } else {
    const anyModal = document.querySelectorAll(".modal-overlay.open").length > 0;
    const drawerOpen = document.getElementById("menu-drawer-overlay")?.classList.contains("open");
    if (!anyModal && !drawerOpen) {
      if (area) area.classList.remove("modal-open");
      document.body.classList.remove("modal-open");
    }
  }
}

// ==========================================
// Header & Slide-Over Menu Drawer
// ==========================================
const MENU_ICONS = {
  shopping: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>',
  budget: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>',
  tasks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"/><path d="m9 12 2 2 4-4"/></svg>',
  reminders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  blueprint: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><path d="M7 10v4a2 2 0 0 0 2 2h5"/></svg>',
  assets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>',
  catalysts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
  journal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>'
};

const DEFAULT_MENU_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 8v8"/><path d="M8 12h8"/></svg>';

function getMenuBadgeCount(key) {
  if (key === "shopping") {
    const cnt = getArr("shopping").filter(x => !x.is_bought).length;
    return cnt > 0 ? String(cnt) : "";
  }
  if (key === "budget") {
    const alcs = getArr("allocations");
    const unpaid = alcs.filter(a => !isAllocationSettled(a)).length;
    return unpaid > 0 ? String(unpaid) : "";
  }
  if (key === "tasks") {
    const pending = getArr("tasks").filter(t => !t.is_done).length;
    return pending > 0 ? String(pending) : "";
  }
  if (key === "reminders") {
    const pending = getArr("reminders").filter(r => !r.is_done).length;
    return pending > 0 ? String(pending) : "";
  }
  if (key === "blueprint") {
    let pending = 0;
    getArr("blueprint").forEach(p => {
      (p.milestones || []).forEach(ms => {
        (ms.items || []).forEach(it => { if (!it.is_done) pending++; });
      });
    });
    return pending > 0 ? String(pending) : "";
  }
  if (key === "assets") {
    const q = getArr("ast_orders").length;
    return q > 0 ? String(q) : "";
  }
  if (key === "catalysts") {
    const c = getArr("catalysts").length;
    return c > 0 ? String(c) : "";
  }
  if (key === "journal") {
    const j = getArr("journal").length;
    return j > 0 ? String(j) : "";
  }
  return "";
}

function openMenuDrawer() {
  renderDrawerNav();
  const overlay = document.getElementById("menu-drawer-overlay");
  if (overlay) {
    overlay.classList.add("open");
    setModalLock(true);
  }
}

function closeMenuDrawer() {
  const overlay = document.getElementById("menu-drawer-overlay");
  if (overlay) {
    overlay.classList.remove("open");
    setModalLock(false);
  }
}

function handleDrawerOverlayClick(e) {
  if (e.target && e.target.id === "menu-drawer-overlay") {
    closeMenuDrawer();
  }
}

function updateHeaderTitle() {
  const tabs = appData.ui_labels?.tabs || {};
  const label = tabs[activeTabCode] || "";
  setTxt("dyn-header-title", label);
  setTxt("dyn-drawer-brand", appData.ui_labels?.sync_prefix || "");
}

function renderDrawerNav() {
  const nav = document.getElementById("dyn-drawer-nav");
  if (!nav) return;

  const tabs = appData.ui_labels?.tabs || {};
  const tabKeys = getTabKeys();

  if (tabKeys.length > 0 && (!activeTabCode || !tabKeys.includes(activeTabCode))) {
    activeTabCode = tabKeys[0];
  }

  nav.innerHTML = tabKeys.map((k, idx) => {
    const label = tabs[k] || k;
    const badge = getMenuBadgeCount(k);
    const divider = (k === "assets" && idx > 0) ? '<div class="drawer-divider"></div>' : "";
    return `
      ${divider}
      <button type="button" class="drawer-item ${activeTabCode === k ? "active" : ""}" id="drawer-nav-${k}" onclick="switchTab('${k}')">
        <span class="drawer-item-icon">${MENU_ICONS[k] || DEFAULT_MENU_ICON}</span>
        <span>${escapeHtml(label)}</span>
        ${badge ? `<span class="drawer-item-badge">${badge}</span>` : ""}
      </button>
    `;
  }).join("");

  updateHeaderTitle();
}

function renderDynamicUI() {
  const labels = appData.ui_labels || {};
  if (!labels.tabs) return;

  updateHeaderSyncBadge();
  renderDrawerNav();
  injectModalLabels(labels);
  renderContentArea();
}

function updateHeaderSyncBadge() {
  const elLastSync = document.getElementById("dyn-last-sync");
  const elDot = document.getElementById("sync-dot");
  if (elLastSync) {
    elLastSync.textContent = appData.last_sync_display || "--:--";
  }
  if (elDot) {
    elDot.className = "sync-dot";
  }
}

function injectModalLabels(labels) {
  const m = labels.modals || {};

  setTxt("btn-cancel-price", m.btn_cancel || "Cancel");
  setTxt("btn-submit-price", "Save");

  setTxt("btn-cancel-terminal", m.btn_cancel || "Cancel");
  setTxt("btn-submit-terminal", "Save");

  setTxt("dyn-add-shop-name-label", m.add_shop_name_label || "Item Name");
  setPh("new-shop-name", "");
  setTxt("dyn-add-shop-ctgr-label", m.add_shop_ctgr_label || "Category");
  setTxt("dyn-add-shop-amt-label", m.add_shop_amt_label || "Amount");
  setPh("new-shop-amt", "");
  setTxt("dyn-add-shop-date-label", m.add_shop_date_label || "Date");
  setTxt("dyn-add-shop-rmk-label", m.add_shop_rmk_label || "Note");
  setPh("new-shop-rmk", "");
  setTxt("btn-cancel-add-shop", m.btn_cancel || "Cancel");
  setTxt("btn-submit-add-shop", "Save");

  const rLbl = labels.reminders || {};
  setTxt("dyn-add-rem-title", rLbl.modal_title || "New Reminder");
  setTxt("dyn-add-rem-name-label", rLbl.lbl_title || "Reminder");
  setTxt("dyn-add-rem-date-label", rLbl.lbl_date || "Date (Optional)");
  setTxt("dyn-add-rem-time-label", rLbl.lbl_time || "Time (Optional)");
  setTxt("dyn-add-rem-note-label", rLbl.lbl_note || "Note (Optional)");
  setTxt("btn-cancel-add-rem", m.btn_cancel || "Cancel");
  setTxt("btn-submit-add-rem", "Save");

  setTxt("btn-cancel-settings", m.btn_cancel || "Cancel");
  setTxt("btn-submit-settings", m.settings_save_btn || "Save");

  const ctgrSelect = document.getElementById("new-shop-ctgr");
  const cflCats = getCflCategories();
  if (ctgrSelect && cflCats.length > 0) {
    ctgrSelect.innerHTML = cflCats.map(c => `
      <option value="${escapeHtml(c.cd)}">${escapeHtml(c.cd)} - ${escapeHtml(c.nm)}</option>
    `).join("");
  }

  const entryCtgrSelect = document.getElementById("new-entry-ctgr");
  const jnlCats = getJnlCategories();
  if (entryCtgrSelect && jnlCats.length > 0) {
    entryCtgrSelect.innerHTML = jnlCats.map(c => `
      <option value="${escapeHtml(c.cd)}">${escapeHtml(c.cd)} - ${escapeHtml(c.nm)}</option>
    `).join("");
    onEntryCtgrChange(entryCtgrSelect);
  }
}

function onEntryCtgrChange(selectEl) {
  const disp = document.getElementById("new-entry-ctgr-display");
  if (disp && selectEl) {
    disp.textContent = selectEl.value || "01";
  }
}

function switchTab(tabId) {
  activeTabCode = tabId;
  closeMenuDrawer();
  renderDrawerNav();
  renderContentArea();
  const area = document.getElementById("dyn-content-area");
  if (area) area.scrollTop = 0;
}

function renderContentArea() {
  const container = document.getElementById("dyn-content-area");
  if (!container) return;

  const renderers = {
    shopping: renderShoppingView,
    budget: renderBudgetView,
    tasks: renderTasksView,
    reminders: renderRemindersView,
    blueprint: renderBlueprintView,
    assets: renderAssetsView,
    catalysts: renderCatalystsView,
    journal: renderJournalView
  };

  const fn = renderers[activeTabCode];
  container.innerHTML = fn ? fn(getLabels(activeTabCode)) : "";
}

// ==========================================
// Menu 1: Cashflow (shopping)
// ==========================================
function renderShoppingView(sLabels) {
  const items = getArr("shopping");

  const filtered = items.filter(it => {
    if (shopFilter === "pending") return !it.is_bought;
    if (shopFilter === "bought") return it.is_bought;
    return true;
  });

  const totalExpenseAmt = items
    .filter(it => it.is_bought && it.actual_amt > 0 && isExpenseCategory(it.ctgr_cd))
    .reduce((sum, it) => sum + (Number(it.actual_amt) || 0), 0);

  return `
    <div class="compact-top-bar">
      <div class="filter-pills" id="shop-pills">
        <button class="pill-btn ${shopFilter === "all" ? "active" : ""}" onclick="setShopFilter('all')">${escapeHtml(sLabels.filter_all || "All")}</button>
        <button class="pill-btn ${shopFilter === "pending" ? "active" : ""}" onclick="setShopFilter('pending')">${escapeHtml(sLabels.filter_pending || "Pending")}</button>
        <button class="pill-btn ${shopFilter === "bought" ? "active" : ""}" onclick="setShopFilter('bought')">${escapeHtml(sLabels.filter_bought || "Completed")}</button>
      </div>
      <div class="header-action-btns">
        <button class="btn-icon-action terminal" onclick="openTerminalModal()" title="Terminal" aria-label="Terminal">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
        </button>
        <button class="btn-icon-action primary" onclick="openAddShopModal()" title="Add" aria-label="Add">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>
    </div>

    ${shopFilter === "bought" ? `
      <div class="cfl-total-bar">
        <span class="cfl-total-label">Total</span>
        <span class="cfl-total-val font-mono">${fmtRupiah(totalExpenseAmt)}</span>
      </div>
    ` : ""}

    <div class="compact-list">
      ${filtered.length === 0 ? `<div class="empty-state"><p>--</p></div>` : filtered.map(it => `
        <div class="compact-card ${it.is_bought ? "completed" : ""}">
          <button class="custom-check-btn ${it.is_bought ? "checked" : ""}" onclick="onShopCheckClicked('${escapeHtml(it.id)}')">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><polyline points="20 6 9 17 4 12"/></svg>
          </button>
          <div class="card-main-info" onclick="openCardActionModal('shopping', '${escapeHtml(it.id)}')">
            <div class="card-title-row">
              <span class="card-title">${escapeHtml(it.item_nm)}</span>
              ${it.rmk ? `<span class="meta-chip">${escapeHtml(it.rmk)}</span>` : ""}
            </div>
          </div>
          ${it.is_bought && it.actual_amt > 0 ? `
            <div class="card-price-badge" onclick="openCardActionModal('shopping', '${escapeHtml(it.id)}')">
              <div class="actual-price">${fmtRupiah(it.actual_amt)}</div>
            </div>
          ` : ""}
        </div>
      `).join("")}
    </div>
  `;
}

function setShopFilter(type) {
  shopFilter = type;
  renderContentArea();
}

function onShopCheckClicked(id) {
  const item = getArr("shopping").find(x => x.id === id);
  if (!item) return;

  if (item.is_bought) {
    item.is_bought = false;
    item.actual_amt = 0;
    item.bought_at = null;
    persistLocalData();
    renderContentArea();
    showToast("Done");
  } else {
    pendingSettleAlc = null;
    pendingShopItem = item;
    openPriceModal(item.item_nm, item.actual_amt > 0 ? item.actual_amt : (item.est_amt || 0), true);
  }
}

function onPriceModalInput(input) {
  const cur = parseCleanNumber(input.value);
  input.value = cur > 0 ? formatNumberToIdr(cur) : "";
}

function onShopAmtInput(input) {
  const cur = parseCleanNumber(input.value);
  input.value = cur > 0 ? formatNumberToIdr(cur) : "";
}

function openPriceModal(titleText, rawAmt, showDeleteBtn) {
  const modal = document.getElementById("price-modal");
  document.getElementById("modal-item-name").textContent = titleText || "";

  const delBtn = modal.querySelector(".btn-icon-danger");
  if (delBtn) delBtn.style.display = showDeleteBtn ? "inline-flex" : "none";

  const input = document.getElementById("modal-price-input");
  input.value = rawAmt > 0 ? formatNumberToIdr(rawAmt) : "";

  modal.classList.add("open");
  setModalLock(true);
  input.focus();
  input.select();
}

function closePriceModal() {
  document.getElementById("price-modal").classList.remove("open");
  pendingShopItem = null;
  pendingSettleAlc = null;
  setModalLock(false);
}

function deleteFromPriceModal() {
  if (!pendingShopItem) return;
  const list = getArr("shopping");
  const idx = list.findIndex(x => x.id === pendingShopItem.id);
  if (idx !== -1) {
    list.splice(idx, 1);
    persistLocalData();
    renderContentArea();
    showToast("Deleted");
  }
  closePriceModal();
}

function submitPriceModal() {
  const input = document.getElementById("modal-price-input");
  const actualAmt = parseCleanNumber(input.value);

  if (pendingSettleAlc) {
    const alc = pendingSettleAlc;
    const finalAmt = actualAmt > 0 ? actualAmt : Number(alc.amt || 0);
    if (finalAmt <= 0) {
      showToast("Amount required");
      return;
    }
    const pktId = `ALC|${alc.alc_no}|${alc.period}`;
    const list = getArr("shopping");
    const existing = list.find(x => x.id === pktId);
    if (existing) {
      existing.is_bought = true;
      existing.actual_amt = finalAmt;
      existing.bought_at = new Date().toISOString();
    } else {
      list.unshift({
        id: pktId,
        item_nm: alc.alc_nm,
        ctgr_cd: alc.trsc_cd || "0120",
        est_amt: Number(alc.amt || 0),
        actual_amt: finalAmt,
        is_bought: true,
        bought_at: new Date().toISOString(),
        rmk: ""
      });
    }
    persistLocalData();
    renderContentArea();
    closePriceModal();
    showToast(`Recorded: ${fmtRupiah(finalAmt)}`);
    return;
  }

  if (!pendingShopItem) return;
  pendingShopItem.is_bought = true;
  pendingShopItem.actual_amt = actualAmt > 0 ? actualAmt : pendingShopItem.est_amt;
  pendingShopItem.bought_at = new Date().toISOString();

  persistLocalData();
  renderContentArea();
  closePriceModal();
  showToast(`Recorded: ${fmtRupiah(pendingShopItem.actual_amt)}`);
}

function adjustPriceInput(delta) {
  const input = document.getElementById("modal-price-input");
  const cur = parseCleanNumber(input.value);
  const next = Math.max(0, cur + delta);
  input.value = next > 0 ? formatNumberToIdr(next) : "";
}

// ==========================================
// Menu 2: Budget & Bills (Combined)
// ==========================================
function getLocalPendingSpentForCategory(ctgrCd, stDt, endDt) {
  const items = getArr("shopping");
  return items.reduce((sum, it) => {
    if (!it.is_bought || !it.actual_amt || it.ctgr_cd !== ctgrCd) return sum;
    if (stDt && endDt && it.bought_at) {
      const dtOnly = String(it.bought_at).split("T")[0];
      if (dtOnly < stDt || dtOnly > endDt) return sum;
    }
    return sum + (Number(it.actual_amt) || 0);
  }, 0);
}

function isAllocationQueuedLocally(alc) {
  if (!alc) return false;
  const pktId = `ALC|${alc.alc_no}|${alc.period}`;
  return getArr("shopping").some(it => it.id === pktId && it.is_bought && Number(it.actual_amt) > 0);
}

function isAllocationSettled(alc) {
  if (!alc) return false;
  return Boolean(alc.is_settled) || isAllocationQueuedLocally(alc);
}

function formatDayMonth(dStr) {
  if (!dStr) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const parts = String(dStr).split("T")[0].split("-");
  if (parts.length !== 3) return dStr;
  const day = Number(parts[2]);
  const mon = months[Number(parts[1]) - 1] || parts[1];
  return `${day} ${mon}`;
}

function renderBudgetView(bLabels) {
  const bdgt = appData.budget;
  const bdgtItems = (bdgt && Array.isArray(bdgt.items)) ? bdgt.items : [];
  const alcs = getArr("allocations");

  const cycleMeta = bdgt && bdgt.st_dt && bdgt.end_dt
    ? `${formatDayMonth(bdgt.st_dt)} - ${formatDayMonth(bdgt.end_dt)}`
    : "";

  const budgetHtml = bdgtItems.length === 0
    ? `<div class="empty-state"><p>${escapeHtml(bLabels.empty_budget || "--")}</p></div>`
    : `<div class="budget-stack">${bdgtItems.map(item => {
        const lmt = Number(item.lmt_amt) || 0;
        const dbSpent = Number(item.spent_amt) || 0;
        const localDelta = getLocalPendingSpentForCategory(item.ctgr_cd, bdgt.st_dt, bdgt.end_dt);
        const liveSpent = dbSpent + localDelta;
        const remaining = lmt - liveSpent;
        const pct = lmt > 0 ? Math.min(100, Math.round((liveSpent / lmt) * 100)) : 0;
        const stateCls = remaining < 0 ? "over" : (pct >= 80 ? "warn" : "");

        return `
          <div class="budget-card">
            <div class="budget-card-top">
              <div class="budget-cat-group">
                <span class="budget-cat-name">${escapeHtml(item.ctgr_nm || item.ctgr_cd)}</span>
                <span class="budget-cat-sub">${escapeHtml(bLabels.limit_prefix || "Limit")} ${fmtRupiah(lmt)}</span>
              </div>
              <div class="budget-rem-wrap">
                <span class="budget-rem-label">${escapeHtml(bLabels.remaining_prefix || "Left")}</span>
                <span class="budget-rem-amt ${stateCls}">${fmtRupiah(remaining)}</span>
              </div>
            </div>
            <div class="budget-bar-track">
              <div class="budget-bar-fill ${stateCls}" style="width: ${pct}%"></div>
            </div>
            <div class="budget-card-foot">
              <span>${escapeHtml(bLabels.spent_prefix || "Used")} ${fmtRupiah(liveSpent)}${localDelta > 0 ? `<span class="budget-local-pill">+${formatNumberToIdr(localDelta)}</span>` : ""}</span>
              <span class="budget-pct-pill">${pct}%</span>
            </div>
          </div>
        `;
      }).join("")}</div>`;

  // Only hide bills already settled in DB; keep locally queued bills visible until backend sync clears them
  const visibleAlcs = [...alcs]
    .filter(a => !a.is_settled)
    .sort((a, b) => {
      const qa = isAllocationQueuedLocally(a) ? 1 : 0;
      const qb = isAllocationQueuedLocally(b) ? 1 : 0;
      if (qa !== qb) return qa - qb;
      return (Number(a.due_day) || 0) - (Number(b.due_day) || 0);
    });

  const billsHtml = visibleAlcs.length === 0
    ? `<div class="empty-state" style="padding:20px 12px;"><p>All monthly bills settled</p></div>`
    : `<div class="bills-group-card">${visibleAlcs.map(alc => {
        const queued = isAllocationQueuedLocally(alc);
        return `
          <div class="bill-row ${queued ? "paid" : "actionable"}" onclick="openSettleAllocation('${escapeHtml(alc.alc_no)}')">
            <div class="bill-day-badge">
              <span class="bill-day-num">${String(alc.due_day || "-").padStart(2, "0")}</span>
              <span class="bill-day-lbl">${escapeHtml(bLabels.due_prefix || "Day")}</span>
            </div>
            <div class="bill-info">
              <div class="bill-name">${escapeHtml(alc.alc_nm)}</div>
              <div class="bill-amt">${fmtRupiah(alc.amt)}</div>
            </div>
            ${queued
              ? `<span class="bill-paid-pill"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>Queued</span>`
              : `<button type="button" class="bill-pay-btn" onclick="event.stopPropagation(); openSettleAllocation('${escapeHtml(alc.alc_no)}')">${escapeHtml(bLabels.settle_confirm || "Pay")}</button>`
            }
          </div>
        `;
      }).join("")}</div>`;

  return `
    <div class="section-head-row">
      <span class="section-head-title">${escapeHtml(bLabels.section_budget || "Daily Budget")}</span>
      ${cycleMeta ? `<span class="section-head-meta">${escapeHtml(cycleMeta)}</span>` : ""}
    </div>
    ${budgetHtml}

    <div class="section-head-row spaced">
      <span class="section-head-title">${escapeHtml(bLabels.section_bills || "Monthly Bills")}</span>
      <span class="section-head-meta">${visibleAlcs.filter(a => !isAllocationQueuedLocally(a)).length}</span>
    </div>
    ${billsHtml}
  `;
}

function openSettleAllocation(alcNo) {
  const alc = getArr("allocations").find(a => a.alc_no === alcNo);
  if (!alc || alc.is_settled) return;
  const pktId = `ALC|${alc.alc_no}|${alc.period}`;
  const queuedItem = getArr("shopping").find(it => it.id === pktId);
  const initAmt = queuedItem && Number(queuedItem.actual_amt) > 0 ? Number(queuedItem.actual_amt) : Number(alc.amt || 0);
  pendingShopItem = null;
  pendingSettleAlc = alc;
  openPriceModal(alc.alc_nm, initAmt, false);
}

// ==========================================
// Menu 3: Pact (Pure PCT Daily Routines)
// ==========================================
function renderTasksView(tLabels) {
  const items = getArr("tasks").filter(t => t.type === "PCT");
  const doneCount = items.filter(t => t.is_done).length;

  return `
    <div class="section-head-row">
      <span class="section-head-title">${escapeHtml(tLabels.chip_anytime || "Today")}</span>
      <span class="section-head-meta">${doneCount}/${items.length}</span>
    </div>

    <div class="compact-list">
      ${items.length === 0 ? `<div class="empty-state"><p>--</p></div>` : items.map(t => {
        const tmChip = (t.st_tm || t.end_tm)
          ? `<span class="meta-chip font-mono">${escapeHtml(t.st_tm || "")}${t.end_tm ? "–" + escapeHtml(t.end_tm) : ""}</span>`
          : "";
        return `
          <div class="compact-card ${t.is_done ? "completed" : ""}">
            <button class="custom-check-btn ${t.is_done ? "checked" : ""}" onclick="toggleTask('${escapeHtml(t.id)}')">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
            <div class="card-main-info" onclick="openCardActionModal('tasks', '${escapeHtml(t.id)}')">
              <div class="card-title-row">
                <span class="card-title">${escapeHtml(t.title)}</span>
                ${tmChip}
              </div>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function toggleTask(id) {
  const task = getArr("tasks").find(x => x.id === id);
  if (!task) return;
  task.is_done = !task.is_done;
  task.done_at = task.is_done ? new Date().toISOString() : null;
  persistLocalData();
  renderContentArea();
  showToast(task.is_done ? "Done" : "Pending");
}

// ==========================================
// Menu 4: Reminders (Pocket-Only Encrypted Notes & Deadlines)
// ==========================================
function setRemFilter(f) {
  remFilter = f;
  renderContentArea();
}

function getReminderTimeBadge(rem) {
  if (!rem.due_dt && !rem.due_tm) return null;

  const now = new Date();
  const todayStr = getLocalDateStr(now);
  const effectiveDt = rem.due_dt || todayStr;
  const isToday = effectiveDt === todayStr;

  let cls = "";
  let label = "";

  if (rem.due_tm) {
    const [hh, mm] = String(rem.due_tm).split(":").map(Number);
    const [yy, mo, dd] = effectiveDt.split("-").map(Number);
    if (yy && mo && dd && !isNaN(hh) && !isNaN(mm)) {
      const target = new Date(yy, mo - 1, dd, hh, mm, 0, 0);
      const diffMin = Math.round((target - now) / 60000);
      if (!rem.is_done) {
        if (diffMin < 0) cls = "overdue";
        else if (diffMin <= 60) cls = "soon";
      }
      if (isToday) {
        if (!rem.is_done && diffMin >= 0 && diffMin <= 60) {
          label = `${rem.due_tm} · ${diffMin}m`;
        } else if (!rem.is_done && diffMin < 0) {
          label = `${rem.due_tm} · Late`;
        } else {
          label = rem.due_tm;
        }
      } else {
        label = `${formatDayMonth(effectiveDt)} · ${rem.due_tm}`;
      }
    } else {
      label = isToday ? rem.due_tm : `${formatDayMonth(effectiveDt)} · ${rem.due_tm}`;
    }
  } else {
    if (!rem.is_done && effectiveDt < todayStr) cls = "overdue";
    label = isToday ? "Today" : formatDayMonth(effectiveDt);
  }

  return { label, cls };
}

function renderRemindersView(rLabels) {
  const list = getArr("reminders");
  const filtered = list.filter(r => {
    if (remFilter === "pending") return !r.is_done;
    if (remFilter === "done") return r.is_done;
    return true;
  });

  const pendingCnt = list.filter(r => !r.is_done).length;

  return `
    <div class="compact-top-bar">
      <div class="filter-pills">
        <button class="pill-btn ${remFilter === "all" ? "active" : ""}" onclick="setRemFilter('all')">${escapeHtml(rLabels.filter_all || "All")}</button>
        <button class="pill-btn ${remFilter === "pending" ? "active" : ""}" onclick="setRemFilter('pending')">${escapeHtml(rLabels.filter_pending || "Pending")}</button>
        <button class="pill-btn ${remFilter === "done" ? "active" : ""}" onclick="setRemFilter('done')">${escapeHtml(rLabels.filter_done || "Done")}</button>
      </div>
      <div class="header-action-btns">
        <span class="badge-count">${pendingCnt}</span>
        <button class="btn-icon-action primary" onclick="openAddReminderModal()" title="Add" aria-label="Add">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>
    </div>

    <div class="compact-list">
      ${filtered.length === 0 ? `<div class="empty-state"><p>${escapeHtml(rLabels.empty_state || "--")}</p></div>` : filtered.map(r => {
        const badge = getReminderTimeBadge(r);
        return `
          <div class="rem-card ${r.is_done ? "completed" : ""}">
            <button type="button" class="custom-check-btn ${r.is_done ? "checked" : ""}" onclick="toggleReminder('${escapeHtml(r.id)}')">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
            <div class="rem-body" onclick="openCardActionModal('reminders', '${escapeHtml(r.id)}')">
              <div class="rem-top-row">
                <span class="rem-title">${escapeHtml(r.title)}</span>
                ${badge ? `<span class="rem-time-pill ${badge.cls}">${escapeHtml(badge.label)}</span>` : ""}
              </div>
              ${r.note ? `<div class="rem-note-sub">${escapeHtml(r.note)}</div>` : ""}
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function toggleReminder(id) {
  const rem = getArr("reminders").find(x => x.id === id);
  if (!rem) return;
  rem.is_done = !rem.is_done;
  rem.done_at = rem.is_done ? new Date().toISOString() : null;
  persistLocalData();
  renderContentArea();
  showToast(rem.is_done ? "Done" : "Pending");
}

// ==========================================
// Menu 4: Blueprint (Hero + Collapsible Milestones, Check-Off Only)
// ==========================================
function toggleBlpMilestone(msNo) {
  if (expandedBlpMs.has(msNo)) {
    expandedBlpMs.delete(msNo);
  } else {
    expandedBlpMs.add(msNo);
  }
  renderContentArea();
}

function renderBlueprintView(blpLabels) {
  const plans = getArr("blueprint");
  if (plans.length === 0) {
    return `<div class="empty-state"><p>${escapeHtml(blpLabels.empty_state || "--")}</p></div>`;
  }

  // Open only the first milestone by default so the screen stays calm & scannable
  if (!blpAccordionInit) {
    const firstMs = plans[0]?.milestones?.[0]?.ms_no;
    if (firstMs) expandedBlpMs.add(firstMs);
    blpAccordionInit = true;
  }

  return plans.map(plan => {
    const mss = plan.milestones || [];
    let planTotal = 0;
    let planDone = 0;
    let pendingLeft = 0;

    mss.forEach(ms => {
      const itms = ms.items || [];
      const localChecked = itms.filter(i => i.is_done).length;
      const msTotal = Number(ms.total_cnt) > 0 ? Number(ms.total_cnt) : itms.length;
      const msDone = (Number(ms.done_cnt) || 0) + localChecked;
      planTotal += msTotal;
      planDone += msDone;
      pendingLeft += (itms.length - localChecked);
    });

    const planPct = planTotal > 0 ? Math.min(100, Math.round((planDone / planTotal) * 100)) : 0;

    return `
      <div class="blp-plan-hero">
        <div class="blp-hero-top">
          <div>
            <div class="blp-hero-title">${escapeHtml(plan.title)}</div>
            <div class="blp-hero-sub">${planDone}/${planTotal} done · ${pendingLeft} left${plan.end_dt ? " · " + formatShortDate(plan.end_dt) : ""}</div>
          </div>
          <span class="blp-hero-pct">${planPct}%</span>
        </div>
        <div class="blp-hero-track">
          <div class="blp-hero-fill" style="width: ${planPct}%"></div>
        </div>
      </div>

      <div class="blp-ms-stack">
        ${mss.map(ms => {
          const itms = ms.items || [];
          const localChecked = itms.filter(i => i.is_done).length;
          const msTotal = Number(ms.total_cnt) > 0 ? Number(ms.total_cnt) : itms.length;
          const msDone = (Number(ms.done_cnt) || 0) + localChecked;
          const msPct = msTotal > 0 ? Math.min(100, Math.round((msDone / msTotal) * 100)) : 0;
          const isOpen = expandedBlpMs.has(ms.ms_no);

          return `
            <div class="blp-ms-card ${isOpen ? "open" : ""}">
              <button type="button" class="blp-ms-trigger" onclick="toggleBlpMilestone('${escapeHtml(ms.ms_no)}')">
                <div class="blp-ms-left">
                  <div class="blp-ms-title">${escapeHtml(ms.title)}</div>
                  <div class="blp-ms-meta">
                    <div class="blp-ms-mini-bar"><div class="blp-ms-mini-fill" style="width:${msPct}%"></div></div>
                    <span>${msDone}/${msTotal}</span>
                    ${ms.end_dt ? `<span>· ${formatShortDate(ms.end_dt)}</span>` : ""}
                  </div>
                </div>
                <svg class="blp-ms-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              <div class="blp-ms-body">
                ${itms.map(it => `
                  <div class="blp-itm-row ${it.is_done ? "completed" : ""}" onclick="toggleBlueprintItem('${escapeHtml(plan.plan_no)}', '${escapeHtml(ms.ms_no)}', '${escapeHtml(it.itm_no)}')">
                    <button type="button" class="custom-check-btn ${it.is_done ? "checked" : ""}">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><polyline points="20 6 9 17 4 12"/></svg>
                    </button>
                    <span class="blp-itm-title">${escapeHtml(it.title)}</span>
                  </div>
                `).join("")}
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }).join("");
}

function toggleBlueprintItem(planNo, msNo, itmNo) {
  const plan = getArr("blueprint").find(p => p.plan_no === planNo);
  if (!plan) return;
  const ms = (plan.milestones || []).find(m => m.ms_no === msNo);
  if (!ms) return;
  const itm = (ms.items || []).find(i => i.itm_no === itmNo);
  if (!itm) return;

  itm.is_done = !itm.is_done;
  itm.done_at = itm.is_done ? new Date().toISOString() : null;
  persistLocalData();
  renderContentArea();
  showToast(itm.is_done ? "Checked" : "Unchecked");
}

// ==========================================
// Menu 5: Assets (Quick Actions + Queue + Bottom-Sheet Modal)
// ==========================================
function getFilteredAstInstruments(acc, trscTyp) {
  const all = getArr("ast_instruments");
  return all.filter(inst => {
    if (acc && acc.ccy && inst.ccy && inst.ccy !== acc.ccy) return false;
    if (trscTyp === "DIV") {
      return inst.ast_typ === "ID_STOCK" || inst.ast_typ === "US_STOCK";
    }
    return true;
  });
}

function syncAstFormDefaults() {
  const accs = getArr("ast_accounts");
  if (!astFormState.acc_no || !accs.some(a => a.acc_no === astFormState.acc_no)) {
    astFormState.acc_no = accs[0]?.acc_no || "";
  }
  const activeAcc = accs.find(a => a.acc_no === astFormState.acc_no);
  const insts = getFilteredAstInstruments(activeAcc, astFormState.trsc_typ);
  if (!astFormState.ast_cd || !insts.some(i => i.ast_cd === astFormState.ast_cd)) {
    astFormState.ast_cd = insts[0]?.ast_cd || "";
  }
  if (!astFormState.trsc_dt) {
    astFormState.trsc_dt = getLocalDateTimeStr();
  }
}

function computeAstOrderPreview() {
  const prc = parseDecimalStr(astFormState.prc);
  const qty = parseDecimalStr(astFormState.qty);
  const fee = parseDecimalStr(astFormState.fee_amt);
  const tax = parseDecimalStr(astFormState.tax_amt);

  let gross = parseDecimalStr(astFormState.amt);
  if (!astFormState.amtManual) {
    gross = prc * qty;
  }

  let net = gross;
  if (astFormState.trsc_typ === "BUY") net = gross + fee + tax;
  else if (astFormState.trsc_typ === "SELL" || astFormState.trsc_typ === "DIV") net = gross - fee - tax;

  return { gross, net };
}

function setAstFilter(f) {
  astFilter = f;
  renderContentArea();
}

function renderAssetsView(aLabels) {
  const accs = getArr("ast_accounts");
  const orders = getArr("ast_orders");
  const filtered = orders.filter(o => astFilter === "all" ? true : o.trsc_typ === astFilter);

  return `
    <div class="compact-top-bar">
      <div class="filter-pills">
        <button class="pill-btn ${astFilter === "all" ? "active" : ""}" onclick="setAstFilter('all')">All</button>
        <button class="pill-btn ${astFilter === "BUY" ? "active" : ""}" onclick="setAstFilter('BUY')">${escapeHtml(aLabels.tab_buy || "Buy")}</button>
        <button class="pill-btn ${astFilter === "SELL" ? "active" : ""}" onclick="setAstFilter('SELL')">${escapeHtml(aLabels.tab_sell || "Sell")}</button>
        <button class="pill-btn ${astFilter === "DIV" ? "active" : ""}" onclick="setAstFilter('DIV')">${escapeHtml(aLabels.tab_div || "Div")}</button>
      </div>
      <div class="header-action-btns">
        <span class="badge-count">${orders.length}</span>
        <button class="btn-icon-action primary" onclick="openAddAssetModal('BUY')" title="Add" aria-label="Add">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>
    </div>

    <div class="ast-quick-bar">
      <button type="button" class="ast-quick-btn buy" onclick="openAddAssetModal('BUY')">+ ${escapeHtml(aLabels.tab_buy || "Buy")}</button>
      <button type="button" class="ast-quick-btn sell" onclick="openAddAssetModal('SELL')">+ ${escapeHtml(aLabels.tab_sell || "Sell")}</button>
      <button type="button" class="ast-quick-btn div" onclick="openAddAssetModal('DIV')">+ ${escapeHtml(aLabels.tab_div || "Dividend")}</button>
    </div>

    <div class="section-head-row">
      <span class="section-head-title">${escapeHtml(aLabels.queue_title || "Pending Sync Queue")}</span>
      <span class="section-head-meta">${filtered.length}</span>
    </div>

    <div class="compact-list">
      ${filtered.length === 0 ? `<div class="empty-state"><p>${escapeHtml(aLabels.empty_queue || "--")}</p></div>` : filtered.map(o => {
        const acc = accs.find(a => a.acc_no === o.acc_no);
        const oCcy = o.ccy || acc?.ccy || "IDR";
        const grossN = parseDecimalStr(o.amt) || (parseDecimalStr(o.prc) * parseDecimalStr(o.qty));
        const feeN = parseDecimalStr(o.fee_amt);
        const taxN = parseDecimalStr(o.tax_amt);
        const netN = o.trsc_typ === "BUY" ? (grossN + feeN + taxN) : (grossN - feeN - taxN);
        return `
          <div class="ast-queue-card ${escapeHtml(o.trsc_typ)}" onclick="openCardActionModal('ast_orders', '${escapeHtml(o.id)}')">
            <span class="ast-type-pill ${escapeHtml(o.trsc_typ)}">${escapeHtml(o.trsc_typ)}</span>
            <div class="card-main-info">
              <div class="card-title-row">
                <span class="card-title font-mono">${escapeHtml(o.ast_cd)}</span>
                <span class="meta-chip">${escapeHtml(acc ? acc.acc_nm : o.acc_no)}</span>
              </div>
              <div style="font-size:11px; color:var(--text-muted); margin-top:3px;" class="font-mono">
                ${o.trsc_typ === "DIV" ? `Gross ${fmtMoney(grossN, oCcy)}` : `${escapeHtml(o.qty)} @ ${escapeHtml(o.prc)}`} · ${formatShortDate(o.trsc_dt)}
              </div>
            </div>
            <div class="card-price-badge">
              <div class="actual-price">${fmtMoney(netN, oCcy)}</div>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function openAddAssetModal(defaultTyp) {
  const accs = getArr("ast_accounts");
  if (accs.length === 0) {
    showToast("Sync first to load accounts");
    return;
  }
  astFormState.trsc_typ = defaultTyp || "BUY";
  astFormState.prc = "";
  astFormState.qty = "";
  astFormState.amt = "";
  astFormState.amtManual = false;
  astFormState.fee_amt = "";
  astFormState.tax_amt = "";
  astFormState.rmk = "";
  astFormState.trsc_dt = getLocalDateTimeStr();

  renderAssetSheetBody();
  document.getElementById("add-asset-modal").classList.add("open");
  setModalLock(true);
}

function closeAddAssetModal() {
  document.getElementById("add-asset-modal").classList.remove("open");
  setModalLock(false);
}

function renderAssetSheetBody() {
  const body = document.getElementById("add-asset-sheet-body");
  if (!body) return;
  syncAstFormDefaults();

  const aLabels = getLabels("assets");
  const accs = getArr("ast_accounts");
  const activeAcc = accs.find(a => a.acc_no === astFormState.acc_no);
  const ccy = activeAcc?.ccy || "IDR";
  const insts = getFilteredAstInstruments(activeAcc, astFormState.trsc_typ);
  const isDiv = astFormState.trsc_typ === "DIV";
  const { gross, net } = computeAstOrderPreview();

  const displayGross = astFormState.amtManual
    ? astFormState.amt
    : (gross > 0 ? String(ccy === "IDR" ? Math.round(gross) : Number(gross.toFixed(2))) : "");

  body.innerHTML = `
    <div class="ast-seg-group">
      <button type="button" class="ast-seg-btn ${astFormState.trsc_typ === "BUY" ? "active buy" : ""}" onclick="setAstOrderType('BUY')">${escapeHtml(aLabels.tab_buy || "Buy")}</button>
      <button type="button" class="ast-seg-btn ${astFormState.trsc_typ === "SELL" ? "active sell" : ""}" onclick="setAstOrderType('SELL')">${escapeHtml(aLabels.tab_sell || "Sell")}</button>
      <button type="button" class="ast-seg-btn ${astFormState.trsc_typ === "DIV" ? "active div" : ""}" onclick="setAstOrderType('DIV')">${escapeHtml(aLabels.tab_div || "Dividend")}</button>
    </div>

    <div class="ast-grid-2">
      <div class="form-group-compact">
        <label class="form-label-compact">${escapeHtml(aLabels.lbl_account || "Account")}</label>
        <select class="form-input-compact" id="ast-acc-no" onchange="onAstFieldChange('acc_no', this.value, true)">
          ${accs.map(a => `<option value="${escapeHtml(a.acc_no)}" ${a.acc_no === astFormState.acc_no ? "selected" : ""}>${escapeHtml(a.acc_nm)} (${escapeHtml(a.ccy)})</option>`).join("")}
        </select>
      </div>
      <div class="form-group-compact">
        <label class="form-label-compact">${escapeHtml(aLabels.lbl_instrument || "Asset")}</label>
        <select class="form-input-compact font-mono" id="ast-cd" onchange="onAstFieldChange('ast_cd', this.value, false)">
          ${insts.length === 0 ? `<option value="">--</option>` : insts.map(i => `<option value="${escapeHtml(i.ast_cd)}" ${i.ast_cd === astFormState.ast_cd ? "selected" : ""}>${escapeHtml(i.ast_cd)}</option>`).join("")}
        </select>
      </div>
    </div>

    <div class="ast-grid-2">
      <div class="form-group-compact">
        <label class="form-label-compact">${escapeHtml(isDiv ? "Rate / Share" : (aLabels.lbl_price || "Price"))} (${escapeHtml(ccy)})</label>
        <input type="text" inputmode="decimal" class="form-input-compact font-mono" id="ast-prc" value="${escapeHtml(astFormState.prc)}" placeholder="0" oninput="onAstFieldChange('prc', this.value, false)">
      </div>
      <div class="form-group-compact">
        <label class="form-label-compact">${escapeHtml(aLabels.lbl_qty || "Quantity")}</label>
        <input type="text" inputmode="decimal" class="form-input-compact font-mono" id="ast-qty" value="${escapeHtml(astFormState.qty)}" placeholder="0" oninput="onAstFieldChange('qty', this.value, false)">
      </div>
    </div>

    <div class="form-group-compact">
      <label class="form-label-compact">${escapeHtml(aLabels.lbl_gross || "Gross Amount")} (${escapeHtml(ccy)})</label>
      <input type="text" inputmode="decimal" class="form-input-compact font-mono" id="ast-amt" value="${escapeHtml(displayGross)}" placeholder="0" oninput="onAstFieldChange('amt', this.value, false)">
    </div>

    <div class="ast-grid-2">
      <div class="form-group-compact">
        <label class="form-label-compact">${escapeHtml(aLabels.lbl_fee || "Fee (Manual)")}</label>
        <input type="text" inputmode="decimal" class="form-input-compact font-mono" id="ast-fee" value="${escapeHtml(astFormState.fee_amt)}" placeholder="0" oninput="onAstFieldChange('fee_amt', this.value, false)">
      </div>
      <div class="form-group-compact">
        <label class="form-label-compact">${escapeHtml(aLabels.lbl_tax || "Tax (Manual)")}</label>
        <input type="text" inputmode="decimal" class="form-input-compact font-mono" id="ast-tax" value="${escapeHtml(astFormState.tax_amt)}" placeholder="0" oninput="onAstFieldChange('tax_amt', this.value, false)">
      </div>
    </div>

    <div class="ast-grid-2">
      <div class="form-group-compact">
        <label class="form-label-compact">${escapeHtml(aLabels.lbl_date || "Date")}</label>
        <input type="datetime-local" class="form-input-compact font-mono" id="ast-dt" value="${escapeHtml(astFormState.trsc_dt)}" onchange="onAstFieldChange('trsc_dt', this.value, false)">
      </div>
      <div class="form-group-compact">
        <label class="form-label-compact">${escapeHtml(aLabels.lbl_rmk || "Remark")}</label>
        <input type="text" class="form-input-compact" id="ast-rmk" value="${escapeHtml(astFormState.rmk)}" oninput="onAstFieldChange('rmk', this.value, false)">
      </div>
    </div>

    <div class="ast-net-bar">
      <span>Net (${escapeHtml(ccy)})</span>
      <span class="ast-net-val" id="ast-net-preview">${fmtMoney(net, ccy)}</span>
    </div>

    <div class="modal-btn-row">
      <button type="button" class="btn-modal-cancel" onclick="closeAddAssetModal()">Cancel</button>
      <button type="button" class="btn-modal-submit" onclick="submitAstOrder()">${escapeHtml(aLabels.btn_queue || "Queue Order")}</button>
    </div>
  `;
}

function setAstOrderType(typ) {
  astFormState.trsc_typ = typ;
  astFormState.amtManual = false;
  astFormState.amt = "";
  astFormState.prc = "";
  astFormState.qty = "";
  astFormState.fee_amt = "";
  astFormState.tax_amt = "";
  renderAssetSheetBody();
}

function onAstFieldChange(field, val, shouldRerender) {
  astFormState[field] = val;
  if (field === "amt") {
    astFormState.amtManual = String(val || "").trim() !== "";
  }
  if (field === "prc" || field === "qty") {
    if (!astFormState.amtManual) {
      const acc = getArr("ast_accounts").find(a => a.acc_no === astFormState.acc_no);
      const ccy = acc?.ccy || "IDR";
      const g = parseDecimalStr(astFormState.prc) * parseDecimalStr(astFormState.qty);
      const amtEl = document.getElementById("ast-amt");
      if (amtEl) {
        amtEl.value = g > 0 ? String(ccy === "IDR" ? Math.round(g) : Number(g.toFixed(2))) : "";
      }
    }
  }
  if (shouldRerender) {
    renderAssetSheetBody();
    return;
  }
  const acc = getArr("ast_accounts").find(a => a.acc_no === astFormState.acc_no);
  const ccy = acc?.ccy || "IDR";
  const { net } = computeAstOrderPreview();
  const netEl = document.getElementById("ast-net-preview");
  if (netEl) netEl.textContent = fmtMoney(net, ccy);
}

function submitAstOrder() {
  const acc = getArr("ast_accounts").find(a => a.acc_no === astFormState.acc_no);
  const inst = getArr("ast_instruments").find(i => i.ast_cd === astFormState.ast_cd);
  if (!acc || !inst) {
    showToast("Select account & asset");
    return;
  }

  const trscTyp = astFormState.trsc_typ;
  const prcN = parseDecimalStr(astFormState.prc);
  const qtyN = parseDecimalStr(astFormState.qty);
  const feeStr = String(astFormState.fee_amt || "").replace(/,/g, "").trim() || "0";
  const taxStr = String(astFormState.tax_amt || "").replace(/,/g, "").trim() || "0";

  let amtStr = String(astFormState.amt || "").replace(/,/g, "").trim();
  if (!amtStr && prcN > 0 && qtyN > 0) {
    const g = prcN * qtyN;
    amtStr = acc.ccy === "IDR" ? String(Math.round(g)) : g.toFixed(2);
  }

  if (trscTyp === "DIV") {
    if (parseDecimalStr(amtStr) <= 0) {
      showToast("Rate & Qty or Gross required");
      return;
    }
  } else {
    if (prcN <= 0 || qtyN <= 0) {
      showToast("Price & quantity required");
      return;
    }
  }

  getArr("ast_orders").unshift({
    id: "ord-" + Date.now(),
    trsc_typ: trscTyp,
    acc_no: acc.acc_no,
    ast_cd: inst.ast_cd,
    ast_typ: inst.ast_typ,
    ccy: acc.ccy,
    trsc_dt: astFormState.trsc_dt || getLocalDateTimeStr(),
    prc: String(astFormState.prc || "0").replace(/,/g, "").trim() || "0",
    qty: String(astFormState.qty || "0").replace(/,/g, "").trim() || "0",
    amt: amtStr,
    fee_amt: feeStr,
    tax_amt: taxStr,
    rmk: (astFormState.rmk || "").trim()
  });

  closeAddAssetModal();
  persistLocalData();
  renderContentArea();
  showToast("Queued");
}

// ==========================================
// Menu 6: Catalysts (Date-Grouped Agenda Timeline, Next 30 Days)
// ==========================================
function setCtlFilter(f) {
  ctlFilter = f;
  renderContentArea();
}

function formatCatalystDayHeader(dateStr) {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const parts = String(dateStr || "").split("T")[0].split("-");
  if (parts.length !== 3) return dateStr || "-";
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]}`;
}

function renderCatalystsView(cLabels) {
  const list = getArr("catalysts");
  const filtered = list.filter(c => {
    if (ctlFilter === "high") return c.lvl === "HIGH";
    if (ctlFilter === "holiday") return c.typ === "HOLIDAY";
    if (ctlFilter === "market") return c.typ !== "HOLIDAY";
    return true;
  });

  // Group chronologically by YYYY-MM-DD so same-day events share one sleek date header
  const dayGroups = [];
  const groupMap = new Map();
  filtered.forEach(c => {
    const key = String(c.date || "").split("T")[0] || "TBD";
    if (!groupMap.has(key)) {
      const grp = { date: key, items: [] };
      groupMap.set(key, grp);
      dayGroups.push(grp);
    }
    groupMap.get(key).items.push(c);
  });

  return `
    <div class="compact-top-bar">
      <div class="filter-pills">
        <button class="pill-btn ${ctlFilter === "all" ? "active" : ""}" onclick="setCtlFilter('all')">All</button>
        <button class="pill-btn ${ctlFilter === "high" ? "active" : ""}" onclick="setCtlFilter('high')">High</button>
        <button class="pill-btn ${ctlFilter === "market" ? "active" : ""}" onclick="setCtlFilter('market')">Market</button>
        <button class="pill-btn ${ctlFilter === "holiday" ? "active" : ""}" onclick="setCtlFilter('holiday')">Holiday</button>
      </div>
      <div class="header-action-btns">
        <span class="badge-count">${filtered.length}</span>
      </div>
    </div>

    ${dayGroups.length === 0 ? `<div class="empty-state"><p>${escapeHtml(cLabels.empty_state || "--")}</p></div>` : `
      <div class="ctl-timeline">
        ${dayGroups.map(grp => {
          const diff = getDaysRemaining(grp.date);
          const diffBadge = diff !== null
            ? (diff === 0 ? "TODAY" : (diff > 0 ? `D-${diff}` : `${Math.abs(diff)}d ago`))
            : "-";
          const badgeCls = diff === 0 ? "today" : (diff !== null && diff > 0 && diff <= 3 ? "soon" : "");

          return `
            <div class="ctl-day-block">
              <div class="ctl-day-head">
                <span class="ctl-day-label ${diff === 0 ? "today" : ""}">${escapeHtml(formatCatalystDayHeader(grp.date))}</span>
                <span class="countdown-badge ${badgeCls}">${diffBadge}</span>
              </div>
              <div class="ctl-day-group">
                ${grp.items.map(c => {
                  const title = c.title || c.event || "-";
                  const accentCls = c.lvl === "HIGH" ? "lvl-HIGH" : (c.typ ? `typ-${c.typ}` : "");
                  return `
                    <div class="ctl-row" onclick="openCardActionModal('catalysts', '${escapeHtml(c.id)}')">
                      <div class="ctl-accent ${escapeHtml(accentCls)}"></div>
                      <div class="ctl-row-body">
                        <div class="ctl-meta-line">
                          <div class="ctl-meta-left">
                            <span class="ctl-ticker">${escapeHtml(c.ticker || "-")}</span>
                            ${c.time ? `<span class="ctl-time-inline">${escapeHtml(c.time)} WIB</span>` : ""}
                            ${c.typ ? `<span class="ctl-typ-dot">· ${escapeHtml(c.typ)}</span>` : ""}
                          </div>
                          ${c.src_url ? `
                            <a class="ctl-ext-icon-btn" href="${escapeHtml(c.src_url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" aria-label="Open link">
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                            </a>
                          ` : ""}
                        </div>
                        <div class="ctl-title">${escapeHtml(title)}</div>
                        ${c.note ? `<div class="ctl-note">${escapeHtml(c.note)}</div>` : ""}
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `}
  `;
}

function getDaysRemaining(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).split("T")[0].split("-");
  if (parts.length !== 3) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  target.setHours(0, 0, 0, 0);
  return Math.round((target - today) / (1000 * 60 * 60 * 24));
}

// ==========================================
// Menu 7: Journal (Write-Only)
// ==========================================
const MOOD_ICONS = {
  "5": `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`,
  "4": `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`,
  "3": `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="8" y1="15" x2="16" y2="15"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`,
  "2": `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M16 16s-1.5-2-4-2-4 2-4 2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`
};

const MOOD_COLORS = {
  "5": "#f59e0b",
  "4": "#10b981",
  "3": "#6b7280",
  "2": "#ef4444"
};

function renderJournalView(jLabels) {
  const notes = getArr("journal");

  return `
    <div class="compact-top-bar">
      <div class="filter-pills">
        <span class="view-title-pill">${escapeHtml(jLabels.view_title || "Pending Sync")}</span>
      </div>
      <div class="header-action-btns">
        <span class="badge-count">${notes.length}</span>
        <button class="btn-icon-action primary" onclick="openAddEntryModal()" title="Add" aria-label="Add">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>
    </div>

    <div class="compact-list">
      ${notes.length === 0 ? `<div class="empty-state"><p>--</p></div>` : notes.map(n => {
        const d = parseEntryDate(n.date || new Date().toISOString());
        const mCd = n.moodCd || "3";
        const mColor = MOOD_COLORS[mCd] || "#6b7280";
        const mIcon = MOOD_ICONS[mCd] || MOOD_ICONS["3"];
        const jnlCd = n.jnl_cd || "01";

        return `
          <div class="entry-card" onclick="openCardActionModal('journal', '${escapeHtml(n.id)}')">
            <div class="entry-date-box">
              <span class="entry-date-day">${d.day}</span>
              <span class="entry-date-dayname">${d.dayName}</span>
            </div>
            <div class="entry-content-box">
              <div class="entry-header-row">
                <span class="entry-title">${escapeHtml(n.title && n.title !== "-" ? n.title : "Reflection")}</span>
                <div style="display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0;">
                  <span class="meta-chip font-mono">${escapeHtml(jnlCd)}</span>
                  <span class="mood-icon-badge" style="color: ${mColor};">${mIcon}</span>
                </div>
              </div>
              <div class="entry-body-text">${escapeHtml(n.content || "")}</div>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function parseEntryDate(dateStr) {
  const d = new Date(dateStr);
  const pad = n => String(n).padStart(2, "0");
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    day: isNaN(d.getDate()) ? "--" : pad(d.getDate()),
    dayName: isNaN(d.getDay()) ? "--" : days[d.getDay()]
  };
}

function selectMoodCd(cd, btn) {
  selectedMoodCd = cd;
  document.querySelectorAll(".mood-pill-btn").forEach(b => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
}

function openAddEntryModal() {
  selectedMoodCd = "5";
  document.querySelectorAll(".mood-pill-btn").forEach(b => b.classList.remove("active"));
  const defMood = document.getElementById("mood-btn-5");
  if (defMood) defMood.classList.add("active");

  const entryCtgrSelect = document.getElementById("new-entry-ctgr");
  const jnlCats = getJnlCategories();
  if (entryCtgrSelect) {
    if (entryCtgrSelect.options.length === 0) {
      entryCtgrSelect.innerHTML = jnlCats.map(c => `
        <option value="${escapeHtml(c.cd)}">${escapeHtml(c.cd)} - ${escapeHtml(c.nm)}</option>
      `).join("");
    }
    entryCtgrSelect.value = jnlCats[0]?.cd || "01";
    onEntryCtgrChange(entryCtgrSelect);
  }

  const m = appData.ui_labels?.modals || {};
  const j = getLabels("journal");
  setTxt("dyn-add-entry-title", m.add_entry_title || "New Entry");
  setTxt("dyn-add-entry-title-label", m.add_entry_title_label || "Topic");
  setPh("new-entry-title", j.placeholder_title || "Topic / Title...");
  setTxt("dyn-add-entry-content-label", m.add_entry_content_label || "Reflection");
  setPh("new-entry-content", j.placeholder_content || "Write your reflection, thoughts, or ideas...");

  document.getElementById("add-entry-modal").classList.add("open");
  setModalLock(true);
  const titleInput = document.getElementById("new-entry-title");
  if (titleInput) titleInput.focus();
}

function closeAddEntryModal() {
  document.getElementById("add-entry-modal").classList.remove("open");
  setModalLock(false);
  const titleInput = document.getElementById("new-entry-title");
  if (titleInput) titleInput.value = "";
  const contentInput = document.getElementById("new-entry-content");
  if (contentInput) contentInput.value = "";
}

function submitNewEntryItem() {
  const inputTitle = document.getElementById("new-entry-title");
  const inputContent = document.getElementById("new-entry-content");
  const inputCtgr = document.getElementById("new-entry-ctgr");

  const title = inputTitle ? inputTitle.value.trim() : "";
  const content = inputContent ? inputContent.value.trim() : "";
  const jnlCd = inputCtgr && inputCtgr.value ? inputCtgr.value : "01";

  if (!content) {
    showToast("Content cannot be empty");
    return;
  }

  const now = new Date();
  getArr("journal").unshift({
    id: "jnl-" + now.getTime(),
    title: title || "",
    content: content,
    jnl_cd: jnlCd,
    moodCd: selectedMoodCd,
    date: now.toISOString()
  });

  closeAddEntryModal();
  persistLocalData();
  renderContentArea();
  showToast("Saved");
}

// ==========================================
// Terminal Bulk Input (Cashflow)
// ==========================================
function openTerminalModal() {
  const modal = document.getElementById("terminal-modal");
  const textarea = document.getElementById("terminal-raw-input");

  modal.classList.add("open");
  setModalLock(true);
  handleTerminalInputLive();
  textarea.focus();
}

function closeTerminalModal() {
  document.getElementById("terminal-modal").classList.remove("open");
  setModalLock(false);
}

function parseTerminalCommandLines(rawText) {
  if (!rawText) return [];
  const lines = rawText.split("\n");
  const parsed = [];
  const validCategories = getCflCategories();

  const todayDate = getLocalDateStr();
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  const yesterdayDate = getLocalDateStr(yest);
  let currentDateContext = todayDate;

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) return;

    const lowerLine = trimmed.toLowerCase().replace(/:$/, "");

    if (lowerLine === "kemarin" || lowerLine === "yesterday") {
      currentDateContext = yesterdayDate;
      return;
    } else if (lowerLine === "hari ini" || lowerLine === "today") {
      currentDateContext = todayDate;
      return;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(lowerLine)) {
      currentDateContext = lowerLine;
      return;
    }

    const firstColonIdx = trimmed.indexOf(":");
    if (firstColonIdx === -1) {
      parsed.push({
        id: "err-" + idx,
        item_nm: trimmed,
        isValid: false,
        errMsg: `Invalid format: "${trimmed}"`,
        raw: trimmed
      });
      return;
    }

    const ctgrCd = trimmed.slice(0, firstColonIdx).trim();
    const itemsRaw = trimmed.slice(firstColonIdx + 1).trim();

    const isCatValid = validCategories.some(c => c.cd === ctgrCd);
    if (!isCatValid) {
      parsed.push({
        id: "err-cat-" + idx,
        item_nm: trimmed,
        isValid: false,
        errMsg: `Category code not found: #${ctgrCd}`,
        raw: trimmed
      });
      return;
    }

    const items = itemsRaw.split(",");
    items.forEach((itemStr, subIdx) => {
      const parts = itemStr.split(":").map(p => p.trim());
      const itemNm = parts[0] || "";
      const amtStr = parts[1] || "0";
      const rmk = parts[2] || "";
      const cleanAmt = parseCleanNumber(amtStr);

      if (itemNm) {
        const isDone = cleanAmt > 0;
        parsed.push({
          id: "shp-term-" + Date.now() + "-" + idx + "-" + subIdx,
          ctgr_cd: ctgrCd,
          item_nm: itemNm,
          est_amt: 0,
          actual_amt: cleanAmt,
          is_bought: isDone,
          bought_at: isDone ? currentDateContext + "T12:00:00+07:00" : null,
          rmk: rmk,
          isValid: true,
          dateContext: currentDateContext,
          raw: `${ctgrCd}: ${itemStr.trim()}`
        });
      } else {
        parsed.push({
          id: "err-" + idx + "-" + subIdx,
          item_nm: trimmed,
          isValid: false,
          errMsg: `Invalid format: "${trimmed}"`
        });
      }
    });
  });

  return parsed;
}

function handleTerminalInputLive() {
  const textarea = document.getElementById("terminal-raw-input");
  const previewBox = document.getElementById("terminal-parsed-preview");
  if (!textarea || !previewBox) return;

  const parsed = parseTerminalCommandLines(textarea.value);

  if (parsed.length === 0) {
    previewBox.innerHTML = `<div style="font-size: 11px; color: #94a3b8; padding: 6px;">Type command lines above to preview parsed items...</div>`;
    return;
  }

  previewBox.innerHTML = parsed.map(item => {
    if (!item.isValid) {
      const msg = item.errMsg || `Invalid format: "${item.item_nm}"`;
      return `
        <div class="terminal-preview-item invalid">
          <span style="color: #ef4444; font-weight: 600;">${escapeHtml(msg)}</span>
        </div>
      `;
    }
    const isDone = item.is_bought;
    return `
      <div class="terminal-preview-item">
        <div style="display: flex; align-items: center; gap: 6px; overflow: hidden;">
          <span class="meta-chip ${isDone ? "pct" : "adhoc"}">${isDone ? "Done" : "Plan"}</span>
          <span class="terminal-preview-note">${escapeHtml(item.item_nm)}</span>
          <span class="terminal-preview-code">#${escapeHtml(item.ctgr_cd)}</span>
          ${item.rmk ? `<span style="font-size: 10px; color: #64748b;">(${escapeHtml(item.rmk)})</span>` : ""}
          ${isDone ? `<span style="font-size: 10px; color: #0369a1;">${formatShortDate(item.dateContext)}</span>` : ""}
        </div>
        <span class="terminal-preview-amt">${isDone ? fmtRupiah(item.actual_amt) : "Checklist"}</span>
      </div>
    `;
  }).join("");
}

function submitTerminalBulk() {
  const textarea = document.getElementById("terminal-raw-input");
  const allParsed = parseTerminalCommandLines(textarea.value);
  const invalidItem = allParsed.find(x => !x.isValid);
  if (invalidItem) {
    showToast(invalidItem.errMsg || "Invalid format");
    return;
  }

  const parsed = allParsed.filter(x => x.isValid);
  if (parsed.length === 0) {
    showToast("Invalid format");
    return;
  }

  const list = getArr("shopping");
  parsed.forEach(it => {
    list.unshift({
      id: "shp-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      item_nm: it.item_nm,
      ctgr_cd: it.ctgr_cd,
      est_amt: 0,
      actual_amt: it.actual_amt,
      is_bought: it.is_bought,
      bought_at: it.bought_at,
      rmk: it.rmk
    });
  });

  persistLocalData();
  renderContentArea();
  closeTerminalModal();
  textarea.value = "";
  showToast("Saved");
}

// ==========================================
// Card Detail / Delete Modal
// ==========================================
function openCardActionModal(collectionKey, itemId) {
  const list = getArr(collectionKey);
  const item = list.find(x => x.id === itemId);
  if (!item) return;

  activeActionTarget = { collectionKey, itemId };

  const titleEl = document.getElementById("action-modal-title");
  const subEl = document.getElementById("action-modal-sub");
  const bodyEl = document.getElementById("action-modal-body");
  const delBtn = document.querySelector("#card-action-modal .btn-modal-danger");

  bodyEl.style.display = "none";
  bodyEl.textContent = "";

  let canDelete = true;

  if (collectionKey === "shopping") {
    const cat = getCflCategories().find(c => c.cd === item.ctgr_cd);
    titleEl.textContent = item.item_nm || "-";
    subEl.textContent = `${item.ctgr_cd || ""}${cat ? " - " + cat.nm : ""}${item.is_bought ? " · " + fmtRupiah(item.actual_amt) : " · Pending"}`;
    if (item.rmk) {
      bodyEl.textContent = item.rmk;
      bodyEl.style.display = "block";
    }
  } else if (collectionKey === "tasks") {
    titleEl.textContent = item.title || "-";
    const tm = (item.st_tm || item.end_tm) ? ` · ${item.st_tm || ""}${item.end_tm ? "–" + item.end_tm : ""}` : "";
    subEl.textContent = `${item.type || "ADHOC"}${item.due_dt ? " · " + item.due_dt : ""}${tm}`;
    if (item.type === "PCT") canDelete = false;
  } else if (collectionKey === "ast_orders") {
    const acc = getArr("ast_accounts").find(a => a.acc_no === item.acc_no);
    const ccy = item.ccy || acc?.ccy || "IDR";
    titleEl.textContent = `${item.trsc_typ} ${item.ast_cd}`;
    subEl.textContent = `${acc ? acc.acc_nm : item.acc_no} · ${item.trsc_dt || ""}`;
    bodyEl.textContent = [
      item.trsc_typ !== "DIV" ? `Price: ${item.prc} ${ccy}` : null,
      `Qty: ${item.qty}`,
      `Gross: ${item.amt} ${ccy}`,
      `Fee: ${item.fee_amt || "0"} ${ccy} | Tax: ${item.tax_amt || "0"} ${ccy}`,
      item.rmk ? `Note: ${item.rmk}` : null
    ].filter(Boolean).join("\n");
    bodyEl.style.display = "block";
  } else if (collectionKey === "catalysts") {
    titleEl.textContent = `${item.ticker || ""} — ${item.title || item.event || ""}`;
    subEl.textContent = `${item.date || ""}${item.time ? " · " + item.time : ""}${item.typ ? " · " + item.typ : ""}`;
    if (item.note) {
      bodyEl.textContent = item.note;
      bodyEl.style.display = "block";
    }
    canDelete = false;
  } else if (collectionKey === "journal") {
    titleEl.textContent = (item.title && item.title !== "-") ? item.title : "Reflection";
    const dateFormatted = item.date ? item.date.split("T")[0] : "";
    subEl.textContent = `${dateFormatted} · #${item.jnl_cd || "01"}`;
    if (item.content) {
      bodyEl.textContent = item.content;
      bodyEl.style.display = "block";
    }
  } else if (collectionKey === "reminders") {
    titleEl.textContent = item.title || "-";
    const dtPart = item.due_dt ? formatDayMonth(item.due_dt) : "";
    const tmPart = item.due_tm || "";
    const meta = [dtPart, tmPart].filter(Boolean).join(" · ");
    subEl.textContent = meta || (item.is_done ? "Done" : "Reminder");
    if (item.note) {
      bodyEl.textContent = item.note;
      bodyEl.style.display = "block";
    }
  }

  if (delBtn) delBtn.style.display = canDelete ? "block" : "none";

  document.getElementById("card-action-modal").classList.add("open");
  setModalLock(true);
}

function closeCardActionModal() {
  document.getElementById("card-action-modal").classList.remove("open");
  activeActionTarget = null;
  setModalLock(false);
}

function confirmDeleteCardItem() {
  if (!activeActionTarget) return;
  const { collectionKey, itemId } = activeActionTarget;
  const list = getArr(collectionKey);
  const idx = list.findIndex(x => x.id === itemId);
  if (idx !== -1) {
    list.splice(idx, 1);
    persistLocalData();
    renderContentArea();
    showToast("Deleted");
  }
  closeCardActionModal();
}

// ==========================================
// Add Cashflow & Add Reminder Modals
// ==========================================
function setAddShopMode(mode) {
  addShopMode = mode;
  const btnPlan = document.getElementById("btn-mode-plan");
  const btnDone = document.getElementById("btn-mode-done");
  const doneFields = document.getElementById("shop-done-fields");

  if (btnPlan && btnDone && doneFields) {
    if (mode === "done") {
      btnPlan.classList.remove("active");
      btnDone.classList.add("active");
      doneFields.style.display = "block";
      const dateInput = document.getElementById("new-shop-date");
      if (dateInput && !dateInput.value) {
        dateInput.value = getLocalDateStr();
      }
    } else {
      btnPlan.classList.add("active");
      btnDone.classList.remove("active");
      doneFields.style.display = "none";
    }
  }
}

function openAddShopModal() {
  setAddShopMode("plan");
  const ctgrSelect = document.getElementById("new-shop-ctgr");
  const cflCats = getCflCategories();
  if (ctgrSelect && cflCats.length > 0 && ctgrSelect.options.length === 0) {
    ctgrSelect.innerHTML = cflCats.map(c => `
      <option value="${escapeHtml(c.cd)}">${escapeHtml(c.cd)} - ${escapeHtml(c.nm)}</option>
    `).join("");
  }
  document.getElementById("add-shop-modal").classList.add("open");
  setModalLock(true);
  document.getElementById("new-shop-name").focus();
}

function closeAddShopModal() {
  document.getElementById("add-shop-modal").classList.remove("open");
  setModalLock(false);
  document.getElementById("new-shop-name").value = "";
  const rmkInput = document.getElementById("new-shop-rmk");
  if (rmkInput) rmkInput.value = "";
  const amtInput = document.getElementById("new-shop-amt");
  if (amtInput) amtInput.value = "";
}

function submitNewShopItem() {
  const name = document.getElementById("new-shop-name").value.trim();
  const ctgrSelect = document.getElementById("new-shop-ctgr");
  const ctgrCd = ctgrSelect ? ctgrSelect.value : "0117";
  const rmkInput = document.getElementById("new-shop-rmk");
  const rmk = rmkInput ? rmkInput.value.trim() : "";
  if (!name) return;

  const list = getArr("shopping");

  if (addShopMode === "done") {
    const amtInput = document.getElementById("new-shop-amt");
    const amt = parseCleanNumber(amtInput ? amtInput.value : 0);
    const dateInput = document.getElementById("new-shop-date");
    const dateVal = dateInput && dateInput.value ? dateInput.value : getLocalDateStr();

    list.unshift({
      id: "shp-" + Date.now(),
      item_nm: name,
      ctgr_cd: ctgrCd,
      est_amt: 0,
      actual_amt: amt,
      is_bought: true,
      bought_at: dateVal + "T12:00:00+07:00",
      rmk: rmk || ""
    });
  } else {
    list.unshift({
      id: "shp-" + Date.now(),
      item_nm: name,
      ctgr_cd: ctgrCd,
      est_amt: 0,
      actual_amt: 0,
      is_bought: false,
      bought_at: null,
      rmk: rmk || ""
    });
  }

  persistLocalData();
  renderContentArea();
  closeAddShopModal();
  showToast("Saved");
}

function openAddReminderModal() {
  document.getElementById("add-reminder-modal").classList.add("open");
  setModalLock(true);
  document.getElementById("new-rem-title").focus();
}

function closeAddReminderModal() {
  document.getElementById("add-reminder-modal").classList.remove("open");
  setModalLock(false);
  const fields = ["new-rem-title", "new-rem-date", "new-rem-time", "new-rem-note"];
  fields.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
}

function submitNewReminder() {
  const title = (document.getElementById("new-rem-title")?.value || "").trim();
  const dueDt = (document.getElementById("new-rem-date")?.value || "").trim();
  const dueTm = (document.getElementById("new-rem-time")?.value || "").trim();
  const note = (document.getElementById("new-rem-note")?.value || "").trim();
  if (!title) {
    showToast("Title required");
    return;
  }

  getArr("reminders").unshift({
    id: "rem-" + Date.now(),
    title: title,
    due_dt: dueDt,
    due_tm: dueTm,
    note: note,
    is_done: false,
    done_at: null
  });

  persistLocalData();
  renderContentArea();
  closeAddReminderModal();
  showToast("Saved");
}

// ==========================================
// Settings & AES-256-GCM Gist Crypto
// ==========================================
function openSettingsModal() {
  const keyInput = document.getElementById("settings-key");
  const patInput = document.getElementById("settings-pat");
  const gistInput = document.getElementById("settings-gist-id");

  if (keyInput) keyInput.value = localStorage.getItem("key") || "";
  if (patInput) patInput.value = localStorage.getItem("pat") || "";
  if (gistInput) gistInput.value = localStorage.getItem("id") || "";

  document.getElementById("settings-modal").classList.add("open");
  setModalLock(true);
}

function closeSettingsModal() {
  document.getElementById("settings-modal").classList.remove("open");
  setModalLock(false);
}

async function saveSettings() {
  const key = (document.getElementById("settings-key").value || "").trim();
  const pat = (document.getElementById("settings-pat").value || "").trim();
  const gistId = (document.getElementById("settings-gist-id").value || "").trim();

  if (!key || !pat || !gistId) {
    showToast("All fields required");
    return;
  }

  let keyBytes;
  try {
    const raw = atob(key);
    if (raw.length !== 32) {
      showToast("Invalid Key");
      return;
    }
    keyBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) keyBytes[i] = raw.charCodeAt(i);
  } catch (e) {
    showToast("Invalid Key");
    return;
  }

  try {
    await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } catch (e) {
    showToast("Invalid Key");
    return;
  }

  if (pat.length < 10) {
    showToast("Invalid PAT");
    return;
  }
  if (gistId.length < 8) {
    showToast("Invalid ID");
    return;
  }

  const btnSubmit = document.getElementById("btn-submit-settings");
  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.textContent = "Verifying...";
  }

  try {
    const res = await fetch(`https://api.github.com/gists/${gistId}`, {
      headers: {
        "Authorization": `Bearer ${pat}`,
        "Accept": "application/vnd.github+json"
      }
    });

    if (res.status === 401) {
      if (btnSubmit) { btnSubmit.disabled = false; btnSubmit.textContent = "Save"; }
      showToast("Invalid PAT");
      return;
    }
    if (res.status === 404) {
      if (btnSubmit) { btnSubmit.disabled = false; btnSubmit.textContent = "Save"; }
      showToast("Invalid ID");
      return;
    }
    if (!res.ok) {
      if (btnSubmit) { btnSubmit.disabled = false; btnSubmit.textContent = "Save"; }
      showToast("Connection failed");
      return;
    }

    const gistData = await res.json();
    const remoteFile = gistData.files && gistData.files[GIST_FILENAME];

    if (remoteFile && remoteFile.content) {
      try {
        await decryptGistData(remoteFile.content, key);
      } catch (decErr) {
        if (btnSubmit) { btnSubmit.disabled = false; btnSubmit.textContent = "Save"; }
        showToast("Invalid Key");
        return;
      }
    }

    localStorage.setItem("key", key);
    localStorage.setItem("pat", pat);
    localStorage.setItem("id", gistId);

    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.textContent = "Save";
    }

    closeSettingsModal();
    showToast("Saved");

    if (!isUnlocked) {
      unlockApp();
    } else {
      syncWithGistNow(true);
    }
  } catch (netErr) {
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.textContent = "Save";
    }
    showToast("Connection failed");
  }
}

async function parseCryptKey(keyStr) {
  if (!keyStr) throw new Error("Key is empty");
  let raw;
  try {
    raw = atob(keyStr);
  } catch (e) {
    throw new Error("Invalid Key");
  }
  if (raw.length !== 32) {
    throw new Error("Invalid Key length");
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = raw.charCodeAt(i);
  return await crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptGistData(appDataObj, keyStr) {
  const plainText = JSON.stringify(appDataObj);
  if (!keyStr) return plainText;

  const keyObj = await parseCryptKey(keyStr);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plainText);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv, tagLength: 128 },
    keyObj,
    encoded
  );

  const combined = new Uint8Array(iv.length + cipherBuffer.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipherBuffer), iv.length);

  let binary = "";
  for (let i = 0; i < combined.length; i++) {
    binary += String.fromCharCode(combined[i]);
  }
  const base64Cipher = btoa(binary);

  return JSON.stringify({
    lst_sync: appDataObj.updated_at || Math.floor(Date.now() / 1000),
    payload: base64Cipher
  }, null, 2);
}

async function decryptGistData(rawContent, keyStr) {
  if (!rawContent || !rawContent.trim()) {
    throw new Error("Empty Gist content");
  }

  const trimmed = rawContent.trim();
  let payloadBase64 = null;

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && parsed.payload) {
      payloadBase64 = parsed.payload;
    }
  } catch (e) {
    payloadBase64 = trimmed;
  }

  if (!payloadBase64) payloadBase64 = trimmed;
  if (!keyStr) throw new Error("Encrypted Gist requires Key");

  const keyObj = await parseCryptKey(keyStr);
  const binary = atob(payloadBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  if (bytes.length < 28) throw new Error("Ciphertext too short");

  const iv = bytes.subarray(0, 12);
  const ciphertext = bytes.subarray(12);

  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv, tagLength: 128 },
    keyObj,
    ciphertext
  );

  const decryptedText = new TextDecoder().decode(decryptedBuffer);
  return JSON.parse(decryptedText);
}

// ==========================================
// Gist Synchronization & Reconciliation
// ==========================================
function triggerGistSyncDebounced() {
  clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    syncWithGistNow(false);
  }, 1500);
}

let headerSyncTapCount = 0;
let headerSyncTapTimer = null;
function handleHeaderSyncTap() {
  headerSyncTapCount++;
  clearTimeout(headerSyncTapTimer);
  headerSyncTapTimer = setTimeout(() => {
    if (headerSyncTapCount >= 3) {
      openSettingsModal();
    } else {
      syncWithGistNow(true);
    }
    headerSyncTapCount = 0;
  }, 380);
}

function markAllItemsSynced() {
  ["shopping", "journal", "ast_orders", "tasks", "reminders"].forEach(k => {
    if (Array.isArray(appData[k])) {
      appData[k].forEach(item => { item._synced = true; });
    }
  });
  if (Array.isArray(appData.blueprint)) {
    appData.blueprint.forEach(p => {
      (p.milestones || []).forEach(ms => {
        (ms.items || []).forEach(it => { it._synced = true; });
      });
    });
  }
}

function reconcileWithRemote(remoteContent) {
  let modified = false;

  const remoteShopIds = new Set((remoteContent.shopping || []).map(x => x.id));
  const remoteJnlIds = new Set((remoteContent.journal || []).map(x => x.id));
  const remoteOrdIds = new Set((remoteContent.ast_orders || []).map(x => x.id));
  const remoteRemIds = new Set((remoteContent.reminders || []).map(x => x.id));

  if (Array.isArray(appData.shopping)) {
    const before = appData.shopping.length;
    appData.shopping = appData.shopping.filter(item => !(item.is_bought && item._synced && !remoteShopIds.has(item.id)));
    if (appData.shopping.length !== before) modified = true;
  }

  if (Array.isArray(appData.journal)) {
    const before = appData.journal.length;
    appData.journal = appData.journal.filter(item => !(item._synced && !remoteJnlIds.has(item.id)));
    if (appData.journal.length !== before) modified = true;
  }

  if (Array.isArray(appData.ast_orders)) {
    const before = appData.ast_orders.length;
    appData.ast_orders = appData.ast_orders.filter(item => !(item._synced && !remoteOrdIds.has(item.id)));
    if (appData.ast_orders.length !== before) modified = true;
  }

  if (Array.isArray(appData.reminders)) {
    const before = appData.reminders.length;
    appData.reminders = appData.reminders.filter(item => !(item.is_done && item._synced && !remoteRemIds.has(item.id)));
    if (appData.reminders.length !== before) modified = true;
  }

  // Always adopt fresh read-only slices and metadata from PC backend
  if (Array.isArray(remoteContent.tab_order) && remoteContent.tab_order.length > 0) {
    appData.tab_order = remoteContent.tab_order;
  }
  if (remoteContent.ui_labels) {
    appData.ui_labels = remoteContent.ui_labels;
  }
  if (Array.isArray(remoteContent.cfl_categories) && remoteContent.cfl_categories.length > 0) {
    appData.cfl_categories = remoteContent.cfl_categories;
  }
  if (Array.isArray(remoteContent.jnl_categories) && remoteContent.jnl_categories.length > 0) {
    appData.jnl_categories = remoteContent.jnl_categories;
  }
  if (remoteContent.budget !== undefined) {
    appData.budget = remoteContent.budget;
  }
  if (Array.isArray(remoteContent.allocations)) {
    appData.allocations = remoteContent.allocations;
  }
  if (Array.isArray(remoteContent.ast_accounts)) {
    appData.ast_accounts = remoteContent.ast_accounts;
  }
  if (Array.isArray(remoteContent.ast_instruments)) {
    appData.ast_instruments = remoteContent.ast_instruments;
  }
  if (Array.isArray(remoteContent.catalysts)) {
    appData.catalysts = remoteContent.catalysts;
  }

  // Merge Pact tasks: preserve local checked state on matching remote PCT IDs + local unsynced ADHOC
  if (Array.isArray(remoteContent.tasks)) {
    const localDoneMap = new Map();
    const localUnsyncedAdhoc = [];
    getArr("tasks").forEach(t => {
      if (t.is_done) localDoneMap.set(t.id, t.done_at || new Date().toISOString());
      if (t.type !== "PCT" && !t._synced) localUnsyncedAdhoc.push(t);
    });
    const remoteTaskIds = new Set(remoteContent.tasks.map(t => t.id));
    const mergedTasks = remoteContent.tasks.map(rt => {
      if (localDoneMap.has(rt.id)) {
        return { ...rt, is_done: true, done_at: localDoneMap.get(rt.id) };
      }
      return rt;
    });
    localUnsyncedAdhoc.forEach(a => {
      if (!remoteTaskIds.has(a.id)) mergedTasks.push(a);
    });
    appData.tasks = mergedTasks;
    modified = true;
  }

  // Merge Blueprint: adopt fresh remote hierarchy while preserving local un-synced checks
  if (Array.isArray(remoteContent.blueprint)) {
    const localBlpDone = new Map();
    getArr("blueprint").forEach(p => {
      (p.milestones || []).forEach(ms => {
        (ms.items || []).forEach(it => {
          if (it.is_done && !it._synced) localBlpDone.set(it.itm_no, it.done_at || new Date().toISOString());
        });
      });
    });
    appData.blueprint = remoteContent.blueprint.map(p => ({
      ...p,
      milestones: (p.milestones || []).map(ms => ({
        ...ms,
        items: (ms.items || []).map(it => localBlpDone.has(it.itm_no)
          ? { ...it, is_done: true, done_at: localBlpDone.get(it.itm_no) }
          : it)
      }))
    }));
    modified = true;
  }

  return modified;
}

async function syncWithGistNow(forcePull = false) {
  const key = localStorage.getItem("key");
  const pat = localStorage.getItem("pat");
  const gistId = localStorage.getItem("id");
  const dot = document.getElementById("sync-dot");

  if (!pat || !gistId) {
    if (dot) dot.className = "sync-dot";
    return;
  }

  if (dot) dot.className = "sync-dot syncing";

  try {
    const response = await fetch(`https://api.github.com/gists/${gistId}`, {
      cache: "no-store",
      headers: {
        "Authorization": `Bearer ${pat}`,
        "Accept": "application/vnd.github+json"
      }
    });

    if (!response.ok) throw new Error("Gist error");

    const gistData = await response.json();
    const remoteFile = gistData.files && gistData.files[GIST_FILENAME];

    if (remoteFile && remoteFile.content) {
      let remoteContent;
      try {
        remoteContent = await decryptGistData(remoteFile.content, key);
      } catch (decErr) {
        console.error("Gist decryption error:", decErr);
        if (dot) dot.className = "sync-dot offline";
        showToast("Invalid Key");
        return;
      }

      if (remoteContent) {
        const remoteNewerOrInit = !appData.updated_at || remoteContent.updated_at >= appData.updated_at;
        if ((forcePull && !hasPendingLocalPush) || (!hasPendingLocalPush && remoteNewerOrInit)) {
          appData = { ...createEmptyAppData(), ...remoteContent };
          markAllItemsSynced();
          renderDynamicUI();
          if (dot) dot.className = "sync-dot";
          showToast("Synchronized");
          return;
        }

        const modified = reconcileWithRemote(remoteContent);
        if (modified) {
          renderDynamicUI();
        }
      }
    }

    let contentToUpload;
    try {
      contentToUpload = await encryptGistData(appData, key);
    } catch (encErr) {
      console.error("Gist encryption error:", encErr);
      if (dot) dot.className = "sync-dot offline";
      showToast("Sync failed");
      return;
    }

    const patchBody = {
      files: {
        [GIST_FILENAME]: {
          content: contentToUpload
        }
      }
    };

    const patchRes = await fetch(`https://api.github.com/gists/${gistId}`, {
      method: "PATCH",
      headers: {
        "Authorization": `Bearer ${pat}`,
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(patchBody)
    });

    if (patchRes.ok) {
      hasPendingLocalPush = false;
      markAllItemsSynced();
      if (dot) dot.className = "sync-dot";
    }
  } catch (err) {
    if (dot) dot.className = "sync-dot offline";
  }
}

// ==========================================
// Pull To Refresh & Toast
// ==========================================
function initPullToRefresh() {
  const contentArea = document.getElementById("dyn-content-area");
  const ptrContainer = document.getElementById("ptr-container");
  const ptrIcon = document.getElementById("ptr-icon");
  const ptrText = document.getElementById("ptr-text");
  if (!contentArea || !ptrContainer) return;

  let startY = 0;
  let currentPull = 0;
  let isPulling = false;
  let isRefreshing = false;
  const THRESHOLD = 54;

  contentArea.addEventListener("touchstart", (e) => {
    if (isRefreshing || document.body.classList.contains("modal-open")) return;
    if (contentArea.scrollTop <= 0 && e.touches.length === 1) {
      startY = e.touches[0].clientY;
      currentPull = 0;
      isPulling = true;
      ptrContainer.style.transition = "none";
    }
  }, { passive: true });

  contentArea.addEventListener("touchmove", (e) => {
    if (!isPulling || isRefreshing) return;
    if (contentArea.scrollTop > 0) {
      isPulling = false;
      ptrContainer.style.height = "0px";
      return;
    }

    const deltaY = e.touches[0].clientY - startY;
    if (deltaY > 0) {
      if (e.cancelable) e.preventDefault();
      currentPull = Math.min(88, deltaY * 0.45);
      ptrContainer.style.height = `${currentPull}px`;
      ptrContainer.style.opacity = String(Math.min(1, currentPull / THRESHOLD));

      if (ptrIcon) {
        ptrIcon.style.transform = `rotate(${Math.min(180, (currentPull / THRESHOLD) * 180)}deg)`;
      }
      if (ptrText) {
        ptrText.textContent = currentPull >= THRESHOLD ? "Release to refresh" : "Pull to refresh";
      }
    } else {
      currentPull = 0;
      ptrContainer.style.height = "0px";
    }
  }, { passive: false });

  contentArea.addEventListener("touchend", async () => {
    if (!isPulling || isRefreshing) return;
    isPulling = false;
    ptrContainer.style.transition = "height 0.22s ease, opacity 0.22s ease";

    if (currentPull >= THRESHOLD) {
      isRefreshing = true;
      ptrContainer.classList.add("refreshing");
      ptrContainer.style.height = "44px";
      ptrContainer.style.opacity = "1";
      if (ptrText) ptrText.textContent = "Refreshing...";

      await syncWithGistNow(true);

      ptrContainer.classList.remove("refreshing");
      ptrContainer.style.height = "0px";
      ptrContainer.style.opacity = "0";
      if (ptrIcon) ptrIcon.style.transform = "rotate(0deg)";
      isRefreshing = false;
    } else {
      ptrContainer.style.height = "0px";
      ptrContainer.style.opacity = "0";
      if (ptrIcon) ptrIcon.style.transform = "rotate(0deg)";
    }
    currentPull = 0;
  });
}

function showToast(msg) {
  const toast = document.getElementById("app-toast");
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add("show");
  setTimeout(() => {
    toast.classList.remove("show");
  }, 2200);
}

document.addEventListener("DOMContentLoaded", () => {
  updateClock();
  setInterval(updateClock, 1000);
  initPullToRefresh();

  document.querySelectorAll(".modal-overlay").forEach(overlay => {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) {
        overlay.classList.remove("open");
        pendingShopItem = null;
        pendingSettleAlc = null;
        activeActionTarget = null;
        setModalLock(false);
      }
    });
    overlay.addEventListener("touchmove", (e) => {
      if (e.target === overlay) {
        e.preventDefault();
      }
    }, { passive: false });
  });

  ["click", "touchstart", "keydown"].forEach(evt => {
    document.addEventListener(evt, resetInactivityTimer);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && isUnlocked) {
      syncWithGistNow(false);
    }
  });

  window.addEventListener("focus", () => {
    if (isUnlocked) {
      syncWithGistNow(false);
    }
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
});
