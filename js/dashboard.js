// js/dashboard.js
// Centralized Admin Dashboard controller for monitoring sales, profits, and stock levels

// ─── Export Daily Sales to Excel ───────────────────────────────────────────
async function exportDailySales() {
  try {
    // Get date range - ask user for date or use today
    const dateInput = prompt("Export කරන්න ඕනෑ දිනය enter කරන්න (YYYY-MM-DD):\nඋදා: " + new Date().toISOString().split("T")[0], new Date().toISOString().split("T")[0]);
    if (!dateInput) return;

    const selectedDate = new Date(dateInput);
    if (isNaN(selectedDate)) { alert("Invalid date! YYYY-MM-DD format එකෙන් දෙන්න."); return; }

    const startOfDay = new Date(dateInput + "T00:00:00");
    const endOfDay   = new Date(dateInput + "T23:59:59");

    // Fetch all sales for the day from local DB
    const allSales = await db.sales.toArray();
    const daySales = allSales.filter(s => {
      const d = new Date(s.date_time);
      return d >= startOfDay && d <= endOfDay;
    });

    if (daySales.length === 0) {
      alert(`${dateInput} දිනට sales records නැහැ!`);
      return;
    }

    // Fetch all sale_items for those sales
    const saleIds = daySales.map(s => s.id);
    const allItems = await db.sale_items.where("sale_id").anyOf(saleIds).toArray();
    const allProducts = await db.products.toArray();

    // Build Excel rows
    const rows = [];
    rows.push(["Receipt No", "Date & Time", "Cashier", "Payment", "Customer", "Item Name", "Qty", "Unit", "Unit Price (LKR)", "Subtotal (LKR)", "Total (LKR)", "Profit (LKR)"]);

    daySales.forEach(sale => {
      const items = allItems.filter(i => i.sale_id === sale.id);
      if (items.length === 0) {
        rows.push([
          sale.receipt_no, new Date(sale.date_time).toLocaleString(),
          sale.cashier_name || "", sale.payment_type || "cash",
          sale.customer_name || "-", "-", "", "", "", "",
          parseFloat(sale.total_amount || 0).toFixed(2),
          parseFloat(sale.profit || 0).toFixed(2)
        ]);
      } else {
        items.forEach((item, idx) => {
          const product = allProducts.find(p => p.id === item.product_id);
          const pName = product ? product.name : `Product #${item.product_id}`;
          const unit = product ? (product.sell_by === "weight" ? "kg" : product.sell_by === "volume" ? "L" : "pcs") : "pcs";
          rows.push([
            idx === 0 ? sale.receipt_no : "",
            idx === 0 ? new Date(sale.date_time).toLocaleString() : "",
            idx === 0 ? (sale.cashier_name || "") : "",
            idx === 0 ? (sale.payment_type || "cash") : "",
            idx === 0 ? (sale.customer_name || "-") : "",
            pName,
            parseFloat(item.qty).toFixed(3),
            unit,
            parseFloat(item.unit_price || 0).toFixed(2),
            parseFloat(item.sub_total || 0).toFixed(2),
            idx === 0 ? parseFloat(sale.total_amount || 0).toFixed(2) : "",
            idx === 0 ? parseFloat(sale.profit || 0).toFixed(2) : ""
          ]);
        });
      }
    });

    // Summary row
    const totalSales = daySales.reduce((s, x) => s + parseFloat(x.total_amount || 0), 0);
    const totalProfit = daySales.reduce((s, x) => s + parseFloat(x.profit || 0), 0);
    rows.push([]);
    rows.push(["SUMMARY", "", "", "", "", "", "", "", "", "", `LKR ${totalSales.toFixed(2)}`, `LKR ${totalProfit.toFixed(2)}`]);
    rows.push([`Total Transactions: ${daySales.length}`]);

    // Create Excel workbook
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows);

    // Column widths
    ws["!cols"] = [
      {wch:16},{wch:20},{wch:14},{wch:10},{wch:16},
      {wch:24},{wch:8},{wch:6},{wch:14},{wch:14},{wch:14},{wch:14}
    ];

    XLSX.utils.book_append_sheet(wb, ws, "Sales " + dateInput);

    // Download
    const fileName = `Dhanawijaya_Sales_${dateInput}.xlsx`;
    XLSX.writeFile(wb, fileName);
    console.log(`[Export] ✅ ${daySales.length} sales exported to ${fileName}`);

  } catch(err) {
    alert("Export failed: " + err.message);
    console.error("[Export Error]", err);
  }
}

