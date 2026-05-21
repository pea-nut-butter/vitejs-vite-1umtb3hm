import { useState, useEffect, useRef, useCallback } from "react";

// ─── CONFIG ───────────────────────────────────────────────────────────────────
const SHEET_ID = "1Ao-Tg8Mn4qOFHazSUAD6rQ51PRh93qX6wHU3RJx5R6A";
const DRIVE_API_KEY = "AIzaSyDbZHHIHgwdXHSrVjiYX2V7bZA3KDn0lVA"
const SCOPES = "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets.readonly";
const PROP_COLORS = ["#C8A97E", "#8BA888", "#8896B3", "#B38888"];

const PROPERTIES_STATIC = [
  { name: "41 River Bank Drive", type: "PPOR", color: "#C8A97E" },
  { name: "4 Arablan Way", type: "Investment", color: "#8BA888" },
  { name: "Officer", type: "Investment", color: "#8896B3" },
];

const fmt = (n) => isNaN(Number(n)) ? "$0" :
  Number(n).toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });

const parseAmt = (v) => parseFloat(String(v || 0).replace(/[$,]/g, "")) || 0;

async function askClaude(system, user) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1200,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  const data = await res.json();
  return data.content?.[0]?.text || "Unable to get response.";
}

// ─── GOOGLE DRIVE API ─────────────────────────────────────────────────────────
async function listDriveFiles(token, query = "") {
  const q = query
    ? `name contains '${query}' and trashed=false`
    : "trashed=false and (mimeType contains 'image/' or mimeType='application/pdf')";
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,createdTime,size,thumbnailLink,webViewLink)&pageSize=100&orderBy=createdTime desc`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const data = await res.json();
  return data.files || [];
}

async function getFileThumbnail(token, fileId) {
  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w200&access_token=${token}`;
}

// ─── CSV PARSER ───────────────────────────────────────────────────────────────
function parseCSV(text) {
  const rows = []; let cur = "", inQ = false; const cells = [];
  const push = () => { cells.push(cur.trim()); cur = ""; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inQ = !inQ;
    else if (ch === ',' && !inQ) push();
    else if ((ch === '\n' || ch === '\r') && !inQ) {
      push(); rows.push([...cells]); cells.length = 0;
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else cur += ch;
  }
  push(); if (cells.some(c => c)) rows.push([...cells]);
  return rows;
}

function parseSection(rows, headerIdx, nextIdx) {
  if (headerIdx < 0) return [];
  const headers = rows[headerIdx].map(h => h.trim());
  const end = nextIdx > headerIdx ? nextIdx : rows.length;
  return rows.slice(headerIdx + 1, end)
    .filter(r => r.some(c => c.trim() !== ""))
    .map(r => Object.fromEntries(headers.map((h, i) => [h, (r[i] || "").trim()])));
}

// ─── SHARED UI ────────────────────────────────────────────────────────────────
function Loader({ text = "Loading…" }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, color: "#444", fontSize: 12, fontFamily: "monospace", padding: 20 }}>
      {[0, 1, 2].map(i => (
        <div key={i} style={{ width: 5, height: 5, borderRadius: "50%", background: "#C8A97E", animation: "pulse 1s ease-in-out infinite", animationDelay: `${i * 0.2}s` }} />
      ))}
      <span>{text}</span>
    </div>
  );
}

function StatCard({ label, value, sub, accent }) {
  return (
    <div style={{ background: "#141414", border: "1px solid #222", borderRadius: 14, padding: "18px 22px", borderLeft: `3px solid ${accent}`, flex: 1, minWidth: 150 }}>
      <div style={{ color: "#555", fontSize: 9, letterSpacing: 2, textTransform: "uppercase", fontFamily: "monospace", marginBottom: 6 }}>{label}</div>
      <div style={{ color: "#F5F0E8", fontSize: 21, fontFamily: "'Cormorant Garamond', serif", fontWeight: 700 }}>{value}</div>
      {sub && <div style={{ color: "#3A3A3A", fontSize: 11, marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

function Modal({ children, onClose }) {
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.88)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, padding: 16 }}
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: "#141414", border: "1px solid #2A2A2A", borderRadius: 18, padding: 28, width: "100%", maxWidth: 520, maxHeight: "85vh", overflow: "auto" }}>
        {children}
      </div>
    </div>
  );
}

// ─── SIDEBAR ──────────────────────────────────────────────────────────────────
function Sidebar({ active, setActive, driveConnected }) {
  const nav = [
    { id: "dashboard", icon: "⌂", label: "Overview" },
    { id: "vault", icon: "⬡", label: "Vault" },
    { id: "expenses", icon: "◈", label: "Expenses" },
    { id: "export", icon: "⊞", label: "Export" },
    { id: "market", icon: "◉", label: "Market" },
    { id: "ai", icon: "✦", label: "AI" },
    { id: "scanner", icon: "⊡", label: "Scanner" },
    { id: "email", icon: "✉", label: "Email" },
  ];
  return (
    <aside style={{ width: 66, background: "#0B0B0B", borderRight: "1px solid #161616", display: "flex", flexDirection: "column", alignItems: "center", padding: "16px 0", gap: 2, flexShrink: 0 }}>
      <div style={{ fontFamily: "'Cormorant Garamond', serif", fontSize: 19, color: "#C8A97E", marginBottom: 18, letterSpacing: 3, fontWeight: 700 }}>PE</div>
      {nav.map(n => (
        <button key={n.id} onClick={() => setActive(n.id)} title={n.label} style={{
          width: 46, height: 46, borderRadius: 10, border: "none", cursor: "pointer",
          background: active === n.id ? "#1C1C1C" : "transparent",
          color: active === n.id ? "#C8A97E" : "#3A3A3A",
          fontSize: 16, display: "flex", flexDirection: "column", alignItems: "center",
          justifyContent: "center", transition: "all 0.15s", gap: 2, position: "relative",
        }}>
          <span>{n.icon}</span>
          <span style={{ fontSize: 6, letterSpacing: 0.5, fontFamily: "monospace", opacity: 0.7 }}>{n.label.toUpperCase()}</span>
          {n.id === "vault" && driveConnected && (
            <div style={{ position: "absolute", top: 6, right: 6, width: 5, height: 5, borderRadius: "50%", background: "#8BA888" }} />
          )}
        </button>
      ))}
    </aside>
  );
}

