let META = null;
let currentNavKind = "forms";
let activeView = { kind: "form", name: "العملاء" };
let fitToScreen = true;

// Bound form state
let formRows = [];
let formRowIdx = 0;
let formTotal = 0;
let formSearch = "";
let formIsNew = false;

async function init() {
  const res = await fetch("/api/metadata");
  META = await res.json();

  setupEventListeners();
  renderNavList();

  // Open main form "العملاء" by default (or first available form)
  const defaultForm = META.forms["العملاء"] ? "العملاء" : Object.keys(META.forms)[0];
  if (defaultForm) {
    await openForm(defaultForm);
  }
}

function setupEventListeners() {
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentNavKind = btn.dataset.kind;
      renderNavList();
    });
  });

  document.getElementById("navSearchInput").addEventListener("input", renderNavList);

  document.getElementById("btnToggleNav").addEventListener("click", () => {
    document.getElementById("navPane").classList.toggle("open");
  });

  document.getElementById("btnScaleMode").addEventListener("click", () => {
    fitToScreen = !fitToScreen;
    document.getElementById("btnScaleMode").textContent = fitToScreen ? "📱 ملاءمة الشاشة" : "🔍 الحجم الأصلي 1:1";
    applyCanvasScale();
  });

  document.getElementById("btnPrint").addEventListener("click", () => window.print());

  document.getElementById("modalClose").addEventListener("click", closeModal);
  document.getElementById("btnBarcodeModal").addEventListener("click", openBarcodeModal);

  // Record navigation bar
  document.getElementById("btnRecFirst").addEventListener("click", () => goRecord(0));
  document.getElementById("btnRecPrev").addEventListener("click", () => goRecord(formRowIdx - 1));
  document.getElementById("btnRecNext").addEventListener("click", () => goRecord(formRowIdx + 1));
  document.getElementById("btnRecLast").addEventListener("click", () => goRecord(formRows.length - 1));
  document.getElementById("btnRecNew").addEventListener("click", newRecord);
  document.getElementById("btnRecSave").addEventListener("click", saveCurrentRecord);
  document.getElementById("btnRecDelete").addEventListener("click", deleteCurrentRecord);
  document.getElementById("btnRecSearch").addEventListener("click", () => {
    formSearch = document.getElementById("recSearchInput").value.trim();
    if (activeView.kind === "form") openForm(activeView.name, formSearch);
    else if (activeView.kind === "table") openTable(activeView.name, formSearch);
  });
  document.getElementById("btnRecClear").addEventListener("click", () => {
    formSearch = "";
    document.getElementById("recSearchInput").value = "";
    if (activeView.kind === "form") openForm(activeView.name, "");
    else if (activeView.kind === "table") openTable(activeView.name, "");
  });

  window.addEventListener("resize", applyCanvasScale);
}