// ─── Export Monthly Sales to Excel ─────────────────────────────────────────
async function exportMonthlySales() {
  try {
    const now = new Date();
    const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const monthInput = prompt("Export කරන්න ඕනෑ මාසය enter කරන්න (YYYY-MM):\nඋදා: " + defaultMonth, defaultMonth);
    if (!monthInput) return;

    const [year, month] = monthInput.split("-").map(Number);
    if (!year || !month || month < 1 || month > 12) {
      alert("Invalid month! YYYY-MM format එකෙන් දෙන්න."); return;
    }

    const startOfMonth = new Date(year, month - 1, 1, 0, 0, 0);
    const endOfMonth   = new Date(year, month, 0, 23, 59, 59);

    // Fetch all sales for the month
    const allSales = await db.sales.toArray();
    const monthSales = allSales.filter(s => {
      const d = new Date(s.date_time);
      return d >= startOfMonth && d <= endOfMonth;
    });

    if (monthSales.length === 0) {
      alert(`${monthInput} මාසයට sales records නැහැ!`); return;
    }

    const saleIds = monthSales.map(s => s.id);
    const allItems = await db.sale_items.where("sale_id").anyOf(saleIds).toArray();
    const allProducts = await db.products.toArray();

    const monthName = startOfMonth.toLocaleString("default", { month: "long", year: "numeric" });
    const wb = XLSX.utils.book_new();

    // ── Sheet 1: Daily Summary ──────────────────────────────
    const dailyMap = {};
    monthSales.forEach(sale => {
      const day = new Date(sale.date_time).toLocaleDateString();
      if (!dailyMap[day]) dailyMap[day] = { sales: 0, profit: 0, count: 0 };
      dailyMap[day].sales  += parseFloat(sale.total_amount || 0);
      dailyMap[day].profit += parseFloat(sale.profit || 0);
      dailyMap[day].count++;
    });

    const summaryRows = [["Date", "Transactions", "Total Sales (LKR)", "Total Profit (LKR)"]];
    let grandSales = 0, grandProfit = 0;
    Object.entries(dailyMap).sort().forEach(([day, d]) => {
      summaryRows.push([day, d.count, d.sales.toFixed(2), d.profit.toFixed(2)]);
      grandSales += d.sales;
      grandProfit += d.profit;
    });
    summaryRows.push([]);
    summaryRows.push(["TOTAL", monthSales.length, grandSales.toFixed(2), grandProfit.toFixed(2)]);

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary["!cols"] = [{wch:16},{wch:14},{wch:20},{wch:20}];
    XLSX.utils.book_append_sheet(wb, wsSummary, "Daily Summary");

    // ── Sheet 2: All Transactions ───────────────────────────
    const txRows = [["Receipt No","Date & Time","Cashier","Payment","Customer","Item Name","Qty","Unit","Unit Price (LKR)","Subtotal (LKR)","Total (LKR)","Profit (LKR)"]];
    monthSales.sort((a,b) => new Date(a.date_time) - new Date(b.date_time)).forEach(sale => {
      const items = allItems.filter(i => i.sale_id === sale.id);
      if (items.length === 0) {
        txRows.push([sale.receipt_no, new Date(sale.date_time).toLocaleString(),
          sale.cashier_name||"", sale.payment_type||"cash", sale.customer_name||"-",
          "-","","","","",
          parseFloat(sale.total_amount||0).toFixed(2),
          parseFloat(sale.profit||0).toFixed(2)]);
      } else {
        items.forEach((item, idx) => {
          const product = allProducts.find(p => p.id === item.product_id);
          const pName = product ? product.name : `Product #${item.product_id}`;
          const unit  = product ? (product.sell_by==="weight"?"kg":product.sell_by==="volume"?"L":"pcs") : "pcs";
          txRows.push([
            idx===0 ? sale.receipt_no : "",
            idx===0 ? new Date(sale.date_time).toLocaleString() : "",
            idx===0 ? (sale.cashier_name||"") : "",
            idx===0 ? (sale.payment_type||"cash") : "",
            idx===0 ? (sale.customer_name||"-") : "",
            pName,
            parseFloat(item.qty).toFixed(3), unit,
            parseFloat(item.unit_price||0).toFixed(2),
            parseFloat(item.sub_total||0).toFixed(2),
            idx===0 ? parseFloat(sale.total_amount||0).toFixed(2) : "",
            idx===0 ? parseFloat(sale.profit||0).toFixed(2) : ""
          ]);
        });
      }
    });

    const wsTx = XLSX.utils.aoa_to_sheet(txRows);
    wsTx["!cols"] = [{wch:16},{wch:20},{wch:14},{wch:10},{wch:16},{wch:24},{wch:8},{wch:6},{wch:14},{wch:14},{wch:14},{wch:14}];
    XLSX.utils.book_append_sheet(wb, wsTx, "All Transactions");

    // Download
    const fileName = `Dhanawijaya_${monthInput}_Monthly_Report.xlsx`;
    XLSX.writeFile(wb, fileName);
    alert(`✅ ${monthSales.length} transactions exported!\nFile: ${fileName}`);

  } catch(err) {
    alert("Export failed: " + err.message);
    console.error("[Monthly Export Error]", err);
  }
}

let isCloudAvailable = false;
let dbBranches = [];
let dbProducts = [];
let dbSales = [];
let salesChart = null;

// DOM Elements
const dashboardBranchFilter = document.getElementById("dashboardBranchFilter");
const dataModeBadge = document.getElementById("dataModeBadge");
const dataModeDot = document.getElementById("dataModeDot");
const dataModeText = document.getElementById("dataModeText");

// Stats cards
const statTotalSales = document.getElementById("statTotalSales");
const statTotalProfit = document.getElementById("statTotalProfit");
const statTotalReceivables = document.getElementById("statTotalReceivables");
const statTotalDrawings = document.getElementById("statTotalDrawings");
const statTotalTransactions = document.getElementById("statTotalTransactions");
const statLowStockCount = document.getElementById("statLowStockCount");

// Playlists
const lowStockList = document.getElementById("lowStockList");
const transactionLogBody = document.getElementById("transactionLogBody");
const emptyTransactionsState = document.getElementById("emptyTransactionsState");
const receivablesTableBody = document.getElementById("receivablesTableBody");
const emptyReceivablesState = document.getElementById("emptyReceivablesState");

// Initialize application state
document.addEventListener("DOMContentLoaded", async () => {
  // Pre-fill owner username in login modal for convenience
  const ownerUserField = document.getElementById("ownerUser");
  if (ownerUserField) {
    ownerUserField.value = CONFIG.ownerUsername;
  }

  // Check if owner is already authenticated
  const isOwnerAuth = sessionStorage.getItem(CONFIG.OWNER_AUTH_KEY);
  if (isOwnerAuth === "true") {
    document.getElementById("ownerAuthModal").classList.add("hidden");
  } else {
    document.getElementById("ownerAuthModal").classList.remove("hidden");
  }

  await db.open();

  // ── STEP 1: Load local data IMMEDIATELY (no waiting) ──
  // This ensures data is always visible instantly, even before cloud check
  await loadBranchesDropdown();
  await loadAnalyticsLocal(); // Show local data right away

  // ── STEP 2: Check cloud in background ──
  checkCloudStatus();
  if (isCloudAvailable && typeof initSupabase === "function") {
    initSupabase();
  }

  // ── STEP 3: Try cloud sync in background (non-blocking) ──
  if (isCloudAvailable && typeof syncLocalDataToCloud === "function") {
    syncLocalDataToCloud()
      .then(() => loadAnalytics())
      .catch(() => {
        console.warn("[Dashboard] Cloud sync failed, keeping local data.");
      });
  }

  // Auto-refresh every 15 seconds (non-blocking, keeps local data if cloud fails)
  setInterval(async () => {
    try {
      if (isCloudAvailable && typeof syncLocalDataToCloud === "function") {
        await syncLocalDataToCloud();
      }
      await loadAnalytics();
    } catch (err) {
      console.warn("[Dashboard] Auto-refresh failed, keeping existing data:", err);
    }
  }, 15000);
});

