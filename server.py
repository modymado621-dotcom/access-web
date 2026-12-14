import os
import re
import json
import sqlite3
from datetime import datetime, date
from typing import Any, Dict, List, Optional
from fastapi import FastAPI, HTTPException, Query, Body
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "app.db")
META_PATH = os.path.join(BASE_DIR, "metadata.json")
STATIC_DIR = os.path.join(BASE_DIR, "static")

with open(META_PATH, "r", encoding="utf-8") as f:
    METADATA = json.load(f)

app = FastAPI(title="برنامج اقساط باركود - النسخة الويب")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    # Register Access-compatible helper functions in SQLite
    conn.create_function("Nz", 1, lambda x: 0 if x is None else x)
    conn.create_function("Nz", 2, lambda x, d: d if x is None else x)
    conn.create_function("IIf", 3, lambda cond, t, f: t if cond else f)
    conn.create_function("Year", 1, _sql_year)
    conn.create_function("Month", 1, _sql_month)
    conn.create_function("Day", 1, _sql_day)
    conn.create_function("Now", 0, lambda: datetime.now().isoformat(timespec="seconds"))
    conn.create_function("Date", 0, lambda: date.today().isoformat())
    conn.create_function("GetInstallmentNumbers", 1, lambda cid: _get_installment_numbers(conn, cid))
    return conn


def _parse_dt(val):
    if not val:
        return None
    s = str(val).strip()
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[:19], fmt)
        except Exception:
            pass
    try:
        return datetime.fromisoformat(s)
    except Exception:
        return None


def _sql_year(val):
    dt = _parse_dt(val)
    return dt.year if dt else None


def _sql_month(val):
    dt = _parse_dt(val)
    return dt.month if dt else None


def _sql_day(val):
    dt = _parse_dt(val)
    return dt.day if dt else None


def _get_installment_numbers(conn, cust_id):
    if cust_id is None:
        return ""
    cur_year = str(date.today().year)
    today_iso = date.today().isoformat()
    cur = conn.execute(
        """
        SELECT [رقم القسط] FROM [أقساط]
        WHERE [كود العميل] = ?
          AND substr([تاريخ القسط], 1, 10) <= ?
          AND substr([تاريخ القسط], 1, 4) = ?
          AND [حالة الدفع] = 'لم يتم الدفع'
        ORDER BY [رقم القسط] ASC
        """,
        (cust_id, today_iso, cur_year),
    )
    nums = [str(r[0]) for r in cur.fetchall() if r[0] is not None]
    return " , ".join(nums)