function renderNavList() {
  const q = document.getElementById("navSearchInput").value.trim().toLowerCase();
  const listEl = document.getElementById("navList");
  listEl.innerHTML = "";

  let items = [];
  if (currentNavKind === "forms") {
    items = Object.keys(META.forms).sort((a, b) => a.localeCompare(b, "ar")).map((n) => ({
      name: n,
      badge: `${META.forms[n].controls.length} عنصر`,
      onClick: () => openForm(n),
    }));
  } else if (currentNavKind === "reports") {
    items = Object.keys(META.reports).sort((a, b) => a.localeCompare(b, "ar")).map((n) => ({
      name: n,
      badge: "تقرير",
      onClick: () => openReport(n),
    }));
  } else if (currentNavKind === "tables") {
    items = Object.keys(META.tables).sort((a, b) => a.localeCompare(b, "ar")).map((n) => ({
      name: n,
      badge: `${META.tables[n].row_count} سجل`,
      onClick: () => openTable(n),
    }));
  } else if (currentNavKind === "queries") {
    items = Object.keys(META.queries)
      .filter((n) => !n.startsWith("~sq_"))
      .sort((a, b) => a.localeCompare(b, "ar"))
      .map((n) => ({
        name: n,
        badge: "استعلام",
        onClick: () => openQuery(n),
      }));
  }

  for (const it of items) {
    if (q && !it.name.toLowerCase().includes(q)) continue;
    const div = document.createElement("div");
    div.className = "nav-item" + (activeView.name === it.name ? " active" : "");
    div.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.name)}</span><span class="nav-badge">${it.badge}</span>`;
    div.addEventListener("click", () => {
      document.getElementById("navPane").classList.remove("open");
      it.onClick();
    });
    listEl.appendChild(div);
  }
}

function resolveTableName(rs) {
  if (!rs) return null;
  if (META.tables[rs]) return rs;
  // Match FROM [Table] in SQL
  const m = rs.match(/FROM\s+\[?([^\]\s,;]+)\]?/i);
  if (m && META.tables[m[1]]) return m[1];
  // Partial match
  for (const t of Object.keys(META.tables)) {
    if (rs.includes(t)) return t;
  }
  return null;
}

async function openForm(formName, search = "") {
  const form = META.forms[formName];
  if (!form) return;
  activeView = { kind: "form", name: formName };
  renderNavList();

  document.getElementById("activeObjectTitle").textContent = `نموذج: ${formName}`;
  document.getElementById("btnPrint").style.display = "none";

  const tableName = resolveTableName(form.record_source);
  formRows = [];
  formRowIdx = 0;
  formTotal = 0;
  formIsNew = false;

  if (tableName) {
    const url = `/api/tables/${encodeURIComponent(tableName)}/rows?limit=200` + (search ? `&search=${encodeURIComponent(search)}` : "");
    const res = await fetch(url);
    const data = await res.json();
    formRows = data.rows || [];
    formTotal = data.total || formRows.length;
    document.getElementById("recordNavBar").style.display = "flex";
    document.getElementById("activeObjectMeta").textContent = `مصدر السجلات: ${tableName} (${formTotal} سجل)`;
  } else {
    document.getElementById("recordNavBar").style.display = "none";
    document.getElementById("activeObjectMeta").textContent = `نموذج غير مرتبط بجدول مباشر`;
  }

  renderFormCanvas(form, tableName);
  updateRecordCounter();
}

function renderFormCanvas(form, tableName) {
  const container = document.getElementById("viewContainer");
  container.innerHTML = "";

  const scaler = document.createElement("div");
  scaler.className = "access-canvas-scaler";
  scaler.id = "canvasScaler";

  const canvas = document.createElement("div");
  canvas.className = "access-form-canvas";
  canvas.style.width = `${form.canvas_width_px}px`;

  // Group controls by section
  const sections = form.sections && form.sections.length ? form.sections : [{ name: "تفصيل", height_px: form.canvas_height_px, props: {} }];
  const currentRec = formRows[formRowIdx] || {};

  // Pre-compute section offsets
  const secEls = {};
  for (const sec of sections) {
    const secDiv = document.createElement("div");
    secDiv.className = "access-section";
    const h = Math.max(sec.height_px || 0, 0);
    secDiv.style.height = `${h}px`;
    if (sec.props && sec.props.BackColor_hex) {
      secDiv.style.backgroundColor = sec.props.BackColor_hex;
    }
    canvas.appendChild(secDiv);
    secEls[sec.name] = secDiv;
  }

  const defaultSec = secEls["تفصيل"] || Object.values(secEls)[0];

  // Sort controls by TabIndex if present
  const controls = [...form.controls].sort((a, b) => (a.props.TabIndex ?? 999) - (b.props.TabIndex ?? 999));

  for (const ctrl of controls) {
    const p = ctrl.props || {};
    const parentSec = secEls[ctrl.section] || defaultSec;
    if (!parentSec) continue;

    // Ensure section is tall enough for its controls
    const bottom = (p.Top_px || 0) + (p.Height_px || 24) + 8;
    if (parseFloat(parentSec.style.height || 0) < bottom) {
      parentSec.style.height = `${bottom}px`;
    }

    const left = p.Left_px ?? 0;
    const top = p.Top_px ?? 0;
    const width = p.Width_px ?? 100;
    const height = p.Height_px ?? 24;
    const cName = p.Name || "";
    const cType = ctrl.ctrl_type;

    let el;
    if (cType === "Label") {
      el = document.createElement("div");
      el.className = "access-ctrl access-label";
      el.textContent = p.Caption || cName;
      if (p.BackColor_hex && p.BackStyle !== 0) el.style.backgroundColor = p.BackColor_hex;
      if (p.ForeColor_hex) el.style.color = p.ForeColor_hex;
    } else if (cType === "CommandButton") {
      el = document.createElement("button");
      el.className = "access-ctrl access-button";
      el.textContent = p.Caption || cName;
      if (p.BackColor_hex) el.style.background = p.BackColor_hex;
      if (p.ForeColor_hex) el.style.color = p.ForeColor_hex;
      el.addEventListener("click", () => handleButtonClick(form.name, cName, p.Caption || cName, canvas));
    } else if (cType === "CheckBox") {
      el = document.createElement("div");
      el.className = "access-ctrl access-checkbox-wrap";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.dataset.field = p.ControlSource || cName;
      cb.checked = Boolean(currentRec[p.ControlSource || cName]);
      el.appendChild(cb);
    } else if (cType === "SubForm") {
      el = document.createElement("div");
      el.className = "access-ctrl access-subform";
      const subName = p.SourceObject ? p.SourceObject.replace(/^Form\./i, "") : cName;
      const masterField = p.LinkMasterFields || "كود العميل";
      const childField = p.LinkChildFields || "كود العميل";
      const masterVal = currentRec[masterField];
      el.innerHTML = `<div class="access-subform-header"><span>نموذج فرعي: ${escapeHtml(subName)}</span><span>ربط: ${escapeHtml(masterField)} = ${escapeHtml(masterVal ?? "-")}</span></div><div class="subform-body" style="flex:1;overflow:auto;">جاري التحميل...</div>`;
      loadSubform(el.querySelector(".subform-body"), subName, childField, masterVal);
    } else if (cType === "ComboBox") {
      el = document.createElement("select");
      el.className = "access-ctrl access-combobox";
      el.dataset.field = p.ControlSource || cName;
      const val = currentRec[p.ControlSource || cName] ?? "";
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = val || "-- اختر --";
      el.appendChild(opt);
      if (p.RowSource && p.RowSource.includes(";")) {
        p.RowSource.split(";").forEach((item) => {
          const clean = item.replace(/"/g, "").trim();
          if (clean && clean !== String(val)) {
            const o = document.createElement("option");
            o.value = clean;
            o.textContent = clean;
            el.appendChild(o);
          }
        });
      }
      el.value = val;
    } else {
      // TextBox or Control
      el = document.createElement("input");
      el.type = "text";
      el.className = "access-ctrl access-textbox";
      el.dataset.field = p.ControlSource || cName;
      el.dataset.ctrlName = cName;
      const fieldKey = p.ControlSource || cName;
      el.value = currentRec[fieldKey] ?? "";
      if (p.BackColor_hex) el.style.backgroundColor = p.BackColor_hex;
      if (p.ForeColor_hex) el.style.color = p.ForeColor_hex;
      if (p.Locked) el.readOnly = true;
      if (cName === "txtBarcode") {
        el.placeholder = "امسح الباركود هنا...";
        el.addEventListener("keydown", (e) => {
          if (e.key === "Enter") handleBarcodeSearch(el.value);
        });
      }
    }

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${Math.max(width, 18)}px`;
    el.style.height = `${Math.max(height, 18)}px`;
    if (p.FontName) el.style.fontFamily = `${p.FontName}, Arial, sans-serif`;
    if (p.FontSize && p.FontSize > 0) el.style.fontSize = `${Math.max(p.FontSize, 9)}pt`;
    if (p.FontWeight && p.FontWeight >= 600) el.style.fontWeight = "bold";
    if (p.BorderColor_hex) el.style.borderColor = p.BorderColor_hex;
    if (p.Visible === false) el.style.display = "none";
    if (p.Enabled === false) el.disabled = true;
    if (p.TabIndex !== undefined) el.tabIndex = p.TabIndex;

    parentSec.appendChild(el);
  }

  scaler.appendChild(canvas);
  container.appendChild(scaler);
  applyCanvasScale();
}