// Handle Owner dashboard login credentials
function handleOwnerLogin(event) {
  event.preventDefault();
  const user = document.getElementById("ownerUser").value.trim();
  const pass = document.getElementById("ownerPass").value;

  if (user.toLowerCase() === CONFIG.ownerUsername.toLowerCase() && pass === CONFIG.ownerPassword) {
    sessionStorage.setItem(CONFIG.OWNER_AUTH_KEY, "true");
    document.getElementById("ownerAuthModal").classList.add("hidden");
    console.log("Owner authenticated successfully.");
    loadAnalytics(); // Refresh in case stats weren't loaded yet
  } else {
    alert("Incorrect Owner credentials! Access denied.");
  }
}

// Detect if Supabase URL and Key are set to determine active data source
function checkCloudStatus() {
  const isDefaultUrl = CONFIG.supabaseUrl.includes("your-project") || !CONFIG.supabaseUrl;
  const isDefaultKey = CONFIG.supabaseKey.includes("your-anon-key") || !CONFIG.supabaseKey;

  if (!isDefaultUrl && !isDefaultKey && typeof supabase !== "undefined") {
    isCloudAvailable = true;
    
    // UI indicator
    dataModeDot.className = "w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_#10b981]";
    dataModeText.textContent = "Cloud Data (Real-time)";
    dataModeText.className = "text-emerald-400 font-medium";
  } else {
    isCloudAvailable = false;
    
    // UI indicator
    dataModeDot.className = "w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse";
    dataModeText.textContent = "Local Offline Fallback";
    dataModeText.className = "text-amber-400";
  }
}

// Fetch branches and populate dropdown filters
async function loadBranchesDropdown() {
  try {
    if (isCloudAvailable && supabaseClient) {
      const { data, error } = await supabaseClient.from("branches").select("*");
      if (error) throw error;
      dbBranches = data || [];
    } else {
      dbBranches = await db.branches.toArray();
    }
    if (dbBranches.length === 0) dbBranches = await db.branches.toArray();

    dashboardBranchFilter.innerHTML = '<option value="all">All Branches Combined</option>';
    dbBranches.forEach(branch => {
      const opt = document.createElement("option");
      opt.value = branch.id;
      opt.textContent = `${branch.name} (${branch.location})`;
      dashboardBranchFilter.appendChild(opt);
    });
  } catch (error) {
    console.error("Failed to load branches dropdown:", error);
    dbBranches = await db.branches.toArray();
  }
}

// ── Load from LOCAL database ONLY (instant, no cloud wait) ──────────────────
async function loadAnalyticsLocal() {
  const selectedBranchId = dashboardBranchFilter.value;
  try {
    if (selectedBranchId === "all") {
      dbProducts = await db.products.toArray();
      dbSales    = await db.sales.toArray();
    } else {
      const bid = parseInt(selectedBranchId);
      dbProducts = await db.products.where("branch_id").equals(bid).toArray();
      dbSales    = await db.sales.where("branch_id").equals(bid).toArray();
    }
    calculateStats();
    renderLowStock();
    renderReceivables();
    renderTransactionsTable();
    renderChart();
    renderPeriodicSummaries();
    console.log(`[Dashboard] ⚡ Local data loaded instantly: ${dbSales.length} sales`);
  } catch (err) {
    console.error("[Dashboard] Local load failed:", err);
  }
}

// Load and aggregate analytics data
async function loadAnalytics() {
  const selectedBranchId = dashboardBranchFilter.value;
  
  try {
    if (isCloudAvailable && supabaseClient) {
      // 1. Fetch Cloud Products
      let productQuery = supabaseClient.from("products").select("*");
      if (selectedBranchId !== "all") {
        productQuery = productQuery.eq("branch_id", parseInt(selectedBranchId));
      }
      const { data: productsData, error: pError } = await productQuery;
      if (pError) throw pError;
      dbProducts = productsData || [];

      // 2. Fetch Cloud Sales
      let salesQuery = supabaseClient.from("sales").select("*");
      if (selectedBranchId !== "all") {
        salesQuery = salesQuery.eq("branch_id", parseInt(selectedBranchId));
      }
      const { data: salesData, error: sError } = await salesQuery;
      if (sError) throw sError;
      dbSales = salesData || [];

      // If cloud has no sales, fall back to local data (cloud not yet synced)
      if (dbSales.length === 0) {
        console.log("[Dashboard] Cloud has 0 sales - loading from local database...");
        if (selectedBranchId === "all") {
          dbProducts = await db.products.toArray();
          dbSales = await db.sales.toArray();
        } else {
          const branchIdInt = parseInt(selectedBranchId);
          dbProducts = await db.products.where("branch_id").equals(branchIdInt).toArray();
          dbSales = await db.sales.where("branch_id").equals(branchIdInt).toArray();
        }
      }

    } else {
      // Fallback: Local database queries
      if (selectedBranchId === "all") {
        dbProducts = await db.products.toArray();
        dbSales = await db.sales.toArray();
      } else {
        const branchIdInt = parseInt(selectedBranchId);
        dbProducts = await db.products.where("branch_id").equals(branchIdInt).toArray();
        dbSales = await db.sales.where("branch_id").equals(branchIdInt).toArray();
      }
    }

    // Process statistics
    calculateStats();
    renderLowStock();
    renderReceivables();
    renderTransactionsTable();
    renderChart();
    renderPeriodicSummaries();

  } catch (error) {
    console.error("Analytics fetch failed:", error);
    // Fall back to local Dexie on error
    isCloudAvailable = false;
    checkCloudStatus();
    loadAnalytics();
  }
}

