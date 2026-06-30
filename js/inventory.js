// js/inventory.js
// Inventory controller logic for stock registries and margins calculations

let currentBranchId = null;
let currentBranchName = "";
let inventoryProducts = [];

// DOM Elements
const activeBranchEl = document.getElementById("activeBranch");
const connectionDot = document.getElementById("connectionDot");
const connectionText = document.getElementById("connectionText");
const inventorySearchInput = document.getElementById("inventorySearch");
const inventoryTableBody = document.getElementById("inventoryTableBody");
const emptyTableState = document.getElementById("emptyTableState");

// Initialize application state
document.addEventListener("DOMContentLoaded", async () => {
  // Validate authentication
  currentBranchId = parseInt(localStorage.getItem(CONFIG.CURRENT_BRANCH_KEY));
  currentBranchName = localStorage.getItem(CONFIG.CURRENT_BRANCH_NAME_KEY);

  if (!currentBranchId || !currentBranchName) {
    window.location.href = "index.html";
    return;
  }

  // Display active branch
  activeBranchEl.textContent = currentBranchName;

  // Open database and load registry
  await db.open();
  await loadInventoryTable();
  setupNetworkMonitoring();
  toggleFormType(); // Init form setup
  toggleSellBy();   // Init sell unit settings
});

// Setup online/offline network listeners
function setupNetworkMonitoring() {
  const updateStatus = () => {
    if (navigator.onLine) {
      connectionDot.className = "w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_#10b981]";
      connectionText.textContent = "Online Mode";
      connectionText.className = "text-emerald-400 font-medium";
      // Trigger background sync if active sync code is loaded
      if (typeof syncLocalDataToCloud === "function") {
        syncLocalDataToCloud();
      }
    } else {
      connectionDot.className = "w-2.5 h-2.5 rounded-full bg-slate-500 animate-pulse";
      connectionText.textContent = "Offline Mode";
      connectionText.className = "text-slate-400";
    }
  };

  window.addEventListener("online", updateStatus);
  window.addEventListener("offline", updateStatus);
  updateStatus(); // Run initial status check
}

// Toggle form inputs depending on own product vs. third-party retail
function toggleFormType() {
  const prodType = document.getElementById("prodType").value;
  const buyPriceLabel = document.getElementById("buyPriceLabel");
  const marginGroup = document.getElementById("marginGroup");
  const prodMargin = document.getElementById("prodMargin");
  const prodSellPrice = document.getElementById("prodSellPrice");
  const prodSellBy = document.getElementById("prodSellBy");

  // Automatically lock unit for Weighed Items
  if (prodType === "weigh") {
    prodSellBy.value = "weight";
    prodSellBy.disabled = true;
  } else {
    prodSellBy.disabled = false;
  }
  toggleSellBy(); // Refresh placeholders

  if (prodType !== "resell") {
    buyPriceLabel.textContent = "Production Cost / Cost Price (LKR)";
    marginGroup.classList.add("hidden");
    prodMargin.required = false;
    prodMargin.value = "";
    
    // Enable manual selling price input for own products
    prodSellPrice.readOnly = false;
    prodSellPrice.className = "w-full bg-slate-950 border border-white/10 text-white rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-emerald-500 transition-colors";
  } else {
    buyPriceLabel.textContent = "Wholesale Purchase Price (LKR)";
    marginGroup.classList.remove("hidden");
    prodMargin.required = true;
    
    // Lock manual selling price input for retail (calculated automatically)
    prodSellPrice.readOnly = true;
    prodSellPrice.className = "w-full bg-slate-900/40 border border-white/5 text-slate-400 cursor-not-allowed rounded-xl px-4 py-2.5 text-sm outline-none";
  }
  
  calculateSellingPrice();
}