async function loadSubform(targetEl, subName, childField, masterVal) {
  const subFormMeta = META.forms[subName];
  let tableName = subFormMeta ? resolveTableName(subFormMeta.record_source) : null;
  if (!tableName && META.tables[subName]) tableName = subName;
  if (!tableName && subName.includes("أقساط")) tableName = "أقساط";
  if (!tableName && subName.includes("ذمم")) tableName = "ذمم";
  if (!tableName && subName.includes("عقود")) tableName = "ذاتية عقود";

  if (!tableName) {
    targetEl.innerHTML = `<div style="padding:8px;color:#666;">لا يوجد جدول مرتبط للنموذج الفرعي (${escapeHtml(subName)})</div>`;
    return;
  }

  let url = `/api/tables/${encodeURIComponent(tableName)}/rows?limit=100`;
  if (masterVal !== undefined && masterVal !== null && masterVal !== "") {
    url += `&link_field=${encodeURIComponent(childField)}&link_value=${encodeURIComponent(masterVal)}`;
  }
  const res = await fetch(url);
  const data = await res.json();
  renderGridTable(targetEl, data.columns, data.rows, tableName);
}

function renderGridTable(container, columns, rows, tableName = null) {
  if (!rows || !rows.length) {
    container.innerHTML = `<div style="padding:10px;color:#6b7280;font-size:12px;">لا توجد سجلات مطابقة.</div>`;
    return;
  }
  const cols = columns && columns.length ? columns : Object.keys(rows[0]).filter((k) => k !== "_rowid_");
  let html = `<table class="access-grid"><thead><tr>`;
  for (const c of cols) html += `<th>${escapeHtml(c)}</th>`;
  html += `</tr></thead><tbody>`;
  for (const r of rows) {
    html += `<tr>`;
    for (const c of cols) {
      const val = r[c] ?? "";
      html += `<td>${escapeHtml(String(val))}</td>`;
    }
    html += `</tr>`;
  }
  html += `</tbody></table>`;
  container.innerHTML = html;
}