def no_to_txt(the_no: float, my_cur: str = "ليرة سورية", my_sub_cur: str = "قرش") -> str:
    """Exact Python port of Module4.bas NoToTxt (Arabic Tafqeet)."""
    if the_no is None:
        return ""
    try:
        the_no = float(the_no)
    except Exception:
        return ""
    if the_no == 0:
        return "صفر"
    if the_no > 999999999999.99:
        return str(the_no)

    arr1 = ["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"]
    arr2 = ["", " عشر", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"]
    arr3 = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة"]

    s = f"{the_no:015.2f}"  # 12 int digits + '.' + 2 dec digits
    int_part = s[:12]
    frac_part = s[13:15]

    def convert_3(tri: str) -> str:
        if tri == "000":
            return ""
        h = int(tri[0])
        t = int(tri[1])
        u = int(tri[2])
        res = arr1[h]
        if t == 1:
            if u == 0:
                tu = "عشرة"
            elif u == 1:
                tu = "أحد عشر"
            elif u == 2:
                tu = "اثنا عشر"
            else:
                tu = arr3[u] + arr2[1]
        else:
            if u > 0 and t > 0:
                tu = arr3[u] + " و" + arr2[t]
            elif u > 0:
                tu = arr3[u]
            elif t > 0:
                tu = arr2[t]
            else:
                tu = ""
        if res and tu:
            return res + " و" + tu
        return res or tu

    groups = [
        (int_part[0:3], "مليار", "ملياران", "مليارات"),
        (int_part[3:6], "مليون", "مليونان", "ملايين"),
        (int_part[6:9], "ألف", "ألفان", "آلاف"),
        (int_part[9:12], "", "", ""),
    ]
    parts = []
    for tri, sing, dual, plur in groups:
        val = int(tri)
        if val == 0:
            continue
        if sing:
            if val == 1:
                parts.append(sing)
            elif val == 2:
                parts.append(dual)
            elif 3 <= val <= 10:
                parts.append(convert_3(tri) + " " + plur)
            else:
                parts.append(convert_3(tri) + " " + sing)
        else:
            parts.append(convert_3(tri))

    text = " و".join([p for p in parts if p])
    if my_cur:
        text = f"{text} {my_cur}".strip()
    if int(frac_part) > 0 and my_sub_cur:
        frac_txt = convert_3("0" + frac_part)
        text = f"{text} و{frac_txt} {my_sub_cur}"
    return text


def row_to_dict(row) -> Dict[str, Any]:
    d = {}
    for k in row.keys():
        v = row[k]
        if isinstance(v, (bytes, bytearray)):
            d[k] = f"<binary {len(v)} bytes>"
        else:
            d[k] = v
    return d


@app.get("/")
def serve_index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


@app.get("/api/metadata")
def get_metadata():
    return JSONResponse(METADATA)


@app.get("/api/tables/{table_name}/rows")
def list_table_rows(
    table_name: str,
    limit: int = Query(100, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    search: Optional[str] = None,
    link_field: Optional[str] = None,
    link_value: Optional[str] = None,
    order_by: Optional[str] = None,
):
    if table_name not in METADATA["tables"]:
        raise HTTPException(status_code=404, detail=f"Table '{table_name}' not found")

    cols = [c["name"] for c in METADATA["tables"][table_name]["columns"]]
    where_clauses = []
    params: List[Any] = []

    if link_field and link_value is not None and link_field in cols:
        where_clauses.append(f'CAST([{link_field}] AS TEXT) = ?')
        params.append(str(link_value))

    if search and search.strip():
        q = f"%{search.strip()}%"
        or_parts = [f'CAST([{c}] AS TEXT) LIKE ?' for c in cols]
        where_clauses.append("(" + " OR ".join(or_parts) + ")")
        params.extend([q] * len(cols))

    where_sql = (" WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
    order_sql = f' ORDER BY [{order_by}]' if (order_by and order_by in cols) else ""

    conn = get_conn()
    try:
        total = conn.execute(f'SELECT COUNT(*) FROM [{table_name}]{where_sql}', params).fetchone()[0]
        cur = conn.execute(
            f'SELECT rowid AS _rowid_, * FROM [{table_name}]{where_sql}{order_sql} LIMIT ? OFFSET ?',
            params + [limit, offset],
        )
        rows = [row_to_dict(r) for r in cur.fetchall()]
        return {"table": table_name, "total": total, "limit": limit, "offset": offset, "columns": cols, "rows": rows}
    finally:
        conn.close()


@app.post("/api/tables/{table_name}/rows")
def insert_table_row(table_name: str, payload: Dict[str, Any] = Body(...)):
    if table_name not in METADATA["tables"]:
        raise HTTPException(status_code=404, detail=f"Table '{table_name}' not found")
    valid_cols = {c["name"] for c in METADATA["tables"][table_name]["columns"]}
    data = {k: v for k, v in payload.items() if k in valid_cols and k != "_rowid_"}
    if not data:
        raise HTTPException(status_code=400, detail="No valid columns provided")
    cols_sql = ", ".join(f"[{k}]" for k in data.keys())
    placeholders = ", ".join("?" for _ in data)
    conn = get_conn()
    try:
        cur = conn.execute(f"INSERT INTO [{table_name}] ({cols_sql}) VALUES ({placeholders})", list(data.values()))
        conn.commit()
        return {"status": "created", "rowid": cur.lastrowid}
    finally:
        conn.close()


@app.put("/api/tables/{table_name}/rows/{rowid}")
def update_table_row(table_name: str, rowid: int, payload: Dict[str, Any] = Body(...)):
    if table_name not in METADATA["tables"]:
        raise HTTPException(status_code=404, detail=f"Table '{table_name}' not found")
    valid_cols = {c["name"] for c in METADATA["tables"][table_name]["columns"]}
    data = {k: v for k, v in payload.items() if k in valid_cols and k != "_rowid_"}
    if not data:
        raise HTTPException(status_code=400, detail="No valid columns provided")
    sets_sql = ", ".join(f"[{k}] = ?" for k in data.keys())
    conn = get_conn()
    try:
        conn.execute(f"UPDATE [{table_name}] SET {sets_sql} WHERE rowid = ?", list(data.values()) + [rowid])
        conn.commit()
        return {"status": "updated", "rowid": rowid}
    finally:
        conn.close()


@app.delete("/api/tables/{table_name}/rows/{rowid}")
def delete_table_row(table_name: str, rowid: int):
    if table_name not in METADATA["tables"]:
        raise HTTPException(status_code=404, detail=f"Table '{table_name}' not found")
    conn = get_conn()
    try:
        conn.execute(f"DELETE FROM [{table_name}] WHERE rowid = ?", (rowid,))
        conn.commit()
        return {"status": "deleted", "rowid": rowid}
    finally:
        conn.close()


@app.post("/api/queries/{query_name}")
def run_access_query(query_name: str, params: Dict[str, Any] = Body(default={})):
    qinfo = METADATA["queries"].get(query_name)
    if not qinfo:
        raise HTTPException(status_code=404, detail=f"Query '{query_name}' not found")

    # Build SQLite SQL from MSysQueries AST
    from_items = qinfo.get("from", [])
    if not from_items:
        return {"query": query_name, "rows": [], "sql": "-- empty"}

    # Check if raw SQL expression exists in FROM
    first_expr = from_items[0].get("expr")
    if first_expr and first_expr.strip().upper().startswith("SELECT "):
        sql = first_expr
    else:
        sel_cols = []
        for s in qinfo.get("select", []):
            expr = s.get("expr")
            alias = s.get("alias")
            if expr:
                sel_cols.append(f"{expr} AS [{alias}]" if alias else expr)
        sel_sql = ", ".join(sel_cols) if sel_cols else "*"
        tables_sql = ", ".join(
            f"[{f['table']}]" + (f" AS [{f['alias']}]" if f.get("alias") else "")
            for f in from_items
            if f.get("table")
        )
        if not tables_sql:
            return {"query": query_name, "rows": [], "sql": "-- no source table"}
        sql = f"SELECT {sel_sql} FROM {tables_sql}"
        wheres = [w for w in qinfo.get("where", []) if w]
        if wheres:
            sql += " WHERE " + " AND ".join(f"({w})" for w in wheres)
        groups = [g for g in qinfo.get("group_by", []) if g]
        if groups:
            sql += " GROUP BY " + ", ".join(groups)
        orders = [f"{o['expr']} {'DESC' if o.get('dir') == 'D' else 'ASC'}" for o in qinfo.get("order_by", []) if o.get("expr")]
        if orders:
            sql += " ORDER BY " + ", ".join(orders)

    # Replace Access parameter placeholders [Forms]![Form]![Ctrl]
    def repl_param(m):
        ctrl = m.group(1).strip("[]")
        val = params.get(ctrl)
        if val is None:
            return "NULL"
        if isinstance(val, (int, float)):
            return str(val)
        return "'" + str(val).replace("'", "''") + "'"

    sql_clean = re.sub(r"\[?Forms\]?![^!]+!(\[?[^\s\)\],;]+\]?)", repl_param, sql, flags=re.IGNORECASE)
    sql_clean = sql_clean.replace('"', "'")

    conn = get_conn()
    try:
        cur = conn.execute(sql_clean)
        rows = [row_to_dict(r) for r in cur.fetchmany(500)]
        cols = list(rows[0].keys()) if rows else []
        return {"query": query_name, "sql": sql_clean, "columns": cols, "rows": rows}
    except Exception as e:
        return {"query": query_name, "sql": sql_clean, "error": str(e), "columns": [], "rows": []}
    finally:
        conn.close()


# ---- VBA Business Logic Endpoints ----

@app.post("/api/vba/barcode-lookup")
def vba_barcode_lookup(payload: Dict[str, Any] = Body(...)):
    """Implements Form_العملاء.bas -> txtBarcode_AfterUpdate & GetInstallmentNumbers."""
    code = str(payload.get("barcode", "")).strip()
    if not code:
        raise HTTPException(status_code=400, detail="الرجاء إدخال رقم الباركود أو كود العميل")
    conn = get_conn()
    try:
        cur = conn.execute(
            "SELECT rowid AS _rowid_, * FROM [العملاء] WHERE CAST([رقم] AS TEXT) = ? OR CAST([كود العميل] AS TEXT) = ?",
            (code, code),
        )
        custs = [row_to_dict(r) for r in cur.fetchall()]
        if not custs:
            return {"found": False, "message": "الرقم غير موجود في جدول العملاء!"}
        cust = custs[0]
        cust_code = cust.get("كود العميل")
        inst_cur = conn.execute(
            "SELECT rowid AS _rowid_, * FROM [أقساط] WHERE [كود العميل] = ? ORDER BY [رقم القسط] ASC",
            (cust_code,),
        )
        installments = [row_to_dict(r) for r in inst_cur.fetchall()]
        overdue_nums = _get_installment_numbers(conn, cust_code)
        unpaid = [i for i in installments if i.get("حالة الدفع") != "تم الدفع"]
        return {
            "found": True,
            "customer": cust,
            "installments_total": len(installments),
            "unpaid_count": len(unpaid),
            "next_unpaid": unpaid[0] if unpaid else None,
            "overdue_numbers": overdue_nums,
        }
    finally:
        conn.close()


@app.post("/api/vba/pay-installment")
def vba_pay_installment(payload: Dict[str, Any] = Body(...)):
    """Implements Form_أقساط.bas payment update & validation."""
    rowid = payload.get("rowid")
    paid_amount = float(payload.get("paid_amount", 0))
    receipt_no = payload.get("receipt_no", "")
    op_no = payload.get("operation_no", "")
    note = payload.get("note", "")
    box = payload.get("box", "")
    pay_date = payload.get("pay_date") or datetime.now().isoformat(timespec="seconds")

    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM [أقساط] WHERE rowid = ?", (rowid,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="القسط غير موجود")
        inst_amount = float(row["مبلغ القسط"] or 0)
        warning = None
        if abs(paid_amount - inst_amount) > 0.001:
            warning = f"تنبيه: الرقم في المبلغ المدفوع ({paid_amount}) لا يساوي مبلغ القسط ({inst_amount})!"
        conn.execute(
            """
            UPDATE [أقساط]
            SET [المبلغ المدفوع] = ?, [حالة الدفع] = 'تم الدفع',
                [تاريخ الدفع] = ?, [رقم ايصال الدفع] = ?,
                [رقم العملية] = ?, [ملاحظة] = ?
            WHERE rowid = ?
            """,
            (paid_amount, pay_date, receipt_no, op_no, note, rowid),
        )
        conn.commit()
        return {"status": "paid", "warning": warning, "box": box}
    finally:
        conn.close()


@app.post("/api/vba/complete-installments")
def vba_complete_installments(payload: Dict[str, Any] = Body(...)):
    """Implements Form_تحديد رقم القسط.bas -> btnCompleteInstallments_Click."""
    cust_code = payload.get("cust_code")
    max_inst = int(payload.get("max_installment", 0))
    amount = payload.get("amount")
    if not cust_code or max_inst <= 0:
        raise HTTPException(status_code=400, detail="يرجى تحديد كود العميل وأعلى رقم قسط")
    conn = get_conn()
    try:
        cur = conn.execute(
            "SELECT MAX([رقم القسط]) AS max_no, MAX([مبلغ القسط]) AS last_amt FROM [أقساط] WHERE [كود العميل] = ?",
            (cust_code,),
        ).fetchone()
        current_max = int(cur["max_no"] or 0)
        inst_amt = float(amount) if amount is not None else float(cur["last_amt"] or 0)
        added = 0
        for num in range(current_max + 1, max_inst + 1):
            conn.execute(
                """
                INSERT INTO [أقساط] ([كود العميل], [رقم القسط], [مبلغ القسط], [حالة الدفع], [المبلغ المدفوع])
                VALUES (?, ?, ?, 'لم يتم الدفع', 0)
                """,
                (cust_code, num, inst_amt),
            )
            added += 1
        conn.commit()
        return {"status": "completed", "added": added, "from": current_max + 1, "to": max_inst}
    finally:
        conn.close()


@app.get("/api/vba/overdue-list")
def vba_overdue_list():
    """Implements Form_متاخرين.bas & تاخير.bas."""
    conn = get_conn()
    try:
        today_iso = date.today().isoformat()
        cur_year = str(date.today().year)
        cur = conn.execute(
            """
            SELECT c.[كود العميل], c.[اسم العميل], c.[رقم الهاتف], c.[قيمة القسط],
                   COUNT(a.rowid) AS [عدد الأقساط المتأخرة],
                   SUM(COALESCE(a.[مبلغ القسط], 0)) AS [إجمالي المتأخر]
            FROM [العملاء] c
            INNER JOIN [أقساط] a ON c.[كود العميل] = a.[كود العميل]
            WHERE substr(a.[تاريخ القسط], 1, 10) <= ?
              AND substr(a.[تاريخ القسط], 1, 4) = ?
              AND a.[حالة الدفع] = 'لم يتم الدفع'
            GROUP BY c.[كود العميل], c.[اسم العميل], c.[رقم الهاتف], c.[قيمة القسط]
            ORDER BY [عدد الأقساط المتأخرة] DESC
            """,
            (today_iso, cur_year),
        )
        rows = []
        for r in cur.fetchall():
            d = row_to_dict(r)
            d["أرقام الأقساط المتأخرة"] = _get_installment_numbers(conn, d["كود العميل"])
            rows.append(d)
        msg_row = conn.execute("SELECT * FROM [رسالة التاخير] LIMIT 1").fetchone()
        template = msg_row[0] if msg_row else ""
        return {"rows": rows, "message_template": template}
    finally:
        conn.close()


@app.get("/api/vba/tafqeet")
def vba_tafqeet(amount: float = 0.0, currency: str = "ليرة سورية", sub_currency: str = "قرش"):
    return {"amount": amount, "text": no_to_txt(amount, currency, sub_currency)}


@app.get("/api/reports/{report_name}/data")
def get_report_data(report_name: str, cust_code: Optional[str] = None):
    rep = METADATA["reports"].get(report_name)
    if not rep:
        raise HTTPException(status_code=404, detail=f"Report '{report_name}' not found")
    conn = get_conn()
    try:
        rs = rep.get("record_source")
        rows = []
        if rs and rs in METADATA["tables"]:
            if cust_code and any(c["name"] == "كود العميل" for c in METADATA["tables"][rs]["columns"]):
                cur = conn.execute(f"SELECT * FROM [{rs}] WHERE CAST([كود العميل] AS TEXT) = ? LIMIT 200", (cust_code,))
            else:
                cur = conn.execute(f"SELECT * FROM [{rs}] LIMIT 200")
            rows = [row_to_dict(r) for r in cur.fetchall()]
        elif rs and rs.strip().upper().startswith("SELECT "):
            try:
                cur = conn.execute(rs.replace('"', "'"))
                rows = [row_to_dict(r) for r in cur.fetchmany(200)]
            except Exception:
                rows = []
        else:
            # Default fallback by report domain
            if "عميل" in report_name or "العملاء" in report_name or "ذمة" in report_name or "العقد" in report_name:
                q = "SELECT * FROM [العملاء]" + (" WHERE CAST([كود العميل] AS TEXT) = ?" if cust_code else "") + " LIMIT 100"
                cur = conn.execute(q, (cust_code,) if cust_code else ())
                rows = [row_to_dict(r) for r in cur.fetchall()]
            elif "شام" in report_name:
                cur = conn.execute("SELECT * FROM [شام كاش] LIMIT 100")
                rows = [row_to_dict(r) for r in cur.fetchall()]
            else:
                q = "SELECT * FROM [أقساط]" + (" WHERE CAST([كود العميل] AS TEXT) = ?" if cust_code else "") + " LIMIT 200"
                cur = conn.execute(q, (cust_code,) if cust_code else ())
                rows = [row_to_dict(r) for r in cur.fetchall()]
        return {"report": report_name, "meta": rep, "rows": rows}
    finally:
        conn.close()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