// Handle Sell Unit dropdown changes
function toggleSellBy() {
  const sellBy = document.getElementById("prodSellBy").value;
  const barcodeInput = document.getElementById("prodBarcode");
  const stockInput = document.getElementById("prodStock");

  if (sellBy === "weight") {
    barcodeInput.placeholder = "e.g. 00123 (5-digit Scale Product Code)";
    stockInput.placeholder = "Stock in kilograms (e.g., 25.5)";
  } else {
    barcodeInput.placeholder = "e.g. DW-CP-250";
    stockInput.placeholder = "Stock in units (e.g., 50)";
  }
}

// Calculate selling price for retail products based on wholesale price and profit margin (LKR)
function calculateSellingPrice() {
  const prodType = document.getElementById("prodType").value;
  const prodBuyPrice = parseFloat(document.getElementById("prodBuyPrice").value) || 0;
  const prodSellPriceInput = document.getElementById("prodSellPrice");

  if (prodType === "resell") {
    const prodMargin = parseFloat(document.getElementById("prodMargin").value) || 0;
    const calculatedPrice = prodBuyPrice + prodMargin;
    prodSellPriceInput.value = calculatedPrice.toFixed(2);
  }
}

// Save product to local IndexedDB
async function saveProduct(event) {
  event.preventDefault();

  const name = document.getElementById("prodName").value.trim();
  const type = document.getElementById("prodType").value;
  const sellBy = type === "weigh" ? "weight" : document.getElementById("prodSellBy").value;
  const barcode = document.getElementById("prodBarcode").value.trim();
  const stockCount = parseFloat(document.getElementById("prodStock").value) || 0;
  const buyPrice = parseFloat(document.getElementById("prodBuyPrice").value) || 0;
  const margin = type === "resell" ? (parseFloat(document.getElementById("prodMargin").value) || 0) : 0;
  const sellPrice = parseFloat(document.getElementById("prodSellPrice").value) || 0;

  if (!name || !barcode) {
    alert("Please fill all required product registry fields.");
    return;
  }

  // Weight-embedded barcode validation
  if (sellBy === "weight" && barcode.length > 5) {
    alert("For weighing scale items, please enter ONLY the 5-digit product code (e.g. 00123) in the barcode field. Do not type the weight prefix, weight value, or check digits.");
    return;
  }

  try {
    // Check if barcode already exists in this branch
    const barcodeCheck = await db.products
      .where({ branch_id: currentBranchId, barcode: barcode })
      .first();

    if (barcodeCheck) {
      alert(`Product with barcode "${barcode}" already exists in this branch stock!`);
      return;
    }

    await db.products.add({
      name,
      type,
      sell_by: sellBy,
      barcode,
      stock_count: stockCount,
      buy_price: buyPrice,
      margin,
      sell_price: sellPrice,
      branch_id: currentBranchId,
      is_synced: false
    });

    // Reset Form
    document.getElementById("productForm").reset();
    toggleFormType(); // Restore correct input locks
    toggleSellBy();   // Reset placeholders
    
    // Refresh table list
    await loadInventoryTable();

    // Trigger cloud sync
    if (navigator.onLine && typeof syncLocalDataToCloud === "function") {
      syncLocalDataToCloud();
    }

  } catch (error) {
    alert("Failed to save product: " + error.message);
    console.error(error);
  }
}

// Load and render registry table items
async function loadInventoryTable() {
  const searchQuery = inventorySearchInput.value.toLowerCase().trim();

  try {
    const branchProducts = await db.products.where("branch_id").equals(currentBranchId).toArray();

    inventoryProducts = branchProducts.filter(p => {
      return p.name.toLowerCase().includes(searchQuery) || 
             (p.barcode && p.barcode.toLowerCase().includes(searchQuery));
    });

    renderInventoryTable();
  } catch (error) {
    console.error("Failed to load inventory registry:", error);
  }
}