async function handleButtonClick(formName, btnName, caption, canvasEl) {
  // 1. Search button on العملاء (أمر60)
  if (btnName === "أمر60" || caption.includes("بحث")) {
    const searchBox = canvasEl.querySelector('[data-ctrl-name="نص58"]') || document.getElementById("recSearchInput");
    const q = searchBox ? searchBox.value.trim() : "";
    await openForm(formName, q);
    return;
  }

  // 2. Complete Installments (btnCompleteInstallments)
  if (btnName === "btnCompleteInstallments" || caption.includes("إضافة أقساط")) {
    const cust = formRows[formRowIdx] || {};
    const custCode = cust["كود العميل"];
    const maxBox = canvasEl.querySelector('[data-ctrl-name="txtMaxInstallment"]');
    const amtBox = canvasEl.querySelector('[data-ctrl-name="txtInstallmentAmount"]');
    const maxInst = parseInt(maxBox?.value || "12", 10);
    const amt = amtBox?.value ? parseFloat(amtBox.value) : null;
    const res = await fetch("/api/vba/complete-installments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cust_code: custCode, max_installment: maxInst, amount: amt }),
    });
    const data = await res.json();
    showModal("إكمال الأقساط", `تمت إضافة ${data.added || 0} قسط للعميل (${custCode || "-"})`);
    return;
  }

  // 3. Overdue / WhatsApp (متاخرين)
  if (formName === "متاخرين" || caption.includes("متأخر") || caption.includes("واتس")) {
    const res = await fetch("/api/vba/overdue-list");
    const data = await res.json();
    let html = `<p>إجمالي العملاء المتأخرين: <strong>${data.rows.length}</strong></p>`;
    html += `<table class="access-grid"><thead><tr><th>كود</th><th>الاسم</th><th>الهاتف</th><th>المتأخرات</th><th>إرسال</th></tr></thead><tbody>`;
    for (const r of data.rows.slice(0, 50)) {
      const msg = encodeURIComponent((data.message_template || "يرجى تسديد الأقساط المستحقة") + ` - الأقساط: ${r["أرقام الأقساط المتأخرة"]}`);
      const phone = String(r["رقم الهاتف"] || "").replace(/\D/g, "");
      html += `<tr><td>${r["كود العميل"]}</td><td>${escapeHtml(r["اسم العميل"] || "")}</td><td>${escapeHtml(r["رقم الهاتف"] || "")}</td><td>${escapeHtml(r["أرقام الأقساط المتأخرة"] || "")}</td><td><a target="_blank" href="https://wa.me/${phone}?text=${msg}">واتساب</a></td></tr>`;
    }
    html += `</tbody></table>`;
    showModal("المتأخرين عن السداد", html);
    return;
  }

  // 4. Check if caption matches a Form or Report name
  for (const rName of Object.keys(META.reports)) {
    if (caption === rName || caption.includes(rName)) {
      await openReport(rName);
      return;
    }
  }
  for (const fName of Object.keys(META.forms)) {
    if (caption === fName) {
      await openForm(fName);
      return;
    }
  }

  showModal(`تنفيذ زر: ${caption}`, `تم تفعيل الحدث للزر <strong>${escapeHtml(btnName)}</strong> في نموذج <strong>${escapeHtml(formName)}</strong>.`);
}