// Aggregate totals and counts
function calculateStats() {
  let grossSales = 0;
  let netProfit = 0;
  let totalReceivables = 0;
  let totalDrawings = 0;
  let transactionCount = dbSales.length;
  let lowStockCount = 0;

  dbSales.forEach(sale => {
    // Normal sales (cash + credit)
    if (sale.payment_type !== "drawings") {
      grossSales += parseFloat(sale.total_amount) || 0;
      
      // Credit receivables
      if (sale.payment_type === "credit") {
        totalReceivables += parseFloat(sale.total_amount) || 0;
      }
    } else {
      // Owner drawings (value of goods drawn at cost)
      totalDrawings += parseFloat(sale.total_amount) || 0;
    }
    
    // Profit contribution (drawings has negative profit, so it automatically subtracts)
    netProfit += parseFloat(sale.profit) || 0;
  });

  dbProducts.forEach(prod => {
    if (prod.stock_count <= 10) {
      lowStockCount++;
    }
  });

  // Display metrics
  statTotalSales.textContent = `LKR ${grossSales.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  statTotalProfit.textContent = `LKR ${netProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  statTotalReceivables.textContent = `LKR ${totalReceivables.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  statTotalDrawings.textContent = `LKR ${totalDrawings.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  statTotalTransactions.textContent = transactionCount;
  statLowStockCount.textContent = lowStockCount;
}

// Render critical stock list panel
function renderLowStock() {
  lowStockList.innerHTML = "";
  
  const lowStockItems = dbProducts.filter(p => p.stock_count <= 10);

  if (lowStockItems.length === 0) {
    lowStockList.innerHTML = `
      <div class="h-full flex flex-col items-center justify-center text-center text-slate-500 py-12 text-xs">
        <i class="fa-solid fa-circle-check text-2xl text-emerald-500 mb-2"></i>
        All stock counts are healthy!
      </div>
    `;
    return;
  }

  // Sort: lowest stock first
  lowStockItems.sort((a, b) => a.stock_count - b.stock_count);

  lowStockItems.forEach(item => {
    const branch = dbBranches.find(b => b.id === item.branch_id);
    const branchName = branch ? branch.name : `Branch #${item.branch_id}`;

    const card = document.createElement("div");
    card.className = "bg-slate-950 border border-white/5 rounded-2xl p-3 flex items-center justify-between gap-3 text-xs";
    card.innerHTML = `
      <div class="min-w-0">
        <div class="font-semibold text-white truncate leading-tight">${item.name}</div>
        <div class="text-[10px] text-slate-400 mt-1">${branchName}</div>
      </div>
      <div class="text-right">
        <span class="bg-rose-500/10 text-rose-400 font-bold px-2.5 py-1 rounded-lg">
          Qty: ${item.stock_count}
        </span>
      </div>
    `;
    lowStockList.appendChild(card);
  });
}

// Render recent transactions log table
async function renderTransactionsTable() {
  transactionLogBody.innerHTML = "";

  if (dbSales.length === 0) {
    emptyTransactionsState.classList.remove("hidden");
    return;
  }

  emptyTransactionsState.classList.add("hidden");

  // Sort: recent sales first
  const sortedSales = [...dbSales].sort((a, b) => new Date(b.date_time) - new Date(a.date_time));
  
  // Show last 20 logs
  const displaySales = sortedSales.slice(0, 20);
  const saleIds = displaySales.map(s => s.id);

  let saleItems = [];
  try {
    if (isCloudAvailable && supabaseClient) {
      const { data, error } = await supabaseClient
        .from("sale_items")
        .select("*")
        .in("sale_id", saleIds);
      if (error) throw error;
      saleItems = data || [];
    }
    // Always fall back to local if cloud returned nothing
    if (saleItems.length === 0) {
      saleItems = await db.sale_items.where("sale_id").anyOf(saleIds).toArray();
    }
  } catch (err) {
    console.error("Failed to batch load sale items for transaction logs:", err);
    saleItems = await db.sale_items.where("sale_id").anyOf(saleIds).toArray();
  }

  displaySales.forEach(sale => {
    const branch = dbBranches.find(b => b.id === sale.branch_id);
    const branchName = branch ? branch.name : `Branch #${sale.branch_id}`;
    const dateStr = new Date(sale.date_time).toLocaleString();

    let badgeHtml = '<span class="text-[9px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-0.5 rounded ml-2 uppercase">Cash</span>';
    if (sale.payment_type === "credit") {
      badgeHtml = `<span class="text-[9px] font-bold bg-blue-500/10 text-blue-400 border border-blue-500/20 px-2 py-0.5 rounded ml-2 uppercase" title="Credit Customer: ${sale.customer_name || 'N/A'}">Credit</span>`;
    } else if (sale.payment_type === "drawings") {
      badgeHtml = '<span class="text-[9px] font-bold bg-purple-500/10 text-purple-400 border border-purple-500/20 px-2 py-0.5 rounded ml-2 uppercase">Drawings</span>';
    }

    const profitVal = parseFloat(sale.profit) || 0;
    const profitText = profitVal >= 0 ? `+ LKR ${profitVal.toFixed(2)}` : `- LKR ${Math.abs(profitVal).toFixed(2)}`;
    const profitClass = profitVal >= 0 ? "text-emerald-500" : "text-rose-400 font-bold";

    // Filter items belonging to this sale
    const items = saleItems.filter(item => item.sale_id === sale.id);
    
    // Build summary string
    const summaries = [];
    items.forEach(item => {
      const product = dbProducts.find(p => p.id === item.product_id);
      let pName = product ? product.name : `Product #${item.product_id}`;
      pName = pName.replace(/^Dhanawijaya\s+/i, ""); // Strip prefix to save space
      const sellBy = product ? (product.sell_by || "unit") : "unit";
      const qtySuffix = sellBy === "weight" ? " kg" : (sellBy === "volume" ? " L" : " pcs");
      summaries.push(`${pName} (${item.qty}${qtySuffix})`);
    });
    const itemsSummary = summaries.length > 0 ? summaries.join(", ") : "No items";

    const tr = document.createElement("tr");
    tr.className = "border-b border-white/5 hover:bg-white/5 hover:border-emerald-500/25 transition-all cursor-pointer select-none";
    tr.addEventListener("click", () => {
      viewDashboardSaleDetails(sale.id);
    });

    tr.innerHTML = `
      <td class="py-3 px-4 font-semibold text-emerald-400 flex items-center gap-1">${sale.receipt_no} ${badgeHtml}</td>
      <td class="py-3 px-4 text-slate-300 font-medium">${branchName}</td>
      <td class="py-3 px-4 text-slate-400 text-[10px]">${dateStr}</td>
      <td class="py-3 px-4 text-slate-300 font-normal max-w-xs truncate" title="${itemsSummary}">${itemsSummary}</td>
      <td class="py-3 px-4 text-right font-semibold text-white">LKR ${sale.total_amount.toFixed(2)}</td>
      <td class="py-3 px-4 text-right ${profitClass} font-medium">${profitText}</td>
    `;
    transactionLogBody.appendChild(tr);
  });
}

// Open and populate Transaction Detail Modal
async function viewDashboardSaleDetails(saleId) {
  try {
    const sale = dbSales.find(s => s.id === saleId);
    if (!sale) {
      alert("ගනුදෙනුව සොයා ගැනීමට නොහැකි විය. (Transaction not found.)");
      return;
    }

    // Fetch sale items - always try local fallback
    let saleItems = [];
    if (isCloudAvailable && supabaseClient) {
      const { data, error } = await supabaseClient
        .from("sale_items")
        .select("*")
        .eq("sale_id", sale.id);
      if (!error) saleItems = data || [];
    }
    if (saleItems.length === 0) {
      saleItems = await db.sale_items.where("sale_id").equals(sale.id).toArray();
    }

    // Fill modal fields
    document.getElementById("dtReceiptNo").textContent = sale.receipt_no;
    document.getElementById("dtDateTime").textContent = new Date(sale.date_time).toLocaleString();
    document.getElementById("dtCashierName").textContent = sale.cashier_name || "N/A";

    // Payment method text & credit info
    let methodText = "Cash (මුදල්)";
    if (sale.payment_type === "credit") {
      methodText = "Credit (ණය)";
      document.getElementById("dtCustomerDetails").textContent = `${sale.customer_name || 'N/A'} ${sale.customer_phone ? `(${sale.customer_phone})` : ''}`;
      document.getElementById("dtCustomerRow").classList.remove("hidden");
    } else if (sale.payment_type === "drawings") {
      methodText = "Owner Drawings (අයිතිකරුගේ පරිභෝජන)";
      document.getElementById("dtCustomerRow").classList.add("hidden");
    } else {
      document.getElementById("dtCustomerRow").classList.add("hidden");
    }
    document.getElementById("dtPaymentMethod").textContent = methodText;

    // Render item rows
    const itemsBody = document.getElementById("dtItemsBody");
    itemsBody.innerHTML = "";

    let totalItemDiscounts = 0;
    let sumSubtotals = 0;
    let grossSubtotal = 0;

    for (const item of saleItems) {
      const product = dbProducts.find(p => p.id === item.product_id);
      const productName = product ? product.name : `Product #${item.product_id}`;
      const sellBy = product ? (product.sell_by || "unit") : "unit";
      const qtySuffix = sellBy === "weight" ? " kg" : (sellBy === "volume" ? " L" : " pcs");
      
      const itemGrossTotal = item.unit_price * item.qty;
      const itemDiscount = parseFloat(Math.max(0, itemGrossTotal - item.sub_total).toFixed(2));
      totalItemDiscounts += itemDiscount;
      sumSubtotals += item.sub_total;
      grossSubtotal += itemGrossTotal;

      const tr = document.createElement("tr");
      tr.className = "border-b border-white/5";
      
      let discountLabel = "";
      if (sale.payment_type !== "drawings" && itemDiscount > 0) {
        discountLabel = `<div class="text-[10px] text-rose-400 font-mono">- Disc: LKR ${itemDiscount.toFixed(2)}</div>`;
      }

      tr.innerHTML = `
        <td class="py-2.5 pr-2 font-medium text-white max-w-[150px] truncate" title="${productName}">
          ${productName}
          ${discountLabel}
        </td>
        <td class="py-2.5 text-center font-mono">${item.qty}${qtySuffix}</td>
        <td class="py-2.5 text-right font-mono">LKR ${item.unit_price.toFixed(2)}</td>
        <td class="py-2.5 text-right font-semibold font-mono text-white">LKR ${item.sub_total.toFixed(2)}</td>
      `;
      itemsBody.appendChild(tr);
    }

    // Totals calculation
    const cartDiscountAmount = parseFloat(Math.max(0, sumSubtotals - sale.total_amount).toFixed(2));
    const finalTotalDiscount = totalItemDiscounts + cartDiscountAmount;

    document.getElementById("dtGrossTotal").textContent = `LKR ${grossSubtotal.toFixed(2)}`;
    
    const discRow = document.getElementById("dtDiscountRow");
    if (sale.payment_type !== "drawings" && finalTotalDiscount > 0) {
      document.getElementById("dtDiscountAmount").textContent = `- LKR ${finalTotalDiscount.toFixed(2)}`;
      discRow.classList.remove("hidden");
    } else {
      discRow.classList.add("hidden");
    }

    document.getElementById("dtFinalAmount").textContent = `LKR ${sale.total_amount.toFixed(2)}`;
    
    // Profit contribution
    const profitVal = parseFloat(sale.profit) || 0;
    const profitText = profitVal >= 0 ? `+ LKR ${profitVal.toFixed(2)}` : `- LKR ${Math.abs(profitVal).toFixed(2)}`;
    const profitClass = profitVal >= 0 ? "text-emerald-400" : "text-rose-400 font-bold";
    
    const profitEl = document.getElementById("dtProfitContribution");
    profitEl.textContent = profitText;
    profitEl.className = `font-bold ${profitClass}`;

    // Attach delete handler
    const deleteBtn = document.getElementById("deleteSaleBtn");
    if (deleteBtn) {
      deleteBtn.onclick = () => deleteSaleTransaction(sale.id, saleItems);
    }

    // Show modal
    document.getElementById("dashboardSaleDetailsModal").classList.remove("hidden");

  } catch (error) {
    alert("Error loading transaction details: " + error.message);
    console.error(error);
  }
}

// Function to delete a sale transaction
async function deleteSaleTransaction(saleId, saleItems) {
  if (!confirm("මෙම බිල්පත (Sale) සම්පූර්ණයෙන්ම මකා දැමීමට ඔබට විශ්වාසද? (Are you sure you want to delete this sale?) This will restore product stock levels.")) {
    return;
  }

  try {
    document.getElementById("deleteSaleBtn").innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Deleting...';
    document.getElementById("deleteSaleBtn").disabled = true;

    await db.transaction("rw", [db.products, db.sales, db.sale_items], async () => {
      // 1. Restore stock counts
      for (const item of saleItems) {
        const product = await db.products.get(item.product_id);
        if (product) {
          await db.products.update(product.id, {
            stock_count: parseFloat((product.stock_count + item.qty).toFixed(3)),
            is_synced: false
          });
        }
      }

      // 2. Delete sale items
      const itemIds = saleItems.map(i => i.id).filter(id => id);
      if (itemIds.length > 0) {
        await db.sale_items.bulkDelete(itemIds);
      }

      // 3. Delete sale record
      await db.sales.delete(saleId);
    });

    if (isCloudAvailable) {
      // Optionally handle cloud deletion via Supabase if needed
      try {
        await supabaseClient.from("sale_items").delete().eq("sale_id", saleId);
        await supabaseClient.from("sales").delete().eq("id", saleId);
      } catch (err) {
        console.warn("Cloud delete failed, syncing later...", err);
      }
    }

    alert("Sale deleted successfully! (බිල්පත මකා දමන ලදී.)");
    closeDashboardSaleDetailsModal();
    
    // Refresh dashboard data
    await loadDashboardData();
  } catch (error) {
    console.error("Failed to delete sale:", error);
    alert("Failed to delete sale: " + error.message);
  } finally {
    const btn = document.getElementById("deleteSaleBtn");
    if (btn) {
      btn.innerHTML = '<i class="fa-solid fa-trash"></i> Delete Sale';
      btn.disabled = false;
    }
  }
}

// Close Transaction Detail Modal
function closeDashboardSaleDetailsModal() {
  document.getElementById("dashboardSaleDetailsModal").classList.add("hidden");
}


// Render Receivables Registry table (unpaid credit balances)
function renderReceivables() {
  receivablesTableBody.innerHTML = "";

  const creditSales = dbSales.filter(sale => sale.payment_type === "credit");

  if (creditSales.length === 0) {
    emptyReceivablesState.classList.remove("hidden");
    return;
  }

  emptyReceivablesState.classList.add("hidden");

  // Group outstanding credit sales by customer name
  const customerMap = {};
  creditSales.forEach(sale => {
    const name = sale.customer_name || "Unknown Customer";
    const phone = sale.customer_phone || "N/A";
    
    if (!customerMap[name]) {
      customerMap[name] = {
        name: name,
        phone: phone,
        unpaidBills: 0,
        totalDebt: 0
      };
    }
    customerMap[name].unpaidBills++;
    customerMap[name].totalDebt += parseFloat(sale.total_amount) || 0;
  });

  const customers = Object.values(customerMap);
  // Sort: highest debt first
  customers.sort((a, b) => b.totalDebt - a.totalDebt);

  customers.forEach(cust => {
    const tr = document.createElement("tr");
    tr.className = "border-b border-white/5 hover:bg-white/5 transition-colors";
    tr.innerHTML = `
      <td class="py-3 px-4 font-semibold text-white">${cust.name}</td>
      <td class="py-3 px-4 text-slate-400 font-mono">${cust.phone}</td>
      <td class="py-3 px-4 text-center font-medium text-slate-300">${cust.unpaidBills}</td>
      <td class="py-3 px-4 text-right font-bold text-blue-400">LKR ${cust.totalDebt.toFixed(2)}</td>
    `;
    receivablesTableBody.appendChild(tr);
  });
}

// Render sales & profit trend line chart (daily totals)
function renderChart() {
  const salesMap = {};
  const profitMap = {};
  
  dbSales.forEach(sale => {
    const dateObj = new Date(sale.date_time);
    const dateKey = dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    
    // Drawings do not count towards Gross Revenue
    if (sale.payment_type !== "drawings") {
      salesMap[dateKey] = (salesMap[dateKey] || 0) + parseFloat(sale.total_amount);
    }
    // Net profit contribution (all sales, drawings are negative profit)
    profitMap[dateKey] = (profitMap[dateKey] || 0) + parseFloat(sale.profit);
  });

  // Sort keys chronologically (roughly by date order)
  const sortedLabels = Object.keys(salesMap).reverse().slice(0, 10).reverse(); // Show last 10 days
  const sortedSalesData = sortedLabels.map(label => salesMap[label] || 0);
  const sortedProfitData = sortedLabels.map(label => profitMap[label] || 0);

  // Handle Chart.js instances
  if (salesChart) {
    salesChart.destroy();
  }

  const ctx = document.getElementById("salesTrendChart").getContext("2d");
  
  // Chart config
  salesChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: sortedLabels.length > 0 ? sortedLabels : ["No Data"],
      datasets: [
        {
          label: 'Gross Sales Revenue (LKR)',
          data: sortedSalesData.length > 0 ? sortedSalesData : [0],
          borderColor: '#10b981', // Emerald 500
          backgroundColor: 'rgba(16, 185, 129, 0.05)',
          fill: true,
          tension: 0.35,
          borderWidth: 3,
          pointBackgroundColor: '#34d399',
          pointHoverRadius: 7
        },
        {
          label: 'Net Profit (LKR)',
          data: sortedProfitData.length > 0 ? sortedProfitData : [0],
          borderColor: '#06b6d4', // Cyan 500
          backgroundColor: 'rgba(6, 182, 212, 0.05)',
          fill: true,
          tension: 0.35,
          borderWidth: 3,
          pointBackgroundColor: '#22d3ee',
          pointHoverRadius: 7
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: 'top',
          labels: {
            color: '#94a3b8',
            font: {
              family: 'Outfit',
              size: 10
            }
          }
        }
      },
      scales: {
        x: {
          grid: {
            color: 'rgba(255, 255, 255, 0.05)'
          },
          ticks: {
            color: '#94a3b8',
            font: {
              family: 'Outfit',
              size: 10
            }
          }
        },
        y: {
          grid: {
            color: 'rgba(255, 255, 255, 0.05)'
          },
          ticks: {
            color: '#94a3b8',
            font: {
              family: 'Outfit',
              size: 10
            },
            callback: function(value) {
              return 'LKR ' + value.toLocaleString();
            }
          }
        }
      }
    }
  });
}