// Render stock database list into UI table
function renderInventoryTable() {
  inventoryTableBody.innerHTML = "";

  if (inventoryProducts.length === 0) {
    emptyTableState.classList.remove("hidden");
    return;
  }

  emptyTableState.classList.add("hidden");

  inventoryProducts.forEach((product, index) => {
    const tr = document.createElement("tr");
    tr.className = "border-b border-white/5 hover:bg-white/5 transition-colors";

    const isWeight = product.sell_by === "weight";
    const isVolume = product.sell_by === "volume";
    
    // Warning limits: 5.0kg/L for weight/volume items, 10 packs/pcs for unit items
    const isLowStock = product.stock_count <= ((isWeight || isVolume) ? 5.0 : 10);
    const stockClass = isLowStock ? "text-rose-400 font-bold bg-rose-500/10 px-2 py-0.5 rounded" : "text-emerald-400 font-medium";

    // Format stock display
    const stockDisplay = isWeight ? `${product.stock_count.toFixed(3)} kg` : (isVolume ? `${product.stock_count.toFixed(3)} L` : `${product.stock_count} pcs`);
    const priceSuffix = isWeight ? " / kg" : (isVolume ? " / L" : " / unit");

    tr.innerHTML = `
      <!-- Index number -->
      <td class="py-4 px-4 text-center font-mono text-slate-500 font-medium">${index + 1}</td>

      <!-- Product Details -->
      <td class="py-4 px-4">
        <div class="font-semibold text-white text-xs leading-normal">${product.name}</div>
        <div class="text-[10px] text-slate-400 mt-1 font-mono tracking-wider flex items-center gap-1.5">
          <span>Barcode: ${product.barcode || 'N/A'}</span>
          ${isWeight ? '<span class="text-[8px] bg-slate-800 text-amber-400 border border-amber-500/20 px-1 py-0.2 rounded font-bold uppercase">Scale Prefix</span>' : ''}
        </div>
      </td>

      <!-- Classification Badge -->
      <td class="py-4 px-4">
        <span class="text-[9px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-md ${
          product.type === "own" ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" :
          product.type === "weigh" ? "bg-amber-500/10 text-amber-400 border border-amber-500/20" :
          product.type === "vacuum" ? "bg-purple-500/10 text-purple-400 border border-purple-500/20" :
          "bg-blue-500/10 text-blue-400 border border-blue-500/20"
        }">
          ${product.type === "own" ? "Own Spices" : product.type === "weigh" ? "Weighed Items" : product.type === "vacuum" ? "Vacuum Pack" : "Resell Item"}
        </span>
      </td>

      <!-- Cost Price -->
      <td class="py-4 px-4 text-right font-medium text-slate-400">
        LKR ${product.buy_price.toFixed(2)}${priceSuffix}
      </td>

      <!-- Sell Price -->
      <td class="py-4 px-4 text-right">
        <div class="font-bold text-emerald-400">LKR ${product.sell_price.toFixed(2)}${priceSuffix}</div>
        ${product.type === "resell" ? `<div class="text-[9px] text-slate-500 mt-0.5">Margin: LKR ${product.margin.toFixed(2)}</div>` : ""}
      </td>

      <!-- Stock Levels -->
      <td class="py-4 px-4 text-center">
        <span class="${stockClass} flex items-center justify-center gap-1.5 w-fit mx-auto">
          ${isLowStock ? '<i class="fa-solid fa-triangle-exclamation text-[10px]"></i>' : ''}
          ${stockDisplay}
        </span>
      </td>

      <!-- Actions -->
      <td class="py-4 px-4 text-center">
        <div class="flex items-center justify-center gap-2">
          <button onclick="openStockModal(${product.id}, '${escapeHtml(product.name)}', ${product.stock_count})" class="p-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500 text-emerald-400 hover:text-slate-950 border border-emerald-500/20 hover:border-transparent transition-all" title="Quick adjust stock">
            <i class="fa-solid fa-plus-minus text-xs"></i>
          </button>
          <button onclick="openEditProductModal(${product.id})" class="p-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500 text-blue-400 hover:text-slate-950 border border-blue-500/20 hover:border-transparent transition-all" title="Edit product details">
            <i class="fa-solid fa-pen text-xs"></i>
          </button>
          <button onclick="deleteProduct(${product.id}, '${escapeHtml(product.name)}')" class="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500 text-rose-400 hover:text-white border border-rose-500/20 hover:border-transparent transition-all" title="Delete product">
            <i class="fa-solid fa-trash-can text-xs"></i>
          </button>
        </div>
      </td>
    `;
    inventoryTableBody.appendChild(tr);
  });
}