async function openBarcodeModal() {
  showModal(
    "مسح الباركود والبحث السريع",
    `<div style="display:flex;gap:8px;margin-bottom:10px;">
      <input id="modalBarcodeInput" type="text" placeholder="أدخل رقم الباركود أو كود العميل..." style="flex:1;padding:6px;border:1px solid #9ca3af;" />
      <button id="modalBarcodeGo" class="btn-primary-act" style="padding:6px 14px;cursor:pointer;">بحث</button>
    </div>
    <div id="modalBarcodeResult"></div>`
  );
  document.getElementById("modalBarcodeGo").addEventListener("click", () => {
    handleBarcodeSearch(document.getElementById("modalBarcodeInput").value, document.getElementById("modalBarcodeResult"));
  });
}

async function handleBarcodeSearch(code, targetEl = null) {
  if (!code || !code.trim()) return;
  const res = await fetch("/api/vba/barcode-lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ barcode: code.trim() }),
  });
  const data = await res.json();
  if (!data.found) {
    const msg = `<span style="color:#b91c1c;font-weight:bold;">${escapeHtml(data.message)}</span>`;
    if (targetEl) targetEl.innerHTML = msg;
    else showModal("نتيجة الباركود", msg);
    return;
  }
  const c = data.customer;
  const nxt = data.next_unpaid;
  let html = `
    <div style="background:#f8fafc;border:1px solid #cbd5e1;padding:10px;border-radius:4px;">
      <div><strong>الاسم:</strong> ${escapeHtml(c["اسم العميل"] || "")} (كود: ${c["كود العميل"]})</div>
      <div><strong>الهاتف:</strong> ${escapeHtml(c["رقم الهاتف"] || "-")}</div>
      <div><strong>الأقساط غير المدفوعة:</strong> ${data.unpaid_count} من ${data.installments_total}</div>
      <div><strong>المتأخرات:</strong> ${escapeHtml(data.overdue_numbers || "لا يوجد")}</div>
      ${nxt ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed #ccc;">
        <strong>القسط التالي (#${nxt["رقم القسط"]}):</strong> ${nxt["مبلغ القسط"]} | التاريخ: ${String(nxt["تاريخ القسط"] || "").slice(0,10)}
        <div style="margin-top:6px;">
          <button onclick="payInstallmentNow(${nxt._rowid_}, ${nxt["مبلغ القسط"] || 0})" class="btn-primary-act" style="padding:5px 12px;cursor:pointer;">✅ تسديد القسط الآن</button>
        </div>
      </div>` : `<div style="color:green;margin-top:6px;">جميع الأقساط مسددة</div>`}
    </div>`;
  if (targetEl) targetEl.innerHTML = html;
  else showModal("بيانات العميل (الباركود)", html);
}

window.payInstallmentNow = async function (rowid, amount) {
  const res = await fetch("/api/vba/pay-installment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rowid, paid_amount: amount }),
  });
  const data = await res.json();
  showModal("تم التسديد", `تم تسجيل دفع القسط بنجاح.${data.warning ? "<br><span style='color:red'>" + data.warning + "</span>" : ""}`);
  if (activeView.kind === "form") openForm(activeView.name, formSearch);
};

function goRecord(idx) {
  if (!formRows.length) return;
  formIsNew = false;
  formRowIdx = Math.max(0, Math.min(idx, formRows.length - 1));
  const form = META.forms[activeView.name];
  const tableName = resolveTableName(form.record_source);
  renderFormCanvas(form, tableName);
  updateRecordCounter();
}

function newRecord() {
  formIsNew = true;
  const form = META.forms[activeView.name];
  const tableName = resolveTableName(form.record_source);
  formRows.push({});
  formRowIdx = formRows.length - 1;
  renderFormCanvas(form, tableName);
  updateRecordCounter();
}

async function saveCurrentRecord() {
  const form = META.forms[activeView.name];
  const tableName = resolveTableName(form.record_source);
  if (!tableName) return;
  const canvas = document.querySelector(".access-form-canvas");
  const payload = {};
  canvas.querySelectorAll("[data-field]").forEach((el) => {
    const f = el.dataset.field;
    if (el.type === "checkbox") payload[f] = el.checked ? 1 : 0;
    else payload[f] = el.value === "" ? null : el.value;
  });
  const rec = formRows[formRowIdx] || {};
  if (formIsNew || !rec._rowid_) {
    await fetch(`/api/tables/${encodeURIComponent(tableName)}/rows`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } else {
    await fetch(`/api/tables/${encodeURIComponent(tableName)}/rows/${rec._rowid_}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }
  await openForm(activeView.name, formSearch);
}