// Open settings Modal
function openSettingsModal() {
  document.getElementById("settingsUrl").value = window.localStorage.getItem('SUPABASE_URL') || "";
  document.getElementById("settingsKey").value = window.localStorage.getItem('SUPABASE_KEY') || "";
  
  // Prefill owner credentials form
  document.getElementById("newOwnerUser").value = CONFIG.ownerUsername;
  document.getElementById("oldPassword").value = "";
  document.getElementById("newOwnerPass").value = "";
  
  document.getElementById("settingsModal").classList.remove("hidden");
}

// Close settings Modal
function closeSettingsModal() {
  document.getElementById("settingsModal").classList.add("hidden");
}

// Save syncing credentials from UI form
async function saveSyncSettings(event) {
  event.preventDefault();
  
  const url = document.getElementById("settingsUrl").value.trim();
  const key = document.getElementById("settingsKey").value.trim();

  try {
    // Validate Supabase initialization first
    const testClient = supabase.createClient(url, key);
    if (!testClient) throw new Error("Initialization returned empty.");

    // Store in localStorage
    window.localStorage.setItem('SUPABASE_URL', url);
    window.localStorage.setItem('SUPABASE_KEY', key);

    // Update CONFIG globally
    CONFIG.supabaseUrl = url;
    CONFIG.supabaseKey = key;

    closeSettingsModal();
    alert("Supabase credentials saved successfully. System is re-connecting...");
    
    // Refresh page to apply connection
    window.location.reload();

  } catch (error) {
    alert("Invalid Supabase connection credentials: " + error.message);
  }
}