// Open Stock adjustments Modal
function openStockModal(productId, productName, currentStock) {
  document.getElementById("modalProductId").value = productId;
  document.getElementById("modalProductName").textContent = productName;
  document.getElementById("newStockCount").value = currentStock;
  document.getElementById("stockUpdateModal").classList.remove("hidden");
}

// Close Stock adjustment Modal
function closeStockModal() {
  document.getElementById("stockUpdateModal").classList.add("hidden");
}

// Update DB Stock Count
async function saveStockUpdate() {
  const productId = parseInt(document.getElementById("modalProductId").value);
  const newStock = parseFloat(document.getElementById("newStockCount").value);

  if (isNaN(newStock) || newStock < 0) {
    alert("Please enter a valid stock level.");
    return;
  }

  try {
    const product = await db.products.get(productId);
    if (!product) return;

    // Check if stock is being decreased
    if (newStock < product.stock_count) {
      const inputPass = prompt("Warning: You are decreasing stock levels. Supervisor approval required.\nEnter Password:");
      if (inputPass !== CONFIG.supervisorPassword) {
        alert("Incorrect supervisor password! Access denied.");
        return;
      }
    }

    await db.products.update(productId, {
      stock_count: newStock,
      is_synced: false
    });

    closeStockModal();
    await loadInventoryTable();

    // Trigger cloud sync
    if (navigator.onLine && typeof syncLocalDataToCloud === "function") {
      syncLocalDataToCloud();
    }
  } catch (error) {
    alert("Failed to update stock: " + error.message);
    console.error(error);
  }
}

// Delete product from registry
async function deleteProduct(productId, productName) {
  const inputPass = prompt(`Warning: You are deleting "${productName}". Supervisor approval required.\nEnter Password:`);
  if (inputPass !== CONFIG.supervisorPassword) {
    alert("Incorrect supervisor password! Access denied.");
    return;
  }

  if (confirm(`Are you sure you want to delete "${productName}" from the branch stock list?`)) {
    try {
      await db.products.delete(productId);
      await loadInventoryTable();
    } catch (error) {
      alert("Failed to delete product: " + error.message);
      console.error(error);
    }
  }
}

// Log out active branch
function logoutBranch() {
  if (confirm("Are you sure you want to log out of this branch POS session?")) {
    localStorage.removeItem(CONFIG.CURRENT_BRANCH_KEY);
    localStorage.removeItem(CONFIG.CURRENT_BRANCH_NAME_KEY);
    window.location.href = "index.html";
  }
}