async function deleteCurrentRecord() {
  const form = META.forms[activeView.name];
  const tableName = resolveTableName(form.record_source);
  const rec = formRows[formRowIdx];
  if (!tableName || !rec || !rec._rowid_) return;
  if (!confirm("هل أنت متأكد من حذف هذا السجل؟")) return;
  await fetch(`/api/tables/${encodeURIComponent(tableName)}/rows/${rec._rowid_}`, { method: "DELETE" });
  await openForm(activeView.name, formSearch);
}

function updateRecordCounter() {
  document.getElementById("recCounter").textContent = formRows.length ? `${formRowIdx + 1} / ${formRows.length}` : "0 / 0";
}

async function openTable(tableName, search = "") {
  activeView = { kind: "table", name: tableName };
  renderNavList();
  document.getElementById("activeObjectTitle").textContent = `جدول: ${tableName}`;
  document.getElementById("btnPrint").style.display = "none";
  document.getElementById("recordNavBar").style.display = "flex";

  const url = `/api/tables/${encodeURIComponent(tableName)}/rows?limit=200` + (search ? `&search=${encodeURIComponent(search)}` : "");
  const res = await fetch(url);
  const data = await res.json();
  document.getElementById("activeObjectMeta").textContent = `إجمالي السجلات: ${data.total}`;

  const container = document.getElementById("viewContainer");
  container.innerHTML = `<div class="datasheet-wrap" id="tableSheet"></div>`;
  renderGridTable(document.getElementById("tableSheet"), data.columns, data.rows, tableName);
}