// Handle Owner credentials change (requires current password validation)
function changeOwnerCredentials(event) {
  event.preventDefault();
  const oldPass = document.getElementById("oldPassword").value;
  const newUser = document.getElementById("newOwnerUser").value.trim();
  const newPass = document.getElementById("newOwnerPass").value;

  // Validate current password
  if (oldPass !== CONFIG.ownerPassword) {
    alert("Incorrect current password! Update failed.");
    return;
  }

  if (!newUser || !newPass) {
    alert("Username and Password cannot be empty.");
    return;
  }

  // Update in localStorage
  window.localStorage.setItem('dhanawijaya_owner_username', newUser);
  window.localStorage.setItem('dhanawijaya_owner_password', newPass);

  // Update globally in CONFIG runtime object
  CONFIG.ownerUsername = newUser;
  CONFIG.ownerPassword = newPass;

  alert("Owner Credentials updated successfully!");

  // Reset form security fields
  document.getElementById("oldPassword").value = "";
  document.getElementById("newOwnerPass").value = "";

  closeSettingsModal();
}

// Open Forgot Password Modal
function openForgotPasswordModal() {
  document.getElementById("forgotPasswordModal").classList.remove("hidden");
  document.getElementById("otpSendForm").classList.remove("hidden");
  document.getElementById("otpVerifyForm").classList.add("hidden");
  
  // Reset fields
  document.getElementById("recoveryEmail").value = "";
  document.getElementById("otpCodeInput").value = "";
  document.getElementById("resetNewPass").value = "";
  
  const sendBtn = document.getElementById("sendOtpBtn");
  sendBtn.disabled = false;
  sendBtn.textContent = "Send Recovery Code";
}