// Simple HTML escaping helper for product names
function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Bulk Excel & CSV Importer for Inventory Registry using SheetJS
function handleCSVImport(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async function(e) {
    try {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      
      // Convert sheet to JSON array of arrays (header: 1)
      const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: "" });
      
      if (jsonData.length <= 1) {
        alert("The selected file is empty or only contains headers.");
        return;
      }

      // Parse headers and normalize them by removing all non-alphanumeric characters
      const headers = jsonData[0].map(h => String(h || "").toLowerCase().replace(/[^a-z0-9]/g, ""));
      
      let successCount = 0;
      let failCount = 0;

      for (let i = 1; i < jsonData.length; i++) {
        const rowData = jsonData[i];
        if (!rowData || rowData.length === 0 || rowData.every(cell => cell === "")) continue;

        const row = {};
        headers.forEach((header, index) => {
          row[header] = rowData[index] !== undefined ? String(rowData[index]).trim() : "";
        });

        // Flexible column mapping supporting various spelling/spacing/underscore alternatives
        const name = row.name || row.productname || row.productinfo || row.itemname || row.product || row.item || "";
        const barcode = row.barcode || row.sku || row.barcodesku || row.code || row.barcodeorsku || row.barcodeskucode || "";
        const type = row.type || row.category || row.classification || row.productclassification || "own"; 
        const sellBy = row.sellby || row.unit || row.sellunit || "unit";
        const stockCount = parseFloat(row.stock || row.stockcount || row.qty || row.quantity || row.initialstock || 0);
        const buyPrice = parseFloat(row.buyprice || row.cost || row.costprice || row.productioncost || row.buyingprice || 0);
        const margin = parseFloat(row.margin || row.profitmargin || row.marginpercent || 0);
        let sellPrice = parseFloat(row.sellprice || row.price || row.sellingprice || row.finalprice || 0);

        const cleanType = ["own", "resell", "vacuum", "weigh"].includes(type.toLowerCase().trim()) ? type.toLowerCase().trim() : "own";
        const cleanSellBy = ["unit", "weight"].includes(sellBy.toLowerCase().trim()) ? sellBy.toLowerCase().trim() : "unit";

        if (cleanType === "resell" && margin > 0 && sellPrice === 0) {
          sellPrice = buyPrice + margin;
        }

        if (!name || !barcode) {
          failCount++;
          continue;
        }

        try {
          const existing = await db.products.where({ branch_id: currentBranchId, barcode: barcode }).first();
          if (existing) {
            await db.products.update(existing.id, {
              stock_count: existing.stock_count + stockCount,
              buy_price: buyPrice > 0 ? buyPrice : existing.buy_price,
              sell_price: sellPrice > 0 ? sellPrice : existing.sell_price,
              is_synced: false
            });
          } else {
            await db.products.add({
              name,
              type: cleanType,
              sell_by: cleanSellBy,
              barcode,
              stock_count: stockCount,
              buy_price: buyPrice,
              margin,
              sell_price: sellPrice,
              branch_id: currentBranchId,
              is_synced: false
            });
          }
          successCount++;
        } catch (err) {
          console.error("Excel/CSV Row Import error:", err);
          failCount++;
        }
      }

      alert(`Excel/CSV Import Finished!\n- Successfully imported/updated: ${successCount} products.\n- Failed/skipped: ${failCount} rows.`);
      event.target.value = ""; // Reset file selector
      await loadInventoryTable();

      if (navigator.onLine && typeof syncLocalDataToCloud === "function") {
        syncLocalDataToCloud();
      }
    } catch (err) {
      alert("Failed to parse Excel/CSV file: " + err.message);
      console.error("Spreadsheet parsing error:", err);
    }
  };

  reader.onerror = function() {
    alert("Failed to read the file!");
  };

  reader.readAsArrayBuffer(file);
}

// Clear all products from local registry and cloud database
async function clearAllProducts() {
  const inputPass = prompt("Warning: This will delete ALL products from this branch registry locally and in the cloud database. This action cannot be undone.\nEnter Supervisor Password:");
  if (inputPass !== CONFIG.supervisorPassword) {
    alert("Incorrect supervisor password! Access denied.");
    return;
  }

  if (confirm("Are you absolutely sure you want to delete ALL products from your inventory stock registry?")) {
    try {
      // Mark as cleared in localStorage so database doesn't auto-reseed
      localStorage.setItem('dhanawijaya_db_cleared', 'true');
      
      // Delete all products locally for the current branch
      await db.products.where("branch_id").equals(currentBranchId).delete();
      
      // Delete all products from Supabase for this branch if connected
      if (typeof supabaseClient !== "undefined" && supabaseClient) {
        const { error } = await supabaseClient
          .from("products")
          .delete()
          .eq("branch_id", currentBranchId);
        
        if (error) {
          console.error("Failed to delete products from Supabase:", error);
          alert("Products deleted locally, but failed to delete from cloud database: " + error.message);
        }
      }
      
      alert("All products have been deleted successfully.");
      await loadInventoryTable();
    } catch (error) {
      alert("Failed to clear products: " + error.message);
      console.error(error);
    }
  }
}