async function openQuery(queryName) {
  activeView = { kind: "query", name: queryName };
  renderNavList();
  document.getElementById("activeObjectTitle").textContent = `استعلام: ${queryName}`;
  document.getElementById("btnPrint").style.display = "none";
  document.getElementById("recordNavBar").style.display = "none";

  const res = await fetch(`/api/queries/${encodeURIComponent(queryName)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const data = await res.json();
  document.getElementById("activeObjectMeta").textContent = `${data.rows.length} صف`;

  const container = document.getElementById("viewContainer");
  let html = `<div style="background:#f8fafc;padding:6px 10px;border:1px solid #cbd5e1;margin-bottom:8px;font-family:monospace;font-size:11px;direction:ltr;text-align:left;">${escapeHtml(data.sql || "")}</div>`;
  if (data.error) {
    html += `<div style="color:#b91c1c;background:#fee2e2;padding:8px;margin-bottom:8px;">ملاحظة SQL: ${escapeHtml(data.error)}</div>`;
  }
  html += `<div class="datasheet-wrap" id="querySheet"></div>`;
  container.innerHTML = html;
  renderGridTable(document.getElementById("querySheet"), data.columns, data.rows);
}

async function openReport(reportName) {
  activeView = { kind: "report", name: reportName };
  renderNavList();
  document.getElementById("activeObjectTitle").textContent = `تقرير: ${reportName}`;
  document.getElementById("btnPrint").style.display = "inline-block";
  document.getElementById("recordNavBar").style.display = "none";

  const res = await fetch(`/api/reports/${encodeURIComponent(reportName)}/data`);
  const data = await res.json();
  const rep = data.meta;
  const rows = data.rows || [];
  document.getElementById("activeObjectMeta").textContent = `تقرير قابل للطباعة (${rows.length} سجل)`;

  const container = document.getElementById("viewContainer");
  const cols = rows.length ? Object.keys(rows[0]).slice(0, 10) : [];
  let html = `
    <div class="report-sheet" style="max-width:${rep.canvas_width_px || 794}px;">
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #a4373a;padding-bottom:8px;margin-bottom:12px;">
        <h2 style="margin:0;color:#a4373a;font-size:18px;">${escapeHtml(reportName)}</h2>
        <span style="font-size:12px;color:#4b5563;">التاريخ: ${new Date().toLocaleDateString("ar-EG")}</span>
      </div>
      <div id="reportTableWrap"></div>
    </div>`;
  container.innerHTML = html;
  renderGridTable(document.getElementById("reportTableWrap"), cols, rows);
}

function applyCanvasScale() {
  const scaler = document.getElementById("canvasScaler");
  const viewport = document.getElementById("canvasViewport");
  if (!scaler || !viewport) return;
  const canvas = scaler.querySelector(".access-form-canvas");
  if (!canvas) return;
  if (!fitToScreen) {
    scaler.style.transform = "none";
    scaler.style.width = "auto";
    return;
  }
  const availW = viewport.clientWidth - 20;
  const canvasW = parseFloat(canvas.style.width) || 800;
  if (availW < canvasW && availW > 100) {
    const ratio = availW / canvasW;
    scaler.style.transform = `scale(${ratio})`;
  } else {
    scaler.style.transform = "none";
  }
}

function showModal(title, html) {
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalBody").innerHTML = html;
  document.getElementById("modalOverlay").style.display = "flex";
}

function closeModal() {
  document.getElementById("modalOverlay").style.display = "none";
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

init();