// Close Forgot Password Modal
function closeForgotPasswordModal() {
  document.getElementById("forgotPasswordModal").classList.add("hidden");
}

// Send OTP Recovery Code via FormSubmit AJAX
function sendOTPCode(event) {
  event.preventDefault();
  const enteredEmail = document.getElementById("recoveryEmail").value.trim().toLowerCase();
  const targetEmail = "wijayantharahal293@gmail.com";

  if (enteredEmail !== targetEmail) {
    alert("Please enter your correct registered email address.");
    return;
  }

  // Generate a random 6-digit numeric OTP code
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  sessionStorage.setItem("dhanawijaya_reset_otp", otp);

  const sendBtn = document.getElementById("sendOtpBtn");
  sendBtn.disabled = true;
  sendBtn.textContent = "Sending Code...";

  // POST request to FormSubmit AJAX endpoint
  fetch(`https://formsubmit.co/ajax/${targetEmail}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json"
    },
    body: JSON.stringify({
      name: "Dhanawijaya POS System Recovery",
      message: `Your Dhanawijaya POS owner account password recovery code is: ${otp}. Please enter this code to reset your password.`,
      _subject: "Dhanawijaya POS Recovery Code"
    })
  })
  .then(response => {
    if (!response.ok) {
      throw new Error(`Server responded with ${response.status}`);
    }
    return response.json();
  })
  .then(data => {
    if (data.success === "false") {
      throw new Error(data.message || "Failed to send code.");
    }
    
    // Switch forms
    document.getElementById("otpSendForm").classList.add("hidden");
    document.getElementById("otpVerifyForm").classList.remove("hidden");
    
    alert("A recovery code has been sent to your email. Please check your inbox (and spam/junk folder).\n\nNote: If this is the first time you are requesting a code, FormSubmit.co may send a verification/activation email first. You must click the activation link in that email to allow future codes to be delivered.");
  })
  .catch(error => {
    console.error("Error sending recovery OTP:", error);
    alert(`Failed to send recovery code: ${error.message}. Please check your internet connection and try again.`);
    sendBtn.disabled = false;
    sendBtn.textContent = "Send Recovery Code";
  });
}

// Verify OTP and reset password
function verifyOTPCode(event) {
  event.preventDefault();
  const enteredCode = document.getElementById("otpCodeInput").value.trim();
  const newPassword = document.getElementById("resetNewPass").value;
  const savedCode = sessionStorage.getItem("dhanawijaya_reset_otp");

  if (!savedCode || enteredCode !== savedCode) {
    alert("Invalid recovery code. Please check your email and try again.");
    return;
  }

  if (!newPassword || newPassword.trim() === "") {
    alert("Password cannot be empty.");
    return;
  }

  // Update password in localStorage
  window.localStorage.setItem('dhanawijaya_owner_password', newPassword);

  // Update in global CONFIG runtime
  CONFIG.ownerPassword = newPassword;

  // Authenticate owner session
  sessionStorage.setItem(CONFIG.OWNER_AUTH_KEY, "true");

  // Clear OTP from sessionStorage
  sessionStorage.removeItem("dhanawijaya_reset_otp");

  // Hide modals
  document.getElementById("forgotPasswordModal").classList.add("hidden");
  document.getElementById("ownerAuthModal").classList.add("hidden");

  alert("Password reset successfully! You are now logged in as Owner.");

  // Reload analytics since owner is now logged in
  loadAnalytics();
}

// Render Daily and Monthly Sales & Profit summary tables
function renderPeriodicSummaries() {
  const dailyBody = document.getElementById("dailySummaryBody");
  const monthlyBody = document.getElementById("monthlySummaryBody");
  if (!dailyBody || !monthlyBody) return;

  dailyBody.innerHTML = "";
  monthlyBody.innerHTML = "";

  const dailyMap = {};
  const monthlyMap = {};

  dbSales.forEach(sale => {
    const dateObj = new Date(sale.date_time);
    
    // Group keys
    const dayKey = dateObj.toLocaleDateString('en-GB'); // DD/MM/YYYY
    const monthKey = dateObj.toLocaleDateString('en-GB', { year: 'numeric', month: 'long' }); // e.g. June 2026
    const sortDayVal = dateObj.toISOString().split('T')[0]; // YYYY-MM-DD for sorting
    const sortMonthVal = dateObj.getFullYear() * 12 + dateObj.getMonth(); // Integer month count for sorting

    const totalAmt = parseFloat(sale.total_amount) || 0;
    const profitAmt = parseFloat(sale.profit) || 0;

    // Daily aggregation
    if (!dailyMap[dayKey]) {
      dailyMap[dayKey] = {
        dateLabel: dayKey,
        sortVal: sortDayVal,
        receipts: 0,
        creditSales: 0,
        drawingsAmt: 0,
        revenueAmt: 0,
        profitAmt: 0
      };
    }
    const dayData = dailyMap[dayKey];
    dayData.receipts++;
    dayData.profitAmt += profitAmt;
    if (sale.payment_type === "drawings") {
      dayData.drawingsAmt += totalAmt;
    } else {
      dayData.revenueAmt += totalAmt;
      if (sale.payment_type === "credit") {
        dayData.creditSales += totalAmt;
      }
    }

    // Monthly aggregation
    if (!monthlyMap[monthKey]) {
      monthlyMap[monthKey] = {
        monthLabel: monthKey,
        sortVal: sortMonthVal,
        receipts: 0,
        creditSales: 0,
        drawingsAmt: 0,
        revenueAmt: 0,
        profitAmt: 0
      };
    }
    const monthData = monthlyMap[monthKey];
    monthData.receipts++;
    monthData.profitAmt += profitAmt;
    if (sale.payment_type === "drawings") {
      monthData.drawingsAmt += totalAmt;
    } else {
      monthData.revenueAmt += totalAmt;
      if (sale.payment_type === "credit") {
        monthData.creditSales += totalAmt;
      }
    }
  });

  // Render Daily Table (sorted recent first)
  const dailyList = Object.values(dailyMap).sort((a, b) => b.sortVal.localeCompare(a.sortVal));
  if (dailyList.length === 0) {
    dailyBody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-slate-500">No daily logs found.</td></tr>`;
  } else {
    dailyList.forEach(day => {
      const tr = document.createElement("tr");
      tr.className = "border-b border-white/5 hover:bg-white/5 transition-colors";
      tr.innerHTML = `
        <td class="py-3 px-4 font-semibold text-white">${day.dateLabel}</td>
        <td class="py-3 px-4 text-center font-medium">${day.receipts}</td>
        <td class="py-3 px-4 text-right text-blue-400 font-mono">LKR ${day.creditSales.toFixed(2)}</td>
        <td class="py-3 px-4 text-right text-purple-400 font-mono">LKR ${day.drawingsAmt.toFixed(2)}</td>
        <td class="py-3 px-4 text-right font-semibold text-white font-mono">LKR ${day.revenueAmt.toFixed(2)}</td>
        <td class="py-3 px-4 text-right font-bold text-emerald-400 font-mono">LKR ${day.profitAmt.toFixed(2)}</td>
      `;
      dailyBody.appendChild(tr);
    });
  }

  // Render Monthly Table (sorted recent first)
  const monthlyList = Object.values(monthlyMap).sort((a, b) => b.sortVal - a.sortVal);
  if (monthlyList.length === 0) {
    monthlyBody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-slate-500">No monthly logs found.</td></tr>`;
  } else {
    monthlyList.forEach(month => {
      const tr = document.createElement("tr");
      tr.className = "border-b border-white/5 hover:bg-white/5 transition-colors";
      tr.innerHTML = `
        <td class="py-3 px-4 font-semibold text-white">${month.monthLabel}</td>
        <td class="py-3 px-4 text-center font-medium">${month.receipts}</td>
        <td class="py-3 px-4 text-right text-blue-400 font-mono">LKR ${month.creditSales.toFixed(2)}</td>
        <td class="py-3 px-4 text-right text-purple-400 font-mono">LKR ${month.drawingsAmt.toFixed(2)}</td>
        <td class="py-3 px-4 text-right font-semibold text-white font-mono">LKR ${month.revenueAmt.toFixed(2)}</td>
        <td class="py-3 px-4 text-right font-bold text-emerald-400 font-mono">LKR ${month.profitAmt.toFixed(2)}</td>
      `;
      monthlyBody.appendChild(tr);
    });
  }
}

// Toggle Periodic Summary Tabs
function togglePeriodicTab(tab) {
  const dayTab = document.getElementById("tab-periodic-day");
  const monthTab = document.getElementById("tab-periodic-month");
  const dayContainer = document.getElementById("dailySummaryContainer");
  const monthContainer = document.getElementById("monthlySummaryContainer");

  if (tab === "day") {
    dayTab.className = "flex-1 sm:flex-initial px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 text-slate-950 transition-all";
    monthTab.className = "flex-1 sm:flex-initial px-4 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white transition-all";
    dayContainer.classList.remove("hidden");
    monthContainer.classList.add("hidden");
  } else {
    dayTab.className = "flex-1 sm:flex-initial px-4 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white transition-all";
    monthTab.className = "flex-1 sm:flex-initial px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 text-slate-950 transition-all";
    dayContainer.classList.add("hidden");
    monthContainer.classList.remove("hidden");
  }
}