// Open Edit Product Modal
async function openEditProductModal(productId) {
  try {
    const product = await db.products.get(productId);
    if (!product) return;

    document.getElementById("editProductId").value = product.id;
    document.getElementById("editProdName").value = product.name;
    document.getElementById("editProdType").value = product.type;
    document.getElementById("editProdSellBy").value = product.sell_by || "unit";
    document.getElementById("editProdBarcode").value = product.barcode || "";
    document.getElementById("editProdBuyPrice").value = product.buy_price || 0;
    document.getElementById("editProdMargin").value = product.margin || "";
    document.getElementById("editProdSellPrice").value = product.sell_price || 0;
    document.getElementById("editProdStock").value = product.stock_count || 0;

    toggleEditFormType();
    toggleEditSellBy();

    document.getElementById("editProductModal").classList.remove("hidden");
  } catch (err) {
    alert("Failed to load product details: " + err.message);
  }
}

// Close Edit Product Modal
function closeEditProductModal() {
  document.getElementById("editProductModal").classList.add("hidden");
}

// Toggle Edit Form inputs depending on Classification
function toggleEditFormType() {
  const prodType = document.getElementById("editProdType").value;
  const buyPriceLabel = document.getElementById("editBuyPriceLabel");
  const marginGroup = document.getElementById("editMarginGroup");
  const prodMargin = document.getElementById("editProdMargin");
  const prodSellPrice = document.getElementById("editProdSellPrice");
  const prodSellBy = document.getElementById("editProdSellBy");

  // Automatically lock unit for Weighed Items
  if (prodType === "weigh") {
    prodSellBy.value = "weight";
    prodSellBy.disabled = true;
  } else {
    prodSellBy.disabled = false;
  }
  toggleEditSellBy(); // Refresh placeholders

  if (prodType !== "resell") {
    buyPriceLabel.textContent = "Production Cost / Cost Price (LKR)";
    marginGroup.classList.add("hidden");
    prodMargin.required = false;
    
    // Enable manual selling price input
    prodSellPrice.readOnly = false;
    prodSellPrice.className = "w-full bg-slate-950 border border-white/10 text-white rounded-xl px-4 py-2.5 text-xs focus:outline-none focus:border-emerald-500 transition-colors";
  } else {
    buyPriceLabel.textContent = "Wholesale Purchase Price (LKR)";
    marginGroup.classList.remove("hidden");
    prodMargin.required = true;
    
    // Lock manual selling price input for resell (calculated automatically)
    prodSellPrice.readOnly = true;
    prodSellPrice.className = "w-full bg-slate-900/40 border border-white/5 text-slate-400 cursor-not-allowed rounded-xl px-4 py-2.5 text-xs outline-none";
  }
  calculateEditSellingPrice();
}

// Toggle Edit Sell Unit changes
function toggleEditSellBy() {
  const sellBy = document.getElementById("editProdSellBy").value;
  const barcodeInput = document.getElementById("editProdBarcode");
  const stockInput = document.getElementById("editProdStock");

  if (sellBy === "weight") {
    barcodeInput.placeholder = "e.g. 00123 (5-digit Scale Product Code)";
    stockInput.placeholder = "Stock in kilograms (e.g., 25.5)";
  } else {
    barcodeInput.placeholder = "e.g. DW-CP-250";
    stockInput.placeholder = "Stock in units (e.g., 50)";
  }
}

// Calculate Selling Price in Edit Form
function calculateEditSellingPrice() {
  const prodType = document.getElementById("editProdType").value;
  const prodBuyPrice = parseFloat(document.getElementById("editProdBuyPrice").value) || 0;
  const prodSellPriceInput = document.getElementById("editProdSellPrice");

  if (prodType === "resell") {
    const prodMargin = parseFloat(document.getElementById("editProdMargin").value) || 0;
    const calculatedPrice = prodBuyPrice + prodMargin;
    prodSellPriceInput.value = calculatedPrice.toFixed(2);
  }
}

