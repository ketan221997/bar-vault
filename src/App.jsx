import { useState, useEffect, useCallback } from "react";
import { supabase } from "./supabase.js";

const CATEGORIES = ["Spirits", "Wine", "Beer", "Liqueur", "Mixer", "Other"];
const UNITS = ["bottles", "cans", "liters", "ml", "cases"];
const LOW_STOCK_THRESHOLD = 0.25;

function formatDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function getTodayISO() {
  return new Date().toISOString().split("T")[0];
}

export default function BarInventory() {
  const [inventory, setInventory] = useState([]);
  const [consumptionLog, setConsumptionLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState(null);

  const [activeTab, setActiveTab] = useState("dashboard");
  const [showAddItem, setShowAddItem] = useState(false);
  const [showConsume, setShowConsume] = useState(false);
  const [showCSVModal, setShowCSVModal] = useState(false);
  const [filterCategory, setFilterCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [notification, setNotification] = useState(null);
  const [editItem, setEditItem] = useState(null);
  const [csvText, setCsvText] = useState("");
  const [csvError, setCsvError] = useState("");

  const [newItem, setNewItem] = useState({
    name: "", category: "Spirits", quantity: "", unit: "bottles", capacity: "", min_stock: ""
  });
  const [consumeForm, setConsumeForm] = useState({
    item_id: "", amount: "", date: getTodayISO(), note: ""
  });

  const showNotif = useCallback((msg, type = "success") => {
    setNotification({ msg, type });
    setTimeout(() => setNotification(null), 3500);
  }, []);

  // ── Load all data from Supabase ──────────────────────────────
  async function loadData() {
    setLoading(true);
    setDbError(null);
    try {
      const [{ data: inv, error: invErr }, { data: logs, error: logErr }] = await Promise.all([
        supabase.from("inventory").select("*").order("name"),
        supabase.from("consumption_log").select("*").order("date", { ascending: false }).limit(200),
      ]);
      if (invErr) throw invErr;
      if (logErr) throw logErr;
      setInventory(inv || []);
      setConsumptionLog(logs || []);
    } catch (err) {
      setDbError(err.message || "Failed to connect to database");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadData(); }, []);

  // ── Real-time subscriptions ─────────────────────────────────
  useEffect(() => {
    const invChannel = supabase
      .channel("inventory-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory" }, () => loadData())
      .subscribe();

    const logChannel = supabase
      .channel("log-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "consumption_log" }, () => loadData())
      .subscribe();

    return () => {
      supabase.removeChannel(invChannel);
      supabase.removeChannel(logChannel);
    };
  }, []);

  // ── Derived state ────────────────────────────────────────────
  const lowStockItems = inventory.filter(i => i.quantity <= (i.min_stock ?? i.capacity * LOW_STOCK_THRESHOLD));
  const outOfStock = inventory.filter(i => i.quantity <= 0);
  const filteredInventory = inventory.filter(item => {
    const matchesCat = filterCategory === "All" || item.category === filterCategory;
    const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesSearch;
  });
  const topConsumed = Object.values(
    consumptionLog.reduce((acc, log) => {
      if (!acc[log.item_name]) acc[log.item_name] = { name: log.item_name, total: 0, unit: log.unit };
      acc[log.item_name].total += parseFloat(log.amount);
      return acc;
    }, {})
  ).sort((a, b) => b.total - a.total).slice(0, 5);

  // ── CRUD: Inventory ─────────────────────────────────────────
  async function addItem() {
    if (!newItem.name || !newItem.quantity || !newItem.capacity) {
      showNotif("Please fill all required fields", "error"); return;
    }
    const row = {
      name: newItem.name,
      category: newItem.category,
      quantity: parseFloat(newItem.quantity),
      unit: newItem.unit,
      capacity: parseFloat(newItem.capacity),
      min_stock: parseFloat(newItem.min_stock) || parseFloat(newItem.capacity) * LOW_STOCK_THRESHOLD,
    };
    const { error } = await supabase.from("inventory").insert(row);
    if (error) { showNotif(error.message, "error"); return; }
    setNewItem({ name: "", category: "Spirits", quantity: "", unit: "bottles", capacity: "", min_stock: "" });
    setShowAddItem(false);
    showNotif(`${row.name} added to inventory`);
  }

  async function saveEditItem() {
    const { error } = await supabase.from("inventory").update({
      name: editItem.name,
      category: editItem.category,
      quantity: editItem.quantity,
      unit: editItem.unit,
      capacity: editItem.capacity,
      min_stock: editItem.min_stock,
    }).eq("id", editItem.id);
    if (error) { showNotif(error.message, "error"); return; }
    setEditItem(null);
    showNotif("Item updated");
  }

  async function deleteItem(id) {
    const item = inventory.find(i => i.id === id);
    const { error } = await supabase.from("inventory").delete().eq("id", id);
    if (error) { showNotif(error.message, "error"); return; }
    showNotif(`${item?.name} removed`, "info");
  }

  // ── CRUD: Consumption ────────────────────────────────────────
  async function recordConsumption() {
    if (!consumeForm.item_id || !consumeForm.amount) {
      showNotif("Please select an item and enter amount", "error"); return;
    }
    const amount = parseFloat(consumeForm.amount);
    const item = inventory.find(i => i.id == consumeForm.item_id);
    if (!item) return;
    if (amount > item.quantity) { showNotif("Amount exceeds available stock!", "error"); return; }

    const { error: logErr } = await supabase.from("consumption_log").insert({
      item_id: item.id,
      item_name: item.name,
      category: item.category,
      amount,
      unit: item.unit,
      date: consumeForm.date,
      note: consumeForm.note,
    });
    if (logErr) { showNotif(logErr.message, "error"); return; }

    const { error: invErr } = await supabase.from("inventory")
      .update({ quantity: Math.max(0, item.quantity - amount) })
      .eq("id", item.id);
    if (invErr) { showNotif(invErr.message, "error"); return; }

    setConsumeForm({ item_id: "", amount: "", date: getTodayISO(), note: "" });
    setShowConsume(false);
    showNotif(`Recorded ${amount} ${item.unit} of ${item.name}`);
  }

  // ── CSV Import ───────────────────────────────────────────────
  async function parseCSV(text) {
    setCsvError("");
    const lines = text.trim().split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) { setCsvError("CSV must have a header row and at least one data row"); return; }

    const header = lines[0].toLowerCase().split(",").map(h => h.trim());
    if (!header.includes("item name")) { setCsvError('Missing required column: "item name"'); return; }
    if (!header.includes("amount")) { setCsvError('Missing required column: "amount"'); return; }

    const nameIdx = header.indexOf("item name");
    const amtIdx = header.indexOf("amount");
    const dateIdx = header.indexOf("date");
    const noteIdx = header.indexOf("note");

    let errors = [], logRows = [], inventoryUpdates = [];
    const inventoryCopy = inventory.map(i => ({ ...i }));

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",").map(c => c.trim());
      const name = cols[nameIdx];
      const amount = parseFloat(cols[amtIdx]);
      const date = dateIdx >= 0 && cols[dateIdx] ? cols[dateIdx] : getTodayISO();
      const note = noteIdx >= 0 ? (cols[noteIdx] || "") : "";

      const item = inventoryCopy.find(inv => inv.name.toLowerCase() === name.toLowerCase());
      if (!item) { errors.push(`Row ${i + 1}: "${name}" not found in inventory`); continue; }
      if (isNaN(amount) || amount <= 0) { errors.push(`Row ${i + 1}: Invalid amount`); continue; }

      const consumed = Math.min(amount, item.quantity);
      item.quantity = Math.max(0, item.quantity - consumed);

      logRows.push({ item_id: item.id, item_name: item.name, category: item.category, amount: consumed, unit: item.unit, date, note });
      const existing = inventoryUpdates.find(u => u.id === item.id);
      if (existing) existing.quantity = item.quantity;
      else inventoryUpdates.push({ id: item.id, quantity: item.quantity });
    }

    if (errors.length > 0) { setCsvError(errors.join("\n")); return; }

    const { error: logErr } = await supabase.from("consumption_log").insert(logRows);
    if (logErr) { setCsvError(logErr.message); return; }

    for (const upd of inventoryUpdates) {
      await supabase.from("inventory").update({ quantity: upd.quantity }).eq("id", upd.id);
    }

    setCsvText("");
    setShowCSVModal(false);
    showNotif(`Imported ${logRows.length} consumption entries`);
  }

  // ── Loading / Error screens ──────────────────────────────────
  if (loading) return (
    <div style={{ minHeight: "100vh", background: "#0a0a0f", display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 16 }}>
      <div style={{ fontSize: 48, animation: "spin 2s linear infinite" }}>🍾</div>
      <div style={{ fontFamily: "'Georgia', serif", color: "#c9a227", fontSize: 18, letterSpacing: 2 }}>LOADING BAR VAULT...</div>
      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  );

  if (dbError) return (
    <div style={{ minHeight: "100vh", background: "#0a0a0f", display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 16, padding: 24 }}>
      <div style={{ fontSize: 48 }}>⚠️</div>
      <div style={{ fontFamily: "'Georgia', serif", color: "#ef4444", fontSize: 20, textAlign: "center" }}>Database Connection Failed</div>
      <div style={{ fontFamily: "monospace", color: "#5a5a6a", fontSize: 13, maxWidth: 500, textAlign: "center", background: "#111", padding: 16, borderRadius: 8, border: "1px solid #2a2a35" }}>{dbError}</div>
      <div style={{ color: "#5a5a6a", fontSize: 13, fontFamily: "sans-serif", textAlign: "center", maxWidth: 400 }}>
        Check that your Supabase URL and Anon Key are correctly set in <code style={{ color: "#c9a227" }}>src/supabase.js</code>
      </div>
      <button onClick={loadData} style={{ marginTop: 8, padding: "10px 24px", background: "linear-gradient(135deg,#c9a227,#8b6914)", color: "#0a0a0f", border: "none", borderRadius: 8, cursor: "pointer", fontWeight: 700 }}>Retry</button>
    </div>
  );

  // ── Main UI ──────────────────────────────────────────────────
  return (
    <div style={{ minHeight: "100vh", background: "#0a0a0f", fontFamily: "'Georgia', 'Times New Roman', serif", color: "#e8dcc8" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700;900&family=Lato:wght@300;400;700&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        ::-webkit-scrollbar { width: 6px; } ::-webkit-scrollbar-track { background: #111; } ::-webkit-scrollbar-thumb { background: #8b6914; border-radius: 3px; }
        input, select, textarea { outline: none; } input:focus, select:focus, textarea:focus { border-color: #c9a227 !important; }
        .tab-btn { cursor: pointer; transition: all 0.2s; } .tab-btn:hover { background: rgba(201,162,39,0.1) !important; }
        .tab-active { background: rgba(201,162,39,0.15) !important; border-color: #c9a227 !important; color: #c9a227 !important; }
        .action-btn { cursor: pointer; transition: all 0.2s; border: none; } .action-btn:hover { transform: translateY(-1px); filter: brightness(1.1); }
        .card { background: linear-gradient(135deg,#141418 0%,#0e0e14 100%); border: 1px solid #2a2a35; border-radius: 12px; }
        .gold-btn { background: linear-gradient(135deg,#c9a227,#8b6914); color: #0a0a0f; font-weight: 700; border-radius: 8px; cursor: pointer; border: none; transition: all 0.2s; letter-spacing: 0.5px; }
        .gold-btn:hover { transform: translateY(-1px); box-shadow: 0 6px 24px rgba(201,162,39,0.3); }
        .ghost-btn { background: transparent; color: #c9a227; border: 1px solid #c9a227; border-radius: 8px; cursor: pointer; transition: all 0.2s; }
        .ghost-btn:hover { background: rgba(201,162,39,0.1); }
        .input-field { background: #0d0d12; border: 1px solid #2a2a35; border-radius: 8px; color: #e8dcc8; padding: 10px 14px; width: 100%; font-family: 'Lato', sans-serif; font-size: 14px; }
        .input-field::placeholder { color: #5a5a6a; }
        .progress-bar { height: 6px; background: #1a1a22; border-radius: 3px; overflow: hidden; }
        .progress-fill { height: 100%; border-radius: 3px; transition: width 0.5s ease; }
        .item-row:hover { background: rgba(201,162,39,0.04) !important; }
        .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.8); display: flex; align-items: center; justify-content: center; z-index: 100; padding: 20px; backdrop-filter: blur(4px); }
        .modal { background: #111118; border: 1px solid #2a2a35; border-radius: 16px; padding: 32px; width: 100%; max-width: 500px; max-height: 90vh; overflow-y: auto; }
        .notif { position: fixed; bottom: 24px; right: 24px; z-index: 200; padding: 14px 20px; border-radius: 10px; font-family: 'Lato', sans-serif; font-size: 14px; font-weight: 600; animation: slideIn 0.3s ease; }
        @keyframes slideIn { from { transform: translateX(100px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
        .badge { display: inline-block; padding: 3px 10px; border-radius: 20px; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; font-family: 'Lato', sans-serif; }
        .live-dot { width: 8px; height: 8px; background: #4ade80; border-radius: 50%; animation: pulse 2s infinite; }
        @keyframes pulse { 0%,100% { opacity:1; transform:scale(1); } 50% { opacity:0.5; transform:scale(1.3); } }
      `}</style>

      {/* Header */}
      <div style={{ background: "linear-gradient(180deg,#0d0d12 0%,#0a0a0f 100%)", borderBottom: "1px solid #1e1e28", padding: "0 24px" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", height: 72, flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div style={{ width: 44, height: 44, background: "linear-gradient(135deg,#c9a227,#8b6914)", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>🍾</div>
            <div>
              <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 900, color: "#c9a227", letterSpacing: 1 }}>BAR VAULT</div>
              <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 2, textTransform: "uppercase" }}>Inventory Management</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(74,222,128,0.08)", border: "1px solid rgba(74,222,128,0.2)", borderRadius: 20, padding: "4px 10px" }}>
              <div className="live-dot"></div>
              <span style={{ fontFamily: "'Lato', sans-serif", fontSize: 10, color: "#4ade80", letterSpacing: 1.5, textTransform: "uppercase" }}>Live</span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="ghost-btn" style={{ padding: "8px 16px", fontSize: 13, fontFamily: "'Lato', sans-serif" }} onClick={() => setShowCSVModal(true)}>📥 Import CSV</button>
            <button className="gold-btn" style={{ padding: "8px 18px", fontSize: 13, fontFamily: "'Lato', sans-serif" }} onClick={() => setShowConsume(true)}>+ Record Consumption</button>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ background: "#0a0a0f", borderBottom: "1px solid #1e1e28", padding: "0 24px" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", display: "flex", gap: 4, overflowX: "auto" }}>
          {[["dashboard","📊 Dashboard"],["inventory","🍶 Inventory"],["consumption","📋 Consumption Log"],["alerts",`⚠️ Alerts${lowStockItems.length ? ` (${lowStockItems.length})` : ""}`]].map(([key, label]) => (
            <button key={key} className={`tab-btn ${activeTab === key ? "tab-active" : ""}`}
              style={{ padding: "14px 20px", background: "transparent", border: "none", borderBottom: activeTab === key ? "2px solid #c9a227" : "2px solid transparent", color: activeTab === key ? "#c9a227" : "#5a5a6a", fontFamily: "'Lato', sans-serif", fontSize: 13, fontWeight: 600, letterSpacing: 0.5, whiteSpace: "nowrap" }}
              onClick={() => setActiveTab(key)}>{label}</button>
          ))}
        </div>
      </div>

      <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px" }}>

        {/* DASHBOARD */}
        {activeTab === "dashboard" && (
          <div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16, marginBottom: 24 }}>
              {[
                { label: "Total SKUs", value: inventory.length, icon: "📦", color: "#c9a227" },
                { label: "Total Units", value: inventory.reduce((s, i) => s + i.quantity, 0), icon: "🔢", color: "#6eb5ff" },
                { label: "Low Stock", value: lowStockItems.length, icon: "⚠️", color: "#f59e0b" },
                { label: "Out of Stock", value: outOfStock.length, icon: "🚨", color: "#ef4444" },
              ].map(stat => (
                <div key={stat.label} className="card" style={{ padding: "20px 24px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div>
                      <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 2, textTransform: "uppercase", marginBottom: 8 }}>{stat.label}</div>
                      <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 36, fontWeight: 700, color: stat.color }}>{stat.value}</div>
                    </div>
                    <div style={{ fontSize: 28 }}>{stat.icon}</div>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              <div className="card" style={{ padding: 24 }}>
                <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, color: "#e8dcc8", marginBottom: 20 }}>Stock Levels</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  {inventory.slice(0, 8).map(item => {
                    const pct = Math.min(100, (item.quantity / item.capacity) * 100);
                    const color = pct <= 25 ? "#ef4444" : pct <= 50 ? "#f59e0b" : "#4ade80";
                    return (
                      <div key={item.id}>
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                          <span style={{ fontFamily: "'Lato', sans-serif", fontSize: 13, color: "#c8bea0" }}>{item.name}</span>
                          <span style={{ fontFamily: "'Lato', sans-serif", fontSize: 12, color: "#5a5a6a" }}>{item.quantity}/{item.capacity} {item.unit}</span>
                        </div>
                        <div className="progress-bar"><div className="progress-fill" style={{ width: `${pct}%`, background: color }}></div></div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div className="card" style={{ padding: 24 }}>
                  <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, color: "#e8dcc8", marginBottom: 16 }}>Top Consumed</div>
                  {topConsumed.length === 0 ? (
                    <div style={{ color: "#5a5a6a", fontFamily: "'Lato', sans-serif", fontSize: 13 }}>No consumption recorded yet</div>
                  ) : topConsumed.map((item, i) => (
                    <div key={item.name} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 0", borderBottom: i < topConsumed.length - 1 ? "1px solid #1a1a22" : "none" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span style={{ fontFamily: "'Playfair Display', serif", color: "#c9a227", fontSize: 16, fontWeight: 700 }}>#{i + 1}</span>
                        <span style={{ fontFamily: "'Lato', sans-serif", fontSize: 13, color: "#c8bea0" }}>{item.name}</span>
                      </div>
                      <span style={{ fontFamily: "'Lato', sans-serif", fontSize: 12, color: "#5a5a6a" }}>{item.total} {item.unit}</span>
                    </div>
                  ))}
                </div>

                <div className="card" style={{ padding: 24 }}>
                  <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, color: "#e8dcc8", marginBottom: 16 }}>Needs Attention</div>
                  {lowStockItems.length === 0
                    ? <div style={{ color: "#4ade80", fontFamily: "'Lato', sans-serif", fontSize: 13 }}>✅ All items well stocked</div>
                    : lowStockItems.slice(0, 4).map(item => (
                      <div key={item.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: "1px solid #1a1a22" }}>
                        <span style={{ fontFamily: "'Lato', sans-serif", fontSize: 13, color: "#c8bea0" }}>{item.name}</span>
                        <span className="badge" style={{ background: item.quantity <= 0 ? "rgba(239,68,68,0.15)" : "rgba(245,158,11,0.15)", color: item.quantity <= 0 ? "#ef4444" : "#f59e0b" }}>
                          {item.quantity <= 0 ? "OUT" : `${item.quantity} left`}
                        </span>
                      </div>
                    ))
                  }
                </div>
              </div>
            </div>
          </div>
        )}

        {/* INVENTORY */}
        {activeTab === "inventory" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {["All", ...CATEGORIES].map(cat => (
                  <button key={cat} className={`tab-btn ${filterCategory === cat ? "tab-active" : ""}`}
                    style={{ padding: "6px 14px", background: "transparent", border: "1px solid #2a2a35", borderRadius: 20, color: filterCategory === cat ? "#c9a227" : "#5a5a6a", fontFamily: "'Lato', sans-serif", fontSize: 12, fontWeight: 600 }}
                    onClick={() => setFilterCategory(cat)}>{cat}</button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input className="input-field" placeholder="🔍 Search..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} style={{ width: 200, padding: "8px 14px" }} />
                <button className="gold-btn" style={{ padding: "8px 16px", fontSize: 13, fontFamily: "'Lato', sans-serif", whiteSpace: "nowrap" }} onClick={() => setShowAddItem(true)}>+ Add Item</button>
              </div>
            </div>

            <div className="card" style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 700 }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid #1e1e28" }}>
                    {["Item Name","Category","Stock","Level","Status","Actions"].map(h => (
                      <th key={h} style={{ padding: "14px 20px", textAlign: "left", fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 2, textTransform: "uppercase", fontWeight: 700 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredInventory.length === 0
                    ? <tr><td colSpan={6} style={{ padding: 40, textAlign: "center", color: "#5a5a6a", fontFamily: "'Lato', sans-serif" }}>No items found</td></tr>
                    : filteredInventory.map(item => {
                      const pct = Math.min(100, (item.quantity / item.capacity) * 100);
                      const isLow = item.quantity <= (item.min_stock ?? item.capacity * LOW_STOCK_THRESHOLD);
                      const isOut = item.quantity <= 0;
                      const barColor = isOut ? "#ef4444" : isLow ? "#f59e0b" : "#4ade80";
                      return (
                        <tr key={item.id} className="item-row" style={{ borderBottom: "1px solid #111118" }}>
                          <td style={{ padding: "14px 20px", fontFamily: "'Lato', sans-serif", fontSize: 14, color: "#e8dcc8", fontWeight: 600 }}>{item.name}</td>
                          <td style={{ padding: "14px 20px" }}><span className="badge" style={{ background: "rgba(201,162,39,0.1)", color: "#c9a227" }}>{item.category}</span></td>
                          <td style={{ padding: "14px 20px", fontFamily: "'Lato', sans-serif", fontSize: 13, color: "#8a8090" }}>
                            <span style={{ color: "#e8dcc8", fontWeight: 600 }}>{item.quantity}</span> / {item.capacity} {item.unit}
                          </td>
                          <td style={{ padding: "14px 20px", width: 120 }}>
                            <div className="progress-bar"><div className="progress-fill" style={{ width: `${pct}%`, background: barColor }}></div></div>
                            <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", marginTop: 4 }}>{Math.round(pct)}%</div>
                          </td>
                          <td style={{ padding: "14px 20px" }}>
                            <span className="badge" style={{ background: isOut ? "rgba(239,68,68,0.15)" : isLow ? "rgba(245,158,11,0.15)" : "rgba(74,222,128,0.15)", color: isOut ? "#ef4444" : isLow ? "#f59e0b" : "#4ade80" }}>
                              {isOut ? "Out of Stock" : isLow ? "Low Stock" : "OK"}
                            </span>
                          </td>
                          <td style={{ padding: "14px 20px" }}>
                            <div style={{ display: "flex", gap: 6 }}>
                              <button className="action-btn" style={{ padding: "5px 10px", background: "rgba(201,162,39,0.1)", color: "#c9a227", borderRadius: 6, fontSize: 12, fontFamily: "'Lato', sans-serif" }} onClick={() => setEditItem({ ...item })}>Edit</button>
                              <button className="action-btn" style={{ padding: "5px 10px", background: "rgba(239,68,68,0.1)", color: "#ef4444", borderRadius: 6, fontSize: 12, fontFamily: "'Lato', sans-serif" }} onClick={() => deleteItem(item.id)}>Delete</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  }
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* CONSUMPTION LOG */}
        {activeTab === "consumption" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
              <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, color: "#e8dcc8" }}>Consumption History</div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="ghost-btn" style={{ padding: "8px 16px", fontSize: 13, fontFamily: "'Lato', sans-serif" }} onClick={() => setShowCSVModal(true)}>📥 Import CSV</button>
                <button className="gold-btn" style={{ padding: "8px 16px", fontSize: 13, fontFamily: "'Lato', sans-serif" }} onClick={() => setShowConsume(true)}>+ Record</button>
              </div>
            </div>

            <div className="card" style={{ padding: 20, marginBottom: 16 }}>
              <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 12, color: "#5a5a6a", letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>CSV Format for Bulk Import</div>
              <code style={{ fontFamily: "monospace", fontSize: 12, color: "#c9a227", background: "rgba(201,162,39,0.08)", padding: "8px 12px", borderRadius: 6, display: "block" }}>
                item name,amount,date,note<br />
                Johnnie Walker Black,0.5,2024-01-15,Evening service<br />
                Corona Extra,12,2024-01-15,Happy hour
              </code>
            </div>

            <div className="card" style={{ overflowX: "auto" }}>
              {consumptionLog.length === 0
                ? <div style={{ padding: 60, textAlign: "center", color: "#5a5a6a", fontFamily: "'Lato', sans-serif" }}><div style={{ fontSize: 40, marginBottom: 12 }}>📋</div>No consumption recorded yet.</div>
                : <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 600 }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid #1e1e28" }}>
                      {["Date","Item","Category","Amount","Note"].map(h => (
                        <th key={h} style={{ padding: "14px 20px", textAlign: "left", fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 2, textTransform: "uppercase" }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {consumptionLog.map(log => (
                      <tr key={log.id} className="item-row" style={{ borderBottom: "1px solid #111118" }}>
                        <td style={{ padding: "12px 20px", fontFamily: "'Lato', sans-serif", fontSize: 13, color: "#5a5a6a" }}>{formatDate(log.date)}</td>
                        <td style={{ padding: "12px 20px", fontFamily: "'Lato', sans-serif", fontSize: 14, color: "#e8dcc8", fontWeight: 600 }}>{log.item_name}</td>
                        <td style={{ padding: "12px 20px" }}><span className="badge" style={{ background: "rgba(201,162,39,0.1)", color: "#c9a227" }}>{log.category}</span></td>
                        <td style={{ padding: "12px 20px", fontFamily: "'Lato', sans-serif", fontSize: 13, color: "#ef4444", fontWeight: 600 }}>-{log.amount} {log.unit}</td>
                        <td style={{ padding: "12px 20px", fontFamily: "'Lato', sans-serif", fontSize: 13, color: "#5a5a6a" }}>{log.note || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              }
            </div>
          </div>
        )}

        {/* ALERTS */}
        {activeTab === "alerts" && (
          <div>
            <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, color: "#e8dcc8", marginBottom: 20 }}>Stock Alerts</div>
            {outOfStock.length > 0 && (
              <div style={{ marginBottom: 24 }}>
                <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 12, color: "#ef4444", letterSpacing: 2, textTransform: "uppercase", marginBottom: 12, fontWeight: 700 }}>🚨 OUT OF STOCK ({outOfStock.length})</div>
                <div style={{ display: "grid", gap: 10 }}>
                  {outOfStock.map(item => (
                    <div key={item.id} className="card" style={{ padding: "16px 20px", borderColor: "rgba(239,68,68,0.3)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div>
                        <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 14, fontWeight: 700, color: "#e8dcc8", marginBottom: 4 }}>{item.name}</div>
                        <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 12, color: "#5a5a6a" }}>{item.category} · Max: {item.capacity} {item.unit}</div>
                      </div>
                      <span className="badge" style={{ background: "rgba(239,68,68,0.15)", color: "#ef4444", fontSize: 13 }}>OUT OF STOCK</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {lowStockItems.filter(i => i.quantity > 0).length > 0 && (
              <div>
                <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 12, color: "#f59e0b", letterSpacing: 2, textTransform: "uppercase", marginBottom: 12, fontWeight: 700 }}>⚠️ LOW STOCK ({lowStockItems.filter(i => i.quantity > 0).length})</div>
                <div style={{ display: "grid", gap: 10 }}>
                  {lowStockItems.filter(i => i.quantity > 0).map(item => {
                    const pct = Math.round((item.quantity / item.capacity) * 100);
                    return (
                      <div key={item.id} className="card" style={{ padding: "16px 20px", borderColor: "rgba(245,158,11,0.3)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ flex: 1, marginRight: 20 }}>
                          <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 14, fontWeight: 700, color: "#e8dcc8", marginBottom: 4 }}>{item.name}</div>
                          <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 12, color: "#5a5a6a", marginBottom: 8 }}>{item.category} · {item.quantity} of {item.capacity} {item.unit} remaining</div>
                          <div className="progress-bar" style={{ width: 200 }}><div className="progress-fill" style={{ width: `${pct}%`, background: "#f59e0b" }}></div></div>
                        </div>
                        <span className="badge" style={{ background: "rgba(245,158,11,0.15)", color: "#f59e0b", fontSize: 13 }}>{pct}% left</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {lowStockItems.length === 0 && (
              <div className="card" style={{ padding: 60, textAlign: "center" }}>
                <div style={{ fontSize: 50, marginBottom: 16 }}>✅</div>
                <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 24, color: "#4ade80", marginBottom: 8 }}>All Good!</div>
                <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 14, color: "#5a5a6a" }}>All items are well stocked</div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ADD ITEM MODAL */}
      {showAddItem && (
        <div className="modal-overlay" onClick={() => setShowAddItem(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, marginBottom: 24, color: "#c9a227" }}>Add New Item</div>
            <div style={{ display: "grid", gap: 14 }}>
              <div>
                <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Item Name *</label>
                <input className="input-field" placeholder="e.g. Absolut Vodka" value={newItem.name} onChange={e => setNewItem(p => ({ ...p, name: e.target.value }))} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Category</label>
                  <select className="input-field" value={newItem.category} onChange={e => setNewItem(p => ({ ...p, category: e.target.value }))}>
                    {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Unit</label>
                  <select className="input-field" value={newItem.unit} onChange={e => setNewItem(p => ({ ...p, unit: e.target.value }))}>
                    {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Current Stock *</label>
                  <input className="input-field" type="number" placeholder="e.g. 5" value={newItem.quantity} onChange={e => setNewItem(p => ({ ...p, quantity: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Max Capacity *</label>
                  <input className="input-field" type="number" placeholder="e.g. 12" value={newItem.capacity} onChange={e => setNewItem(p => ({ ...p, capacity: e.target.value }))} />
                </div>
              </div>
              <div>
                <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Min Stock Alert (optional)</label>
                <input className="input-field" type="number" placeholder="Defaults to 25% of capacity" value={newItem.min_stock} onChange={e => setNewItem(p => ({ ...p, min_stock: e.target.value }))} />
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                <button className="gold-btn" style={{ flex: 1, padding: 12, fontFamily: "'Lato', sans-serif", fontSize: 14 }} onClick={addItem}>Add to Inventory</button>
                <button className="ghost-btn" style={{ padding: "12px 20px", fontFamily: "'Lato', sans-serif", fontSize: 14 }} onClick={() => setShowAddItem(false)}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EDIT MODAL */}
      {editItem && (
        <div className="modal-overlay" onClick={() => setEditItem(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, marginBottom: 24, color: "#c9a227" }}>Edit Item</div>
            <div style={{ display: "grid", gap: 14 }}>
              <div>
                <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Item Name</label>
                <input className="input-field" value={editItem.name} onChange={e => setEditItem(p => ({ ...p, name: e.target.value }))} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Category</label>
                  <select className="input-field" value={editItem.category} onChange={e => setEditItem(p => ({ ...p, category: e.target.value }))}>
                    {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Unit</label>
                  <select className="input-field" value={editItem.unit} onChange={e => setEditItem(p => ({ ...p, unit: e.target.value }))}>
                    {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Stock</label>
                  <input className="input-field" type="number" value={editItem.quantity} onChange={e => setEditItem(p => ({ ...p, quantity: parseFloat(e.target.value) }))} />
                </div>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Capacity</label>
                  <input className="input-field" type="number" value={editItem.capacity} onChange={e => setEditItem(p => ({ ...p, capacity: parseFloat(e.target.value) }))} />
                </div>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Min Stock</label>
                  <input className="input-field" type="number" value={editItem.min_stock} onChange={e => setEditItem(p => ({ ...p, min_stock: parseFloat(e.target.value) }))} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                <button className="gold-btn" style={{ flex: 1, padding: 12, fontFamily: "'Lato', sans-serif", fontSize: 14 }} onClick={saveEditItem}>Save Changes</button>
                <button className="ghost-btn" style={{ padding: "12px 20px", fontFamily: "'Lato', sans-serif", fontSize: 14 }} onClick={() => setEditItem(null)}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CONSUME MODAL */}
      {showConsume && (
        <div className="modal-overlay" onClick={() => setShowConsume(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, marginBottom: 24, color: "#c9a227" }}>Record Consumption</div>
            <div style={{ display: "grid", gap: 14 }}>
              <div>
                <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Item *</label>
                <select className="input-field" value={consumeForm.item_id} onChange={e => setConsumeForm(p => ({ ...p, item_id: e.target.value }))}>
                  <option value="">Select item...</option>
                  {inventory.map(i => <option key={i.id} value={i.id}>{i.name} ({i.quantity} {i.unit} available)</option>)}
                </select>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Amount *</label>
                  <input className="input-field" type="number" step="0.1" placeholder="e.g. 1.5" value={consumeForm.amount} onChange={e => setConsumeForm(p => ({ ...p, amount: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Date</label>
                  <input className="input-field" type="date" value={consumeForm.date} onChange={e => setConsumeForm(p => ({ ...p, date: e.target.value }))} />
                </div>
              </div>
              <div>
                <label style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", display: "block", marginBottom: 6 }}>Note (optional)</label>
                <input className="input-field" placeholder="e.g. Friday evening service" value={consumeForm.note} onChange={e => setConsumeForm(p => ({ ...p, note: e.target.value }))} />
              </div>
              <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                <button className="gold-btn" style={{ flex: 1, padding: 12, fontFamily: "'Lato', sans-serif", fontSize: 14 }} onClick={recordConsumption}>Record</button>
                <button className="ghost-btn" style={{ padding: "12px 20px", fontFamily: "'Lato', sans-serif", fontSize: 14 }} onClick={() => setShowConsume(false)}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CSV MODAL */}
      {showCSVModal && (
        <div className="modal-overlay" onClick={() => { setShowCSVModal(false); setCsvError(""); }}>
          <div className="modal" style={{ maxWidth: 580 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 700, marginBottom: 8, color: "#c9a227" }}>Import CSV Consumption</div>
            <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 13, color: "#5a5a6a", marginBottom: 20 }}>Paste your daily consumption log in CSV format below.</div>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontFamily: "'Lato', sans-serif", fontSize: 11, color: "#5a5a6a", letterSpacing: 1.5, textTransform: "uppercase", marginBottom: 6 }}>Required format:</div>
              <code style={{ fontFamily: "monospace", fontSize: 12, color: "#c9a227", background: "rgba(201,162,39,0.08)", padding: "10px 14px", borderRadius: 6, display: "block", lineHeight: 1.8 }}>
                item name,amount,date,note<br />
                Johnnie Walker Black,0.5,2024-01-15,Evening<br />
                Corona Extra,12,2024-01-15,Happy hour
              </code>
            </div>
            <textarea className="input-field" rows={8} placeholder="Paste CSV here..." value={csvText} onChange={e => { setCsvText(e.target.value); setCsvError(""); }} style={{ fontFamily: "monospace", fontSize: 12, resize: "vertical" }} />
            {csvError && (
              <div style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 8, padding: "10px 14px", marginTop: 10, fontFamily: "monospace", fontSize: 12, color: "#ef4444", whiteSpace: "pre-wrap" }}>{csvError}</div>
            )}
            <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
              <button className="gold-btn" style={{ flex: 1, padding: 12, fontFamily: "'Lato', sans-serif", fontSize: 14 }} onClick={() => parseCSV(csvText)}>Import</button>
              <button className="ghost-btn" style={{ padding: "12px 20px", fontFamily: "'Lato', sans-serif", fontSize: 14 }} onClick={() => { setShowCSVModal(false); setCsvError(""); }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {notification && (
        <div className="notif" style={{ background: notification.type === "error" ? "rgba(239,68,68,0.95)" : notification.type === "info" ? "rgba(110,181,255,0.95)" : "rgba(74,222,128,0.95)", color: "#0a0a0f" }}>{notification.msg}</div>
      )}
    </div>
  );
}