// ─── DASHBOARD ────────────────────────────────────────────────────────────────
function DashboardPage({ properties, expenses, driveFiles, driveConnected, onConnect }) {
  const totalValue = properties.reduce((s, p) => s + parseAmt(p["Current Valuation"]), 0);
  const totalLoan = properties.reduce((s, p) => s + parseAmt(p["Loan Valuation"]), 0);
  const totalOffset = properties.reduce((s, p) => s + parseAmt(p["Offset Balance"]), 0);
  const totalEquity = totalValue - (totalLoan - totalOffset);
  const totalExp = expenses.reduce((s, e) => s + parseAmt(e.amount), 0);
  const [selected, setSelected] = useState(null);

  return (
    <div style={{ padding: 28 }}>
      <div style={{ marginBottom: 24 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>Property Enterprise</div>
        <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>Portfolio Overview</h1>
        <div style={{ color: "#2E2E2E", fontSize: 11, marginTop: 4, fontFamily: "monospace" }}>{properties.length} properties · FY2026</div>
      </div>

      {!driveConnected && (
        <div style={{ background: "#1A1408", border: "1px solid #3A2E10", borderRadius: 12, padding: "14px 18px", marginBottom: 20, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div style={{ color: "#C8A97E", fontSize: 13, fontFamily: "'Cormorant Garamond', serif", fontWeight: 600 }}>Connect Google Drive</div>
            <div style={{ color: "#5A4A2A", fontSize: 11, marginTop: 2 }}>Sync your receipts, leases, and documents automatically</div>
          </div>
          <button onClick={onConnect} style={{ background: "#C8A97E", border: "none", borderRadius: 8, padding: "8px 16px", color: "#0A0A0A", fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>
            Connect Drive
          </button>
        </div>
      )}

      <div style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
        <StatCard label="Portfolio Value" value={fmt(totalValue)} sub={`${properties.length} properties`} accent="#C8A97E" />
        <StatCard label="Total Equity" value={fmt(totalEquity)} sub={`Net loan: ${fmt(totalLoan - totalOffset)}`} accent="#8BA888" />
        <StatCard label="Offset Balance" value={fmt(totalOffset)} sub="Reducing interest" accent="#8896B3" />
        <StatCard label="Total Expenses" value={fmt(totalExp)} sub={`${expenses.length} tracked`} accent="#B38888" />
      </div>

      <div style={{ marginBottom: 8, color: "#2E2E2E", fontSize: 9, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase" }}>Properties</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10, marginBottom: 20 }}>
        {properties.length > 0 ? properties.map((p, i) => {
          const val = parseAmt(p["Current Valuation"]);
          const loan = parseAmt(p["Loan Valuation"]);
          const offset = parseAmt(p["Offset Balance"]);
          const purchase = parseAmt(p["Purchase Price"]);
          const equity = val - (loan - offset);
          const color = PROP_COLORS[i] || "#888";
          return (
            <div key={i} onClick={() => setSelected(p)} style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 13, padding: 18, cursor: "pointer", position: "relative", overflow: "hidden", transition: "border-color 0.2s" }}
              onMouseEnter={e => e.currentTarget.style.borderColor = color}
              onMouseLeave={e => e.currentTarget.style.borderColor = "#1E1E1E"}>
              <div style={{ position: "absolute", top: 0, right: 0, width: 60, height: 60, background: color, opacity: 0.05, borderRadius: "0 13px 0 60px" }} />
              <div style={{ color, fontSize: 8, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase" }}>{p["Classification"]}</div>
              <div style={{ color: "#F5F0E8", fontSize: 15, fontFamily: "'Cormorant Garamond', serif", fontWeight: 600, margin: "3px 0 10px" }}>{p["Property name"]}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {[["Value", val ? fmt(val) : "—"], ["Loan", loan ? fmt(loan) : "—"], ["Equity", equity > 0 ? fmt(equity) : "—"], ["Growth", val && purchase ? `+${fmt(val - purchase)}` : "—"]].map(([k, v]) => (
                  <div key={k}>
                    <div style={{ color: "#2E2E2E", fontSize: 8, fontFamily: "monospace", textTransform: "uppercase" }}>{k}</div>
                    <div style={{ color: k === "Growth" ? "#8BA888" : "#C8A97E", fontSize: 13, fontFamily: "'Cormorant Garamond', serif" }}>{v}</div>
                  </div>
                ))}
              </div>
            </div>
          );
        }) : PROPERTIES_STATIC.map((p, i) => (
          <div key={i} style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 13, padding: 18 }}>
            <div style={{ color: p.color, fontSize: 8, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase" }}>{p.type}</div>
            <div style={{ color: "#F5F0E8", fontSize: 15, fontFamily: "'Cormorant Garamond', serif", fontWeight: 600, margin: "3px 0 8px" }}>{p.name}</div>
            <div style={{ color: "#2A2A2A", fontSize: 11 }}>Make sheet public to load data</div>
          </div>
        ))}
      </div>

      {driveConnected && driveFiles.length > 0 && (
        <>
          <div style={{ marginBottom: 8, color: "#2E2E2E", fontSize: 9, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase" }}>Recent Drive Files</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {driveFiles.slice(0, 6).map((f, i) => (
              <a key={i} href={f.webViewLink} target="_blank" rel="noopener noreferrer" style={{
                background: "#141414", border: "1px solid #1E1E1E", borderRadius: 10, padding: "10px 14px",
                color: "#888", fontSize: 11, textDecoration: "none", fontFamily: "monospace",
                display: "flex", alignItems: "center", gap: 6, transition: "border-color 0.15s",
              }}
                onMouseEnter={e => e.currentTarget.style.borderColor = "#C8A97E"}
                onMouseLeave={e => e.currentTarget.style.borderColor = "#1E1E1E"}
              >
                <span>{f.mimeType?.includes("pdf") ? "📄" : "🖼"}</span>
                <span style={{ maxWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
              </a>
            ))}
          </div>
        </>
      )}

      {selected && (
        <Modal onClose={() => setSelected(null)}>
          <div style={{ color: "#C8A97E", fontSize: 9, letterSpacing: 2, fontFamily: "monospace" }}>{selected["Classification"]}</div>
          <h2 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", margin: "4px 0 18px", fontSize: 22 }}>{selected["Property name"]}</h2>
          {[["Purchase Price", selected["Purchase Price"]], ["Current Value", selected["Current Valuation"]], ["Loan", selected["Loan Valuation"]], ["Offset", selected["Offset Balance"]], ["LVR", selected["LVR%"] ? selected["LVR%"] + "%" : "—"]].map(([k, v]) => (
            <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "9px 0", borderBottom: "1px solid #1E1E1E" }}>
              <span style={{ color: "#444", fontSize: 12 }}>{k}</span>
              <span style={{ color: "#C8A97E", fontSize: 13, fontFamily: "'Cormorant Garamond', serif" }}>{v || "—"}</span>
            </div>
          ))}
          <button onClick={() => setSelected(null)} style={{ marginTop: 18, width: "100%", padding: 10, background: "#1A1A1A", border: "none", borderRadius: 10, color: "#555", cursor: "pointer" }}>Close</button>
        </Modal>
      )}
    </div>
  );
}

// ─── VAULT (GOOGLE DRIVE FILES) ───────────────────────────────────────────────
function VaultPage({ driveFiles, driveConnected, onConnect, token, loadingDrive }) {
  const [filter, setFilter] = useState("All");
  const [propFilter, setPropFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [assignments, setAssignments] = useState(() => {
    try { return JSON.parse(localStorage.getItem("pe_assignments") || "{}"); } catch { return {}; }
  });
  const [assigning, setAssigning] = useState(null);

  const saveAssignment = (fileId, prop) => {
    const next = { ...assignments, [fileId]: prop };
    setAssignments(next);
    localStorage.setItem("pe_assignments", JSON.stringify(next));
    setAssigning(null);
  };

  const typeOf = (f) => {
    if (f.mimeType?.includes("pdf")) return "PDF";
    if (f.mimeType?.includes("image")) return "Image";
    return "File";
  };

  const filtered = driveFiles.filter(f => {
    const matchSearch = !search || f.name.toLowerCase().includes(search.toLowerCase());
    const matchProp = propFilter === "All" || assignments[f.id] === propFilter;
    const matchType = filter === "All" || typeOf(f) === filter;
    return matchSearch && matchProp && matchType;
  });

  if (!driveConnected) return (
    <div style={{ padding: 28 }}>
      <div style={{ marginBottom: 24 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>Document Storage</div>
        <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>The Vault</h1>
      </div>
      <div style={{ background: "#141414", border: "2px dashed #222", borderRadius: 16, padding: 48, textAlign: "center" }}>
        <div style={{ fontSize: 36, marginBottom: 14, opacity: 0.3 }}>⬡</div>
        <div style={{ color: "#C8A97E", fontSize: 18, fontFamily: "'Cormorant Garamond', serif", fontWeight: 600, marginBottom: 8 }}>Connect Google Drive</div>
        <div style={{ color: "#3A3A3A", fontSize: 12, marginBottom: 20, lineHeight: 1.8 }}>
          All your receipts, leases, contracts, and property photos<br />will appear here automatically, organised by property.
        </div>
        <button onClick={onConnect} style={{ background: "#C8A97E", border: "none", borderRadius: 10, padding: "12px 28px", color: "#0A0A0A", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
          Connect Google Drive
        </button>
      </div>
    </div>
  );

  return (
    <div style={{ padding: 28 }}>
      <div style={{ marginBottom: 20 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>Document Storage</div>
        <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>The Vault</h1>
        <div style={{ color: "#2E2E2E", fontSize: 11, marginTop: 4, fontFamily: "monospace" }}>{driveFiles.length} files from Google Drive</div>
      </div>

      {/* Search + filters */}
      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search files…"
        style={{ width: "100%", background: "#141414", border: "1px solid #1E1E1E", borderRadius: 10, padding: "10px 14px", color: "#F5F0E8", fontSize: 13, outline: "none", marginBottom: 12, fontFamily: "monospace", boxSizing: "border-box" }} />

      <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
        {["All", "PDF", "Image"].map(t => (
          <button key={t} onClick={() => setFilter(t)} style={{
            padding: "4px 12px", borderRadius: 20, border: "1px solid", cursor: "pointer", fontSize: 11, fontFamily: "monospace",
            background: filter === t ? "#C8A97E" : "transparent", borderColor: filter === t ? "#C8A97E" : "#222",
            color: filter === t ? "#0A0A0A" : "#555",
          }}>{t}</button>
        ))}
        <div style={{ width: 1, background: "#222", margin: "0 4px" }} />
        {["All", ...PROPERTIES_STATIC.map(p => p.name)].map(p => (
          <button key={p} onClick={() => setPropFilter(p)} style={{
            padding: "4px 12px", borderRadius: 20, border: "1px solid", cursor: "pointer", fontSize: 11, fontFamily: "monospace",
            background: propFilter === p ? "#8896B3" : "transparent", borderColor: propFilter === p ? "#8896B3" : "#222",
            color: propFilter === p ? "#0A0A0A" : "#555",
          }}>{p === "All" ? "All Properties" : p.split(" ").slice(0, 2).join(" ")}</button>
        ))}
      </div>

      {loadingDrive ? <Loader text="Syncing Google Drive…" /> : (
        <div style={{ display: "grid", gap: 8 }}>
          {filtered.length === 0 && (
            <div style={{ color: "#333", fontSize: 13, padding: 20, textAlign: "center", fontFamily: "monospace" }}>No files found</div>
          )}
          {filtered.map((f, i) => {
            const assigned = assignments[f.id];
            const propColor = PROP_COLORS[PROPERTIES_STATIC.findIndex(p => p.name === assigned)] || "#444";
            return (
              <div key={i} style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 11, padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, transition: "border-color 0.15s" }}
                onMouseEnter={e => e.currentTarget.style.borderColor = "#2A2A2A"}
                onMouseLeave={e => e.currentTarget.style.borderColor = "#1E1E1E"}>
                <div style={{ fontSize: 20, flexShrink: 0 }}>{f.mimeType?.includes("pdf") ? "📄" : "🖼"}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ color: "#D0C8BC", fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{f.name}</div>
                  <div style={{ color: "#2E2E2E", fontSize: 10, marginTop: 2, fontFamily: "monospace" }}>
                    {new Date(f.createdTime).toLocaleDateString("en-AU")}
                    {f.size ? ` · ${Math.round(f.size / 1024)}KB` : ""}
                  </div>
                </div>
                {assigned ? (
                  <div style={{ background: propColor + "22", border: `1px solid ${propColor}44`, borderRadius: 6, padding: "3px 8px", color: propColor, fontSize: 10, fontFamily: "monospace", whiteSpace: "nowrap", cursor: "pointer" }}
                    onClick={() => setAssigning(f)}>
                    {assigned.split(" ").slice(0, 2).join(" ")} ✎
                  </div>
                ) : (
                  <button onClick={() => setAssigning(f)} style={{ background: "transparent", border: "1px solid #222", borderRadius: 6, color: "#444", padding: "3px 10px", fontSize: 10, cursor: "pointer", fontFamily: "monospace", whiteSpace: "nowrap" }}>
                    + Assign
                  </button>
                )}
                <a href={f.webViewLink} target="_blank" rel="noopener noreferrer" style={{ background: "transparent", border: "1px solid #1E1E1E", borderRadius: 6, color: "#555", padding: "3px 10px", fontSize: 10, cursor: "pointer", fontFamily: "monospace", textDecoration: "none" }}>
                  View ↗
                </a>
              </div>
            );
          })}
        </div>
      )}

      {assigning && (
        <Modal onClose={() => setAssigning(null)}>
          <div style={{ color: "#C8A97E", fontSize: 9, letterSpacing: 2, fontFamily: "monospace", marginBottom: 8 }}>ASSIGN TO PROPERTY</div>
          <div style={{ color: "#F5F0E8", fontSize: 14, fontFamily: "'Cormorant Garamond', serif", marginBottom: 18 }}>{assigning.name}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {PROPERTIES_STATIC.map((p, i) => (
              <button key={i} onClick={() => saveAssignment(assigning.id, p.name)} style={{
                background: "#0F0F0F", border: `1px solid ${p.color}44`, borderRadius: 10, padding: "12px 16px",
                color: p.color, fontSize: 13, cursor: "pointer", textAlign: "left", fontFamily: "'Cormorant Garamond', serif",
              }}>{p.name} <span style={{ color: "#333", fontSize: 10, fontFamily: "monospace" }}>— {p.type}</span></button>
            ))}
            <button onClick={() => setAssigning(null)} style={{ background: "transparent", border: "none", color: "#444", fontSize: 12, cursor: "pointer", marginTop: 4 }}>Cancel</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── EXPENSES WITH RECEIPT ATTACHMENT ─────────────────────────────────────────
function ExpensesPage({ expenses, setExpenses, driveFiles, driveConnected }) {
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ date: new Date().toISOString().split("T")[0], property: PROPERTIES_STATIC[0].name, category: "Maintenance", vendor: "", amount: "", description: "", gst: "", receiptFile: null, receiptDriveId: "" });
  const [scanning, setScanning] = useState(false);
  const [filterProp, setFilterProp] = useState("All");
  const [filterCat, setFilterCat] = useState("All");

  const categories = ["Maintenance", "Insurance", "Rates", "Repairs", "Agent Fees", "Interest", "Depreciation", "Legal", "Advertising", "Other"];

  const scanReceipt = async (file) => {
    setScanning(true);
    try {
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const base64 = ev.target.result.split(",")[1];
        const mediaType = file.type;
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "claude-sonnet-4-20250514", max_tokens: 800,
            messages: [{ role: "user", content: [
              { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
              { type: "text", text: "Extract from this receipt/invoice. Return ONLY JSON (no markdown): {amount, gst, date (YYYY-MM-DD), vendor, category (Maintenance/Insurance/Rates/Repairs/Agent Fees/Interest/Other), description}" }
            ]}],
          }),
        });
        const data = await res.json();
        const raw = data.content?.[0]?.text || "{}";
        const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
        setForm(f => ({ ...f, ...parsed, receiptFile: file, amount: String(parsed.amount || ""), gst: String(parsed.gst || "") }));
        setScanning(false);
      };
      reader.readAsDataURL(file);
    } catch { setScanning(false); }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (file) scanReceipt(file);
  };

  const saveExpense = () => {
    if (!form.amount || !form.vendor) return;
    const newExp = {
      id: Date.now(),
      date: form.date,
      property: form.property,
      category: form.category,
      vendor: form.vendor,
      amount: parseFloat(form.amount),
      gst: parseFloat(form.gst) || 0,
      description: form.description,
      receiptName: form.receiptFile?.name || "",
      receiptUrl: form.receiptFile ? URL.createObjectURL(form.receiptFile) : "",
      receiptDriveId: form.receiptDriveId,
    };
    const next = [...expenses, newExp];
    setExpenses(next);
    localStorage.setItem("pe_expenses", JSON.stringify(next));
    setShowAdd(false);
    setForm({ date: new Date().toISOString().split("T")[0], property: PROPERTIES_STATIC[0].name, category: "Maintenance", vendor: "", amount: "", description: "", gst: "", receiptFile: null, receiptDriveId: "" });
  };

  const deleteExpense = (id) => {
    const next = expenses.filter(e => e.id !== id);
    setExpenses(next);
    localStorage.setItem("pe_expenses", JSON.stringify(next));
  };

  const filtered = expenses.filter(e =>
    (filterProp === "All" || e.property === filterProp) &&
    (filterCat === "All" || e.category === filterCat)
  );

  const total = filtered.reduce((s, e) => s + e.amount, 0);
  const totalGST = filtered.reduce((s, e) => s + e.gst, 0);

  return (
    <div style={{ padding: 28 }}>
      <div style={{ marginBottom: 20, display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>Financial Tracking</div>
          <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>Expenses</h1>
        </div>
        <button onClick={() => setShowAdd(true)} style={{ background: "#C8A97E", border: "none", borderRadius: 10, padding: "10px 18px", color: "#0A0A0A", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
          + Add Expense
        </button>
      </div>

      <div style={{ display: "flex", gap: 10, marginBottom: 16, flexWrap: "wrap" }}>
        <StatCard label="Total Expenses" value={fmt(total)} sub={`${filtered.length} entries`} accent="#C8A97E" />
        <StatCard label="GST Credits" value={fmt(totalGST)} sub="BAS input tax credits" accent="#8BA888" />
        <StatCard label="Est. Tax Saving" value={fmt(total * 0.37)} sub="At 37% marginal rate" accent="#8896B3" />
      </div>

      {/* Filters */}
      <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
        {["All", ...PROPERTIES_STATIC.map(p => p.name)].map(p => (
          <button key={p} onClick={() => setFilterProp(p)} style={{
            padding: "3px 11px", borderRadius: 20, border: "1px solid", cursor: "pointer", fontSize: 10, fontFamily: "monospace",
            background: filterProp === p ? "#C8A97E" : "transparent", borderColor: filterProp === p ? "#C8A97E" : "#222",
            color: filterProp === p ? "#0A0A0A" : "#444",
          }}>{p === "All" ? "All" : p.split(" ").slice(0, 2).join(" ")}</button>
        ))}
        <div style={{ width: 1, background: "#222" }} />
        {["All", ...categories.slice(0, 5)].map(c => (
          <button key={c} onClick={() => setFilterCat(c)} style={{
            padding: "3px 11px", borderRadius: 20, border: "1px solid", cursor: "pointer", fontSize: 10, fontFamily: "monospace",
            background: filterCat === c ? "#8896B3" : "transparent", borderColor: filterCat === c ? "#8896B3" : "#222",
            color: filterCat === c ? "#0A0A0A" : "#444",
          }}>{c}</button>
        ))}
      </div>

      <div style={{ display: "grid", gap: 8 }}>
        {filtered.length === 0 && (
          <div style={{ background: "#141414", border: "2px dashed #1E1E1E", borderRadius: 13, padding: 32, textAlign: "center" }}>
            <div style={{ color: "#333", fontSize: 13, fontFamily: "'Cormorant Garamond', serif" }}>No expenses yet — tap + Add Expense to get started</div>
            <div style={{ color: "#222", fontSize: 11, marginTop: 6 }}>Upload a receipt and AI will extract all details automatically</div>
          </div>
        )}
        {filtered.map((e) => {
          const propColor = PROP_COLORS[PROPERTIES_STATIC.findIndex(p => p.name === e.property)] || "#888";
          return (
            <div key={e.id} style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 12, padding: "14px 16px", display: "flex", gap: 12, alignItems: "center" }}>
              <div style={{ width: 5, height: 5, borderRadius: "50%", background: propColor, flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: "#D0C8BC", fontSize: 13 }}>{e.vendor} <span style={{ color: "#333", fontSize: 11 }}>— {e.description}</span></div>
                <div style={{ color: "#2E2E2E", fontSize: 10, marginTop: 2, fontFamily: "monospace" }}>
                  {e.date} · {e.property.split(" ").slice(0, 2).join(" ")} · {e.category}
                  {e.gst > 0 && ` · GST: ${fmt(e.gst)}`}
                </div>
              </div>
              {e.receiptName && (
                e.receiptUrl ? (
                  <a href={e.receiptUrl} target="_blank" rel="noopener noreferrer" style={{ background: "#1A1A1A", border: "1px solid #2A2A2A", borderRadius: 6, padding: "3px 9px", color: "#8BA888", fontSize: 10, textDecoration: "none", fontFamily: "monospace", whiteSpace: "nowrap" }}>
                    🧾 Receipt
                  </a>
                ) : (
                  <div style={{ background: "#1A1A1A", border: "1px solid #2A2A2A", borderRadius: 6, padding: "3px 9px", color: "#555", fontSize: 10, fontFamily: "monospace", whiteSpace: "nowrap" }}>🧾 {e.receiptName}</div>
                )
              )}
              <div style={{ color: "#C8A97E", fontFamily: "'Cormorant Garamond', serif", fontSize: 15, flexShrink: 0 }}>{fmt(e.amount)}</div>
              <button onClick={() => deleteExpense(e.id)} style={{ background: "transparent", border: "none", color: "#333", cursor: "pointer", fontSize: 14, padding: "0 4px" }}>×</button>
            </div>
          );
        })}
      </div>

      {/* Add Expense Modal */}
      {showAdd && (
        <Modal onClose={() => setShowAdd(false)}>
          <div style={{ color: "#C8A97E", fontSize: 9, letterSpacing: 2, fontFamily: "monospace", marginBottom: 14 }}>ADD EXPENSE</div>

          {/* Receipt upload */}
          <div style={{ background: "#0F0F0F", border: "2px dashed #222", borderRadius: 10, padding: 16, marginBottom: 14, textAlign: "center" }}>
            <input type="file" accept="image/*,application/pdf" onChange={handleFileUpload} style={{ display: "none" }} id="receipt-upload" />
            <label htmlFor="receipt-upload" style={{ cursor: "pointer" }}>
              {scanning ? <Loader text="AI scanning receipt…" /> : (
                <>
                  <div style={{ fontSize: 22, marginBottom: 4 }}>🧾</div>
                  <div style={{ color: form.receiptFile ? "#8BA888" : "#C8A97E", fontSize: 12 }}>
                    {form.receiptFile ? `✓ ${form.receiptFile.name} — fields auto-filled` : "Upload receipt — AI extracts details"}
                  </div>
                </>
              )}
            </label>
          </div>

          {/* Drive file picker */}
          {driveConnected && driveFiles.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <label style={{ color: "#444", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Or link from Google Drive</label>
              <select value={form.receiptDriveId} onChange={e => setForm(f => ({ ...f, receiptDriveId: e.target.value }))}
                style={{ display: "block", width: "100%", marginTop: 5, background: "#0F0F0F", border: "1px solid #1E1E1E", borderRadius: 8, padding: "8px 12px", color: "#888", fontSize: 12, outline: "none" }}>
                <option value="">— Select Drive file —</option>
                {driveFiles.map((f, i) => <option key={i} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
            {[["date", "Date", "date"], ["vendor", "Vendor / Payee", "text"], ["amount", "Amount ($)", "number"], ["gst", "GST ($)", "number"]].map(([key, label, type]) => (
              <div key={key}>
                <label style={{ color: "#444", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>{label}</label>
                <input type={type} value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
                  style={{ display: "block", width: "100%", marginTop: 4, background: "#0F0F0F", border: "1px solid #1E1E1E", borderRadius: 8, padding: "8px 11px", color: "#F5F0E8", fontSize: 13, outline: "none", boxSizing: "border-box" }} />
              </div>
            ))}
          </div>

          <div style={{ marginBottom: 10 }}>
            <label style={{ color: "#444", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Property</label>
            <select value={form.property} onChange={e => setForm(f => ({ ...f, property: e.target.value }))}
              style={{ display: "block", width: "100%", marginTop: 4, background: "#0F0F0F", border: "1px solid #1E1E1E", borderRadius: 8, padding: "8px 11px", color: "#F5F0E8", fontSize: 13, outline: "none" }}>
              {PROPERTIES_STATIC.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
            </select>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
            <div>
              <label style={{ color: "#444", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Category</label>
              <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                style={{ display: "block", width: "100%", marginTop: 4, background: "#0F0F0F", border: "1px solid #1E1E1E", borderRadius: 8, padding: "8px 11px", color: "#F5F0E8", fontSize: 13, outline: "none" }}>
                {categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label style={{ color: "#444", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Description</label>
              <input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                style={{ display: "block", width: "100%", marginTop: 4, background: "#0F0F0F", border: "1px solid #1E1E1E", borderRadius: 8, padding: "8px 11px", color: "#F5F0E8", fontSize: 13, outline: "none", boxSizing: "border-box" }} />
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
            <button onClick={saveExpense} style={{ flex: 1, padding: "12px", background: "#C8A97E", border: "none", borderRadius: 10, color: "#0A0A0A", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Save Expense</button>
            <button onClick={() => setShowAdd(false)} style={{ padding: "12px 16px", background: "#1A1A1A", border: "none", borderRadius: 10, color: "#555", cursor: "pointer" }}>Cancel</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── EXPORT FOR ACCOUNTANT ────────────────────────────────────────────────────
function ExportPage({ expenses }) {
  const [filterProp, setFilterProp] = useState("All");
  const [year, setYear] = useState("2026");

  const filtered = expenses.filter(e =>
    (filterProp === "All" || e.property === filterProp) &&
    (e.date?.startsWith(year) || e.date?.startsWith(String(parseInt(year) - 1)))
  );

  const total = filtered.reduce((s, e) => s + e.amount, 0);
  const totalGST = filtered.reduce((s, e) => s + e.gst, 0);

  const byCat = {};
  filtered.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });

  const byProp = {};
  filtered.forEach(e => { byProp[e.property] = (byProp[e.property] || 0) + e.amount; });

  const downloadCSV = () => {
    const rows = [
      ["Date", "Property", "Category", "Vendor", "Description", "Amount", "GST", "Receipt"],
      ...filtered.map(e => [e.date, e.property, e.category, e.vendor, e.description, e.amount, e.gst, e.receiptName || ""])
    ];
    const csv = rows.map(r => r.map(v => `"${v}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url;
    a.download = `Property_Expenses_FY${year}_${filterProp.replace(/ /g, "_")}.csv`;
    a.click();
  };

  const downloadHTML = () => {
    const rows = filtered.map(e => `
      <tr>
        <td>${e.date}</td><td>${e.property}</td><td>${e.category}</td>
        <td>${e.vendor}</td><td>${e.description}</td>
        <td style="text-align:right">$${e.amount.toFixed(2)}</td>
        <td style="text-align:right">$${e.gst.toFixed(2)}</td>
        <td>${e.receiptName ? "✓" : ""}</td>
      </tr>`).join("");

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Property Expense Report FY${year}</title>
    <style>body{font-family:Georgia,serif;color:#1a1a1a;max-width:900px;margin:40px auto;padding:0 20px}
    h1{font-size:28px;margin-bottom:4px}h2{font-size:16px;color:#666;font-weight:normal;margin:0 0 32px}
    table{width:100%;border-collapse:collapse;margin-top:20px;font-size:13px}
    th{background:#1a1a1a;color:white;padding:10px 12px;text-align:left}
    td{padding:8px 12px;border-bottom:1px solid #eee}tr:nth-child(even){background:#f9f9f9}
    .summary{display:grid;grid-template-columns:1fr 1fr 1fr;gap:20px;margin:24px 0}
    .stat{background:#f5f5f5;padding:16px;border-radius:8px}
    .stat-val{font-size:22px;font-weight:bold;margin-top:4px}
    .footer{margin-top:40px;color:#999;font-size:11px;border-top:1px solid #eee;padding-top:12px}
    </style></head><body>
    <h1>Property Investment Expense Report</h1>
    <h2>Financial Year ${year} · ${filterProp === "All" ? "All Properties" : filterProp} · Generated ${new Date().toLocaleDateString("en-AU")}</h2>
    <div class="summary">
      <div class="stat"><div>Total Expenses</div><div class="stat-val">$${total.toFixed(2)}</div></div>
      <div class="stat"><div>GST Credits</div><div class="stat-val">$${totalGST.toFixed(2)}</div></div>
      <div class="stat"><div>Est. Tax Saving (37%)</div><div class="stat-val">$${(total * 0.37).toFixed(2)}</div></div>
    </div>
    <table><thead><tr><th>Date</th><th>Property</th><th>Category</th><th>Vendor</th><th>Description</th><th>Amount</th><th>GST</th><th>Receipt</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <div class="footer">This report was generated by Property Enterprise. Please verify all figures with your accountant. All amounts in AUD.</div>
    </body></html>`;

    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url;
    a.download = `Property_Expense_Report_FY${year}.html`;
    a.click();
  };

  return (
    <div style={{ padding: 28 }}>
      <div style={{ marginBottom: 20 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>Accountant Ready</div>
        <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>Export Report</h1>
        <div style={{ color: "#2E2E2E", fontSize: 11, marginTop: 4 }}>Download your expense report with receipts for your accountant</div>
      </div>

      <div style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
        <div>
          <label style={{ color: "#444", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Financial Year</label>
          <select value={year} onChange={e => setYear(e.target.value)} style={{ display: "block", marginTop: 5, background: "#141414", border: "1px solid #1E1E1E", borderRadius: 8, padding: "8px 12px", color: "#F5F0E8", fontSize: 13, outline: "none" }}>
            {["2026", "2025", "2024"].map(y => <option key={y} value={y}>FY{y}</option>)}
          </select>
        </div>
        <div>
          <label style={{ color: "#444", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Property</label>
          <select value={filterProp} onChange={e => setFilterProp(e.target.value)} style={{ display: "block", marginTop: 5, background: "#141414", border: "1px solid #1E1E1E", borderRadius: 8, padding: "8px 12px", color: "#F5F0E8", fontSize: 13, outline: "none" }}>
            <option value="All">All Properties</option>
            {PROPERTIES_STATIC.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        </div>
      </div>

      <div style={{ display: "flex", gap: 10, marginBottom: 24, flexWrap: "wrap" }}>
        <StatCard label="Total Expenses" value={fmt(total)} sub={`${filtered.length} entries`} accent="#C8A97E" />
        <StatCard label="GST Credits" value={fmt(totalGST)} sub="Claimable on BAS" accent="#8BA888" />
        <StatCard label="Est. Tax Saving" value={fmt(total * 0.37)} sub="At 37% marginal rate" accent="#8896B3" />
        <StatCard label="With Receipts" value={filtered.filter(e => e.receiptName).length} sub={`of ${filtered.length} entries`} accent="#B38888" />
      </div>

      {/* Category breakdown */}
      <div style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 13, padding: 20, marginBottom: 16 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase", marginBottom: 14 }}>Category Summary</div>
        {Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => (
          <div key={cat} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #1A1A1A" }}>
            <span style={{ color: "#777", fontSize: 13 }}>{cat}</span>
            <span style={{ color: "#C8A97E", fontFamily: "'Cormorant Garamond', serif", fontSize: 14 }}>{fmt(amt)}</span>
          </div>
        ))}
        {Object.keys(byCat).length === 0 && <div style={{ color: "#2A2A2A", fontSize: 12 }}>No expenses recorded yet</div>}
      </div>

      {/* Property breakdown */}
      <div style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 13, padding: 20, marginBottom: 20 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase", marginBottom: 14 }}>By Property</div>
        {Object.entries(byProp).map(([prop, amt], i) => {
          const color = PROP_COLORS[PROPERTIES_STATIC.findIndex(p => p.name === prop)] || "#888";
          return (
            <div key={prop} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #1A1A1A" }}>
              <span style={{ color, fontSize: 13 }}>● {prop}</span>
              <span style={{ color: "#C8A97E", fontFamily: "'Cormorant Garamond', serif", fontSize: 14 }}>{fmt(amt)}</span>
            </div>
          );
        })}
        {Object.keys(byProp).length === 0 && <div style={{ color: "#2A2A2A", fontSize: 12 }}>No expenses recorded yet</div>}
      </div>

      {/* Download buttons */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <button onClick={downloadCSV} style={{ background: "#141414", border: "1px solid #C8A97E", borderRadius: 13, padding: "20px", cursor: "pointer", textAlign: "left" }}>
          <div style={{ fontSize: 24, marginBottom: 8 }}>📊</div>
          <div style={{ color: "#C8A97E", fontSize: 14, fontFamily: "'Cormorant Garamond', serif", fontWeight: 600 }}>Download CSV</div>
          <div style={{ color: "#3A3A3A", fontSize: 11, marginTop: 4 }}>For Excel / Google Sheets · All expenses with receipt flags</div>
        </button>
        <button onClick={downloadHTML} style={{ background: "#141414", border: "1px solid #8BA888", borderRadius: 13, padding: "20px", cursor: "pointer", textAlign: "left" }}>
          <div style={{ fontSize: 24, marginBottom: 8 }}>📄</div>
          <div style={{ color: "#8BA888", fontSize: 14, fontFamily: "'Cormorant Garamond', serif", fontWeight: 600 }}>Download Report</div>
          <div style={{ color: "#3A3A3A", fontSize: 11, marginTop: 4 }}>Formatted PDF-ready report · Email directly to accountant</div>
        </button>
      </div>

      <div style={{ marginTop: 16, background: "#0F1A10", border: "1px solid #1A3020", borderRadius: 10, padding: "12px 16px" }}>
        <div style={{ color: "#8BA888", fontSize: 12 }}>💡 Tip for your accountant</div>
        <div style={{ color: "#3A5030", fontSize: 11, marginTop: 4, lineHeight: 1.7 }}>
          Download the HTML report and email it along with your receipt images from Google Drive. The CSV can be imported directly into any accounting software (MYOB, Xero, Quickbooks).
        </div>
      </div>
    </div>
  );
}

// ─── MARKET PAGE ──────────────────────────────────────────────────────────────
function MarketPage({ market, loading }) {
  return (
    <div style={{ padding: 28 }}>
      <div style={{ marginBottom: 20 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>Live Intelligence</div>
        <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>Market Monitor</h1>
      </div>
      {loading ? <Loader /> : (
        <div style={{ display: "grid", gap: 12 }}>
          {market.filter(r => r["Suburb"]).map((row, i) => {
            const color = PROP_COLORS[i] || "#888";
            const links = [["Latest Sold", row["Latest Sold"]], ["For Sale", row["For Sale"]], ["Regulations", row["Regulation Alerts"]], ["Market News", row["Market News"]]].filter(([, v]) => v?.startsWith("http"));
            return (
              <div key={i} style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 13, padding: 20 }}>
                <div style={{ color, fontSize: 8, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase" }}>Suburb</div>
                <div style={{ color: "#F5F0E8", fontSize: 20, fontFamily: "'Cormorant Garamond', serif", fontWeight: 600, marginBottom: 14 }}>{row["Suburb"]}</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
                  {links.map(([label, url]) => (
                    <a key={label} href={url} target="_blank" rel="noopener noreferrer" style={{ display: "block", background: "#0F0F0F", border: "1px solid #1E1E1E", borderRadius: 9, padding: "9px 13px", color, fontSize: 11, textDecoration: "none", fontFamily: "monospace" }}>↗ {label}</a>
                  ))}
                </div>
              </div>
            );
          })}
          {market.filter(r => r["Suburb"]).length === 0 && (
            <div style={{ color: "#333", fontSize: 13, padding: 24, textAlign: "center" }}>Make your Google Sheet public to load market data</div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── AI PAGE ──────────────────────────────────────────────────────────────────
function AIPage({ properties, expenses }) {
  const [messages, setMessages] = useState([{ role: "assistant", text: "G'day. I'm your Property Enterprise AI. I have live access to your portfolio and expenses. Ask me about tax strategy, deductions, LVR, suburb performance, or anything property-related." }]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef(null);

  const context = `PORTFOLIO: ${JSON.stringify(properties.map(p => ({ name: p["Property name"], type: p["Classification"], value: p["Current Valuation"], loan: p["Loan Valuation"], offset: p["Offset Balance"] })))}
EXPENSES: ${expenses.length} entries, total $${expenses.reduce((s, e) => s + e.amount, 0).toFixed(0)}, categories: ${[...new Set(expenses.map(e => e.category))].join(", ")}
FY2026 · WA & VIC properties`;

  const send = async () => {
    if (!input.trim() || loading) return;
    const msg = input.trim(); setInput("");
    setMessages(p => [...p, { role: "user", text: msg }]);
    setLoading(true);
    try {
      const reply = await askClaude(
        `You are a specialist Australian property investment advisor and tax consultant for WA and VIC. Portfolio data:\n${context}\nGive specific, data-driven advice. Reference actual numbers when known. Use ATO guidelines.`,
        msg
      );
      setMessages(p => [...p, { role: "assistant", text: reply }]);
    } catch { setMessages(p => [...p, { role: "assistant", text: "Connection error. Try again." }]); }
    setLoading(false);
  };

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  return (
    <div style={{ padding: 28, height: "100%", display: "flex", flexDirection: "column" }}>
      <div style={{ marginBottom: 18 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>Artificial Intelligence</div>
        <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>AI Advisor</h1>
      </div>
      <div style={{ flex: 1, background: "#0D0D0D", borderRadius: 13, border: "1px solid #161616", padding: 18, overflow: "auto", marginBottom: 12, minHeight: 0 }}>
        {messages.map((m, i) => (
          <div key={i} style={{ marginBottom: 12, display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
            <div style={{ maxWidth: "80%", padding: "11px 15px", borderRadius: m.role === "user" ? "15px 15px 4px 15px" : "15px 15px 15px 4px", background: m.role === "user" ? "#C8A97E" : "#141414", color: m.role === "user" ? "#0A0A0A" : "#C8C0B4", fontSize: 13, lineHeight: 1.65, border: m.role === "assistant" ? "1px solid #1E1E1E" : "none" }}>{m.text}</div>
          </div>
        ))}
        {loading && <div style={{ display: "flex", gap: 4, padding: 8 }}>{[0, 1, 2].map(i => <div key={i} style={{ width: 5, height: 5, borderRadius: "50%", background: "#C8A97E", animation: "pulse 1s ease-in-out infinite", animationDelay: `${i * 0.2}s` }} />)}</div>}
        <div ref={bottomRef} />
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
        {["What deductions am I missing?", "Analyse my LVR risk", "What can I claim this FY?", "Compare my two investments"].map(s => (
          <button key={s} onClick={() => setInput(s)} style={{ background: "transparent", border: "1px solid #1E1E1E", borderRadius: 20, color: "#3A3A3A", padding: "3px 11px", fontSize: 10, cursor: "pointer", fontFamily: "monospace" }}>{s}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === "Enter" && send()} placeholder="Ask about your portfolio, tax, or market…" style={{ flex: 1, background: "#141414", border: "1px solid #1E1E1E", borderRadius: 11, padding: "11px 15px", color: "#F5F0E8", fontSize: 13, outline: "none", fontFamily: "inherit" }} />
        <button onClick={send} disabled={loading} style={{ background: "#C8A97E", border: "none", borderRadius: 11, padding: "11px 18px", color: "#0A0A0A", cursor: "pointer", fontSize: 13, fontWeight: 700, opacity: loading ? 0.5 : 1 }}>→</button>
      </div>
    </div>
  );
}

// ─── SCANNER PAGE ─────────────────────────────────────────────────────────────
function ScannerPage({ setActive, setExpenses, expenses }) {
  const [image, setImage] = useState(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);

  const scan = async () => {
    if (!text.trim() && !image) return;
    setLoading(true); setResult(null); setSaved(false);
    try {
      const prompt = `Extract receipt data for an Australian property investor. Return ONLY valid JSON (no markdown): {amount, gst, date (YYYY-MM-DD), vendor, category (Maintenance/Insurance/Rates/Repairs/Agent Fees/Interest/Other), deductible (boolean), description}`;
      const messages = image
        ? [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: image.type, data: image.data } }, { type: "text", text: prompt }] }]
        : [{ role: "user", content: `${prompt}\n\nReceipt:\n${text}` }];
      const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens: 800, messages }) });
      const data = await res.json();
      setResult(JSON.parse((data.content?.[0]?.text || "{}").replace(/```json|```/g, "").trim()));
    } catch { setResult({ error: "Could not parse. Try again." }); }
    setLoading(false);
  };

  const saveToExpenses = () => {
    if (!result || result.error) return;
    const newExp = { id: Date.now(), date: result.date || new Date().toISOString().split("T")[0], property: PROPERTIES_STATIC[0].name, category: result.category || "Other", vendor: result.vendor || "", amount: parseFloat(result.amount) || 0, gst: parseFloat(result.gst) || 0, description: result.description || "", receiptName: image?.name || "", receiptUrl: "" };
    const next = [...expenses, newExp];
    setExpenses(next);
    localStorage.setItem("pe_expenses", JSON.stringify(next));
    setSaved(true);
  };

  const handleFile = e => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => setImage({ data: ev.target.result.split(",")[1], type: file.type, name: file.name });
    reader.readAsDataURL(file);
  };

  return (
    <div style={{ padding: 28 }}>
      <div style={{ marginBottom: 24 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>AI Powered</div>
        <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>Receipt Scanner</h1>
        <div style={{ color: "#2E2E2E", fontSize: 11, marginTop: 4 }}>Upload a receipt — AI extracts all data and saves to Expenses</div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <div>
          <div style={{ background: "#141414", border: "2px dashed #1E1E1E", borderRadius: 13, padding: 22, marginBottom: 10, textAlign: "center" }}>
            <input type="file" accept="image/*,application/pdf" onChange={handleFile} style={{ display: "none" }} id="file-upload" />
            <label htmlFor="file-upload" style={{ cursor: "pointer" }}>
              <div style={{ fontSize: 26, marginBottom: 6 }}>🧾</div>
              <div style={{ color: image ? "#8BA888" : "#C8A97E", fontSize: 13 }}>{image ? `✓ ${image.name}` : "Upload Receipt or Invoice"}</div>
            </label>
          </div>
          <div style={{ textAlign: "center", color: "#222", marginBottom: 8, fontSize: 10 }}>— or paste text —</div>
          <textarea value={text} onChange={e => setText(e.target.value)} placeholder={"Vendor: Acme Plumbing\nDate: 01/05/2026\nLabour: $380.00\nGST: $38.00\nTotal: $418.00"} style={{ width: "100%", height: 110, background: "#141414", border: "1px solid #1E1E1E", borderRadius: 11, padding: 13, color: "#C8C0B4", fontSize: 12, outline: "none", resize: "vertical", fontFamily: "monospace", boxSizing: "border-box" }} />
          <button onClick={scan} disabled={loading || (!text && !image)} style={{ marginTop: 8, width: "100%", padding: 12, background: loading ? "#141414" : "#C8A97E", border: "none", borderRadius: 11, color: loading ? "#444" : "#0A0A0A", fontSize: 13, fontWeight: 700, cursor: loading ? "default" : "pointer" }}>
            {loading ? "Scanning…" : "Scan with AI"}
          </button>
        </div>
        <div>
          {result ? result.error ? (
            <div style={{ background: "#141414", border: "1px solid #B38888", borderRadius: 13, padding: 18, color: "#B38888" }}>{result.error}</div>
          ) : (
            <div style={{ background: "#141414", border: "1px solid #8BA888", borderRadius: 13, padding: 22 }}>
              <div style={{ color: "#8BA888", fontSize: 9, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase", marginBottom: 14 }}>✓ Extracted</div>
              {[["Vendor", result.vendor], ["Date", result.date], ["Amount", result.amount != null ? `$${Number(result.amount).toFixed(2)}` : "—"], ["GST", result.gst != null ? `$${Number(result.gst).toFixed(2)}` : "$0.00"], ["Category", result.category], ["Deductible", result.deductible ? "✓ Yes" : "✗ No"], ["Description", result.description]].map(([k, v]) => (
                <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #1A1A1A" }}>
                  <span style={{ color: "#444", fontSize: 12 }}>{k}</span>
                  <span style={{ color: k === "Deductible" ? (result.deductible ? "#8BA888" : "#B38888") : "#C8A97E", fontSize: 13, fontFamily: "'Cormorant Garamond', serif", maxWidth: "60%", textAlign: "right" }}>{v || "—"}</span>
                </div>
              ))}
              {saved ? (
                <div style={{ marginTop: 14, background: "#0F1A10", border: "1px solid #1A3020", borderRadius: 8, padding: "10px 14px", color: "#8BA888", fontSize: 12, textAlign: "center" }}>
                  ✓ Saved to Expenses
                </div>
              ) : (
                <button onClick={saveToExpenses} style={{ marginTop: 14, width: "100%", padding: "10px", background: "#8BA888", border: "none", borderRadius: 10, color: "#0A0A0A", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                  Save to Expenses
                </button>
              )}
            </div>
          ) : (
            <div style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 13, padding: 22, height: "100%", display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 32, opacity: 0.1 }}>⊡</div>
              <div style={{ color: "#222", fontSize: 12 }}>Extracted data appears here</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── EMAIL PAGE ───────────────────────────────────────────────────────────────
function EmailPage({ properties }) {
  const [scenario, setScenario] = useState("");
  const [propIdx, setPropIdx] = useState(0);
  const [tone, setTone] = useState("professional");
  const [result, setResult] = useState("");
  const [loading, setLoading] = useState(false);

  const draft = async () => {
    if (!scenario.trim()) return;
    setLoading(true); setResult("");
    const propList = properties.length > 0 ? properties : PROPERTIES_STATIC;
    const prop = propList[propIdx];
    try {
      const reply = await askClaude(
        `You are a professional Australian property management email assistant. Write clear, ${tone} emails. Format with Subject:, greeting, body, sign-off as "Property Manager".`,
        `Scenario: ${scenario}\nProperty: ${prop?.["Property name"] || prop?.name || "my property"}`
      );
      setResult(reply);
    } catch { setResult("Could not generate. Try again."); }
    setLoading(false);
  };

  const propList = properties.length > 0 ? properties : PROPERTIES_STATIC;

  return (
    <div style={{ padding: 28 }}>
      <div style={{ marginBottom: 24 }}>
        <div style={{ color: "#2E2E2E", fontSize: 9, letterSpacing: 3, fontFamily: "monospace", textTransform: "uppercase" }}>AI Communications</div>
        <h1 style={{ color: "#F5F0E8", fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "4px 0 0", fontWeight: 700 }}>Email Drafter</h1>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
          <div>
            <label style={{ color: "#3A3A3A", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Property</label>
            <select value={propIdx} onChange={e => setPropIdx(Number(e.target.value))} style={{ display: "block", width: "100%", marginTop: 5, background: "#141414", border: "1px solid #1E1E1E", borderRadius: 9, padding: "9px 13px", color: "#C8C0B4", fontSize: 13, outline: "none" }}>
              {propList.map((p, i) => <option key={i} value={i}>{p["Property name"] || p.name}</option>)}
            </select>
          </div>
          <div>
            <label style={{ color: "#3A3A3A", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Tone</label>
            <div style={{ display: "flex", gap: 7, marginTop: 5 }}>
              {["professional", "firm", "friendly"].map(t => (
                <button key={t} onClick={() => setTone(t)} style={{ flex: 1, padding: "7px", borderRadius: 7, border: "1px solid", cursor: "pointer", fontSize: 10, fontFamily: "monospace", textTransform: "capitalize", background: tone === t ? "#C8A97E" : "transparent", borderColor: tone === t ? "#C8A97E" : "#1E1E1E", color: tone === t ? "#0A0A0A" : "#444" }}>{t}</button>
              ))}
            </div>
          </div>
          <div>
            <label style={{ color: "#3A3A3A", fontSize: 9, fontFamily: "monospace", textTransform: "uppercase", letterSpacing: 1 }}>Scenario</label>
            <textarea value={scenario} onChange={e => setScenario(e.target.value)} placeholder={"Describe the email…\n\ne.g. Tenant hasn't paid rent in 3 weeks"} style={{ display: "block", width: "100%", marginTop: 5, height: 100, background: "#141414", border: "1px solid #1E1E1E", borderRadius: 9, padding: 11, color: "#C8C0B4", fontSize: 13, outline: "none", resize: "vertical", fontFamily: "inherit", boxSizing: "border-box" }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            {["Late rent formal reminder", "Upcoming inspection notice", "Dispute with strata body", "Request lower management fee", "Maintenance request follow-up"].map(s => (
              <button key={s} onClick={() => setScenario(s)} style={{ background: "transparent", border: "1px solid #1E1E1E", borderRadius: 7, color: "#444", padding: "7px 11px", fontSize: 11, cursor: "pointer", textAlign: "left" }}>{s}</button>
            ))}
          </div>
          <button onClick={draft} disabled={loading || !scenario.trim()} style={{ padding: 12, background: loading ? "#141414" : "#C8A97E", border: "none", borderRadius: 11, color: loading ? "#444" : "#0A0A0A", fontSize: 13, fontWeight: 700, cursor: loading ? "default" : "pointer" }}>
            {loading ? "Drafting…" : "Draft Email"}
          </button>
        </div>
        <div style={{ background: "#141414", border: "1px solid #1E1E1E", borderRadius: 13, padding: 22, minHeight: 280 }}>
          {result ? (
            <>
              <div style={{ color: "#8BA888", fontSize: 9, letterSpacing: 2, fontFamily: "monospace", textTransform: "uppercase", marginBottom: 14 }}>✓ Drafted</div>
              <pre style={{ color: "#C8C0B4", fontSize: 13, lineHeight: 1.7, whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0 }}>{result}</pre>
              <div style={{ display: "flex", gap: 7, marginTop: 16 }}>
                <button onClick={() => navigator.clipboard.writeText(result)} style={{ flex: 1, padding: 9, background: "#1A1A1A", border: "1px solid #222", borderRadius: 9, color: "#C8A97E", cursor: "pointer", fontSize: 11 }}>Copy</button>
                <button onClick={() => setResult("")} style={{ flex: 1, padding: 9, background: "#1A1A1A", border: "1px solid #222", borderRadius: 9, color: "#444", cursor: "pointer", fontSize: 11 }}>Clear</button>
              </div>
            </>
          ) : (
            <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 32, opacity: 0.08 }}>✉</div>
              <div style={{ color: "#222", fontSize: 12 }}>Drafted email appears here</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── APP ROOT ─────────────────────────────────────────────────────────────────
export default function App() {
  const [active, setActive] = useState("dashboard");
  const [properties, setProperties] = useState([]);
  const [market, setMarket] = useState([]);
  const [sheetLoading, setSheetLoading] = useState(true);
  const [lastSync, setLastSync] = useState(null);

  // Expenses stored locally (with receipt blobs)
  const [expenses, setExpenses] = useState(() => {
    try { return JSON.parse(localStorage.getItem("pe_expenses") || "[]"); } catch { return []; }
  });

  // Google Drive OAuth
  const [token, setToken] = useState(null);
  const [driveFiles, setDriveFiles] = useState([]);
  const [loadingDrive, setLoadingDrive] = useState(false);

  const connectDrive = () => {
    // Opens Google OAuth popup
    const params = new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      redirect_uri: window.location.origin,
      response_type: "token",
      scope: SCOPES,
    });
    const popup = window.open(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, "google-auth", "width=500,height=600");
    const interval = setInterval(() => {
      try {
        const hash = popup?.location?.hash;
        if (hash && hash.includes("access_token")) {
          const params = new URLSearchParams(hash.substring(1));
          const t = params.get("access_token");
          setToken(t);
          popup.close();
          clearInterval(interval);
          loadDriveFiles(t);
        }
      } catch { }
      if (popup?.closed) clearInterval(interval);
    }, 500);
  };

  const loadDriveFiles = async (t) => {
    setLoadingDrive(true);
    try {
      const files = await listDriveFiles(t);
      setDriveFiles(files);
    } catch (e) { console.error("Drive error:", e); }
    setLoadingDrive(false);
  };

  // Load Google Sheet
  const loadSheet = async () => {
    setSheetLoading(true);
    try {
      const res = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv`);
      if (!res.ok) throw new Error("Sheet not public");
      const text = await res.text();
      const rows = parseCSV(text);
      const propIdx = rows.findIndex(r => r[0]?.toLowerCase().includes("property name"));
      const mktIdx = rows.findIndex(r => r[0]?.toLowerCase() === "suburb");
      const allIdxs = [propIdx, mktIdx].filter(i => i >= 0).sort((a, b) => a - b);
      const nextOf = (idx) => allIdxs.find(i => i > idx) ?? rows.length;
      setProperties(propIdx >= 0 ? parseSection(rows, propIdx, nextOf(propIdx)) : []);
      setMarket(mktIdx >= 0 ? parseSection(rows, mktIdx, nextOf(mktIdx)) : []);
      setLastSync(new Date().toLocaleTimeString("en-AU"));
    } catch { }
    setSheetLoading(false);
  };

  useEffect(() => { loadSheet(); }, []);

  const pages = {
    dashboard: <DashboardPage properties={properties} expenses={expenses} driveFiles={driveFiles} driveConnected={!!token} onConnect={connectDrive} />,
    vault: <VaultPage driveFiles={driveFiles} driveConnected={!!token} onConnect={connectDrive} token={token} loadingDrive={loadingDrive} />,
    expenses: <ExpensesPage expenses={expenses} setExpenses={setExpenses} driveFiles={driveFiles} driveConnected={!!token} />,
    export: <ExportPage expenses={expenses} />,
    market: <MarketPage market={market} loading={sheetLoading} />,
    ai: <AIPage properties={properties} expenses={expenses} />,
    scanner: <ScannerPage setActive={setActive} expenses={expenses} setExpenses={setExpenses} />,
    email: <EmailPage properties={properties} />,
  };

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;600;700&family=DM+Mono:wght@400;500&display=swap');
        *{box-sizing:border-box;margin:0;padding:0}
        body{background:#0A0A0A;color:#F5F0E8;font-family:'DM Mono',monospace}
        ::-webkit-scrollbar{width:3px}::-webkit-scrollbar-track{background:#0A0A0A}::-webkit-scrollbar-thumb{background:#1E1E1E;border-radius:2px}
        select option{background:#141414}
        @keyframes pulse{0%,100%{opacity:0.3;transform:scale(0.8)}50%{opacity:1;transform:scale(1)}}
      `}</style>
      <div style={{ display: "flex", height: "100vh", background: "#0A0A0A", overflow: "hidden" }}>
        <Sidebar active={active} setActive={setActive} driveConnected={!!token} />
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          <div style={{ height: 38, background: "#0B0B0B", borderBottom: "1px solid #131313", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 20px", flexShrink: 0 }}>
            <div style={{ color: "#242424", fontSize: 10, fontFamily: "monospace" }}>
              {lastSync ? `↻ Sheet synced ${lastSync}` : "Connect sheet — make it public to load data"}
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {token && <div style={{ color: "#8BA888", fontSize: 9, fontFamily: "monospace" }}>● Drive connected</div>}
              <div style={{ width: 5, height: 5, borderRadius: "50%", background: sheetLoading ? "#C8A97E" : lastSync ? "#8BA888" : "#B38888", animation: sheetLoading ? "pulse 1s ease-in-out infinite" : "none" }} />
              <button onClick={loadSheet} style={{ background: "transparent", border: "1px solid #1A1A1A", borderRadius: 5, color: "#2A2A2A", padding: "2px 9px", fontSize: 9, cursor: "pointer", fontFamily: "monospace" }}>↻</button>
            </div>
          </div>
          <main style={{ flex: 1, overflow: "auto" }}>{pages[active]}</main>
        </div>
      </div>
    </>
  );
}