// Save edited product registry details
async function saveProductEdit(event) {
  event.preventDefault();

  const productId = parseInt(document.getElementById("editProductId").value);
  const name = document.getElementById("editProdName").value.trim();
  const type = document.getElementById("editProdType").value;
  const sellBy = type === "weigh" ? "weight" : document.getElementById("editProdSellBy").value;
  const barcode = document.getElementById("editProdBarcode").value.trim();
  const stockCount = parseFloat(document.getElementById("editProdStock").value) || 0;
  const buyPrice = parseFloat(document.getElementById("editProdBuyPrice").value) || 0;
  const margin = type === "resell" ? (parseFloat(document.getElementById("editProdMargin").value) || 0) : 0;
  const sellPrice = parseFloat(document.getElementById("editProdSellPrice").value) || 0;

  if (!name || !barcode) {
    alert("Please fill all required product registry fields.");
    return;
  }

  // Weight-embedded barcode validation
  if (sellBy === "weight" && barcode.length > 5) {
    alert("For weighing scale items, please enter ONLY the 5-digit product code (e.g. 00123) in the barcode field.");
    return;
  }

  try {
    const product = await db.products.get(productId);
    if (!product) return;

    // Supervisor password gate if decreasing stock levels
    if (stockCount < product.stock_count) {
      const inputPass = prompt("Warning: You are decreasing stock levels. Supervisor approval required.\nEnter Password:");
      if (inputPass !== CONFIG.supervisorPassword) {
        alert("Incorrect supervisor password! Access denied.");
        return;
      }
    }

    // Check if new barcode already exists in another product
    const barcodeCheck = await db.products
      .where({ branch_id: currentBranchId, barcode: barcode })
      .first();

    if (barcodeCheck && barcodeCheck.id !== productId) {
      alert(`Product with barcode "${barcode}" already exists in another item!`);
      return;
    }

    await db.products.update(productId, {
      name,
      type,
      sell_by: sellBy,
      barcode,
      stock_count: stockCount,
      buy_price: buyPrice,
      margin,
      sell_price: sellPrice,
      is_synced: false
    });

    closeEditProductModal();
    await loadInventoryTable();

    // Trigger cloud sync
    if (navigator.onLine && typeof syncLocalDataToCloud === "function") {
      syncLocalDataToCloud();
    }
  } catch (err) {
    alert("Failed to update product details: " + err.message);
  }
}

// Export current inventory products to Excel (.xlsx) for barcode printing
async function exportToExcel() {
  try {
    const products = await db.products.toArray();
    if (products.length === 0) {
      alert("ගබඩාවේ භාණ්ඩ කිසිවක් නොමැති බැවින් Excel ගොනුවක් සෑදිය නොහැක. (No products found in registry to export.)");
      return;
    }

    // Format data for Excel rows
    const excelRows = products.map((p, index) => ({
      "Row Number (#)": index + 1,
      "Product ID": p.id,
      "Product Name": p.name,
      "Barcode": p.barcode || "",
      "Classification": p.type === "own" ? "Own Spices" : p.type === "weigh" ? "Weighed Items" : p.type === "vacuum" ? "Vacuum Pack" : "Resell Item",
      "Sell Unit": p.sell_by === "weight" ? "Per Kilogram (kg)" : (p.sell_by === "volume" ? "Per Liter (L)" : "Per Piece (pcs)"),
      "Wholesale Cost Price (LKR)": p.buy_price,
      "Profit Margin (LKR)": p.margin || 0,
      "Final Selling Price (LKR)": p.sell_price,
      "Current Stock Level": p.stock_count
    }));

    // Create a new workbook and worksheet
    const worksheet = XLSX.utils.json_to_sheet(excelRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Stock Registry");

    // Write buffer and trigger browser download
    XLSX.writeFile(workbook, `Dhanawijaya_Stock_Registry_${new Date().toISOString().slice(0,10)}.xlsx`);

    alert("Excel ගොනුව සාර්ථකව සාදන ලදී. (Excel sheet exported successfully.)");

  } catch (error) {
    alert("Export failed: " + error.message);
    console.error(error);
  }
}
