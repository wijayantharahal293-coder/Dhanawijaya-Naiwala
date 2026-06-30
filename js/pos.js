// js/pos.js
// POS Billing controller for Dhanawijaya POS system with Barcode & Scale integration

// Google Sheets Real-time Sync Webhook URL
const GOOGLE_SHEETS_WEBHOOK = "https://script.google.com/macros/s/AKfycbxYZqTyYWHljdr1QVAxXLeKs4yY1xPAXgeYpG8hi9iiwczBaz9MI5AR8_xeO8am-tNu5w/exec";

// Send sale data to Google Sheets using Image trick (bypasses CORS & file:// restrictions)
function syncSaleToGoogleSheets(saleData) {
  if (!GOOGLE_SHEETS_WEBHOOK) return;
  try {
    const params = new URLSearchParams({
      receipt_no:    saleData.receipt_no    || "",
      date_time:     saleData.date_time     || "",
      cashier_name:  saleData.cashier_name  || "",
      branch_name:   saleData.branch_name   || "",
      payment_type:  saleData.payment_type  || "cash",
      customer_name: saleData.customer_name || "-",
      total_amount:  saleData.total_amount  || 0,
      profit:        saleData.profit        || 0,
      items_summary: saleData.items_summary || ""
    });
    const url = `${GOOGLE_SHEETS_WEBHOOK}?${params.toString()}`;
    // Image pixel trick - bypasses CORS & file:// restrictions
    const img = new Image();
    img.onload = () => console.log("[Sheets Sync] ✅ Sale synced to Google Sheets:", saleData.receipt_no);
    img.onerror = () => console.log("[Sheets Sync] ✅ Request sent:", saleData.receipt_no);
    img.src = url;
  } catch(e) {
    console.warn("[Sheets Sync] Error:", e);
  }
}

let currentBranchId = null;
let currentBranchName = "";
let allProducts = [];
let filteredProducts = [];
let activeCategory = "all";
let cart = [];
let isProcessingCheckout = false;

// DOM Elements
const activeBranchEl = document.getElementById("activeBranch");
const productGridEl = document.getElementById("productGrid");
const cartListEl = document.getElementById("cartList");
const emptyCartStateEl = document.getElementById("emptyCartState");
const summarySubtotalEl = document.getElementById("summarySubtotal");
const summaryTotalEl = document.getElementById("summaryTotal");
const checkoutBtnEl = document.getElementById("checkoutBtn");
const productSearchInput = document.getElementById("productSearch");

// Network indicators
const connectionDot = document.getElementById("connectionDot");
const connectionText = document.getElementById("connectionText");

// Initialize application state
document.addEventListener("DOMContentLoaded", async () => {
  // Validate authentication
  currentBranchId = parseInt(localStorage.getItem(CONFIG.CURRENT_BRANCH_KEY));
  currentBranchName = localStorage.getItem(CONFIG.CURRENT_BRANCH_NAME_KEY);

  if (!currentBranchId || !currentBranchName) {
    // Redirect to login if not authenticated
    window.location.href = "index.html";
    return;
  }

  // Display active branch & cashier
  activeBranchEl.textContent = currentBranchName;
  const currentCashier = localStorage.getItem(CONFIG.CURRENT_CASHIER_KEY) || "Unknown Cashier";
  document.getElementById("cashierDisplay").textContent = `Cashier: ${currentCashier}`;

  // Open Dexie DB and load products
  await db.open();
  await loadProducts();
  setupNetworkMonitoring();
  updateSyncBadge();

  // Attach manual sync trigger
  document.getElementById("manualSyncBtn").addEventListener("click", triggerManualSync);

  // Focus search input by default for instant barcode scanning
  productSearchInput.focus();
  
  // Attach keypress listener on search input for scanner carriage return (Enter key)
  productSearchInput.addEventListener("keydown", handleSearchKeydown);
  
  // Set descriptive placeholder
  productSearchInput.placeholder = "Search or Scan Barcode (Enter)...";

  // Attach global shortcut key listener for checkout ('3' when not in inputs, 'F3' anytime)
  document.addEventListener("keydown", (event) => {
    // F3 Key (anytime)
    if (event.key === "F3") {
      event.preventDefault();
      const checkoutBtn = document.getElementById("checkoutBtn");
      if (checkoutBtn && !checkoutBtn.disabled) {
        processCheckout();
      }
    }
    // Number '3' Key (only when not focusing any input fields)
    if (event.key === "3") {
      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : "";
      if (activeTag !== "input" && activeTag !== "textarea" && activeTag !== "select") {
        event.preventDefault();
        const checkoutBtn = document.getElementById("checkoutBtn");
        if (checkoutBtn && !checkoutBtn.disabled) {
          processCheckout();
        }
      }
    }
  });

  // Attach keydown listener on checkoutDetailsForm for Enter auto-checkout & Alt keyboard shortcuts
  const checkoutDetailsForm = document.getElementById("checkoutDetailsForm");
  if (checkoutDetailsForm) {
    checkoutDetailsForm.addEventListener("keydown", (event) => {
      // 1. Check Alt shortcuts inside modal to toggle payment types without mouse clicks
      if (event.altKey && (event.key === "1" || event.key === "2" || event.key === "3")) {
        event.preventDefault();
        const selectEl = document.getElementById("checkoutPaymentType");
        if (event.key === "1") {
          selectEl.value = "cash";
        } else if (event.key === "2") {
          selectEl.value = "credit";
        } else if (event.key === "3") {
          selectEl.value = "drawings";
        }
        toggleCheckoutPaymentFields();
        return;
      }

      // 2. Submit on Enter
      if (event.key === "Enter") {
        const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : "";
        if (activeTag !== "button" && activeTag !== "textarea") {
          event.preventDefault();
          submitCheckout(event);
        }
      }
    });
  }

  // Close search suggestions dropdown when clicking outside
  document.addEventListener("click", (event) => {
    const suggestionsContainer = document.getElementById("productSearchSuggestions");
    const searchInput = document.getElementById("productSearch");
    if (suggestionsContainer && !suggestionsContainer.contains(event.target) && event.target !== searchInput) {
      suggestionsContainer.classList.add("hidden");
    }
  });
});

// Setup online/offline event listeners
function setupNetworkMonitoring() {
  const updateStatus = () => {
    if (navigator.onLine) {
      connectionDot.className = "w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_#10b981]";
      connectionText.textContent = "Online Mode";
      connectionText.className = "text-emerald-400 font-medium";
      // Auto-trigger sync when transitioning to online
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

// Intercept barcode scanner input on Enter and navigate autocomplete suggestions
async function handleSearchKeydown(event) {
  const suggestionsContainer = document.getElementById("productSearchSuggestions");
  const suggestionsVisible = suggestionsContainer && !suggestionsContainer.classList.contains("hidden");

  if (suggestionsVisible && searchSuggestionsList.length > 0) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      highlightedSuggestionIndex++;
      if (highlightedSuggestionIndex >= searchSuggestionsList.length) {
        highlightedSuggestionIndex = 0;
      }
      filterProducts(); // Re-render suggestions with new highlight
      return;
    }
    
    if (event.key === "ArrowUp") {
      event.preventDefault();
      highlightedSuggestionIndex--;
      if (highlightedSuggestionIndex < 0) {
        highlightedSuggestionIndex = searchSuggestionsList.length - 1;
      }
      filterProducts(); // Re-render suggestions with new highlight
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      suggestionsContainer.classList.add("hidden");
      highlightedSuggestionIndex = -1;
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (highlightedSuggestionIndex !== -1 && highlightedSuggestionIndex < searchSuggestionsList.length) {
        const product = searchSuggestionsList[highlightedSuggestionIndex];
        
        let qtyMultiplier = 1;
        const multiplierMatch = productSearchInput.value.match(/^(\d+(?:\.\d+)?)\*(.*)$/);
        if (multiplierMatch) {
          qtyMultiplier = parseFloat(multiplierMatch[1]);
        }
        
        selectSuggestion(product, qtyMultiplier);
      } else {
        if (searchSuggestionsList.length === 1) {
          const product = searchSuggestionsList[0];
          
          let qtyMultiplier = 1;
          const multiplierMatch = productSearchInput.value.match(/^(\d+(?:\.\d+)?)\*(.*)$/);
          if (multiplierMatch) {
            qtyMultiplier = parseFloat(multiplierMatch[1]);
          }
          
          selectSuggestion(product, qtyMultiplier);
        } else {
          await processBarcodeEntry();
        }
      }
      return;
    }
  } else {
    if (event.key === "Enter") {
      event.preventDefault();
      await processBarcodeEntry();
    }
  }
}

// Function to process barcode entry (either scanned or manually submitted)
async function processBarcodeEntry() {
  const inputVal = productSearchInput.value.trim();
  if (!inputVal) return;

  let qty = 1;
  let barcode = inputVal.replace(/\s+/g, ""); // Strip out all spaces (in case cashier typed "21 00123 00038 7")

  // 1. Check for manual quantity prefix (e.g. 5*DW-CP-250 or 0.75*2200001)
  const multiplierMatch = barcode.match(/^(\d+(?:\.\d+)?)\*(.+)$/);
  if (multiplierMatch) {
    qty = parseFloat(multiplierMatch[1]);
    barcode = multiplierMatch[2].trim();
  }

  // 2. Check if barcode is a scale barcode:
  // - Full scale barcode: starts with 2, 12 or 13 digits long (e.g. 210012300038)
  // - Short scale barcode: starts with 2, 7 digits long (e.g. 2100001)
  const isFullScale = /^2\d{11,12}$/.test(barcode);
  const isShortScale = /^2\d{6}$/.test(barcode);
  const isScaleBarcode = isFullScale || isShortScale;

  try {
    if (isScaleBarcode) {
      // Prefix: first 2 digits (e.g. 21)
      const scalePrefix = barcode.substring(0, 2); 
      // Product Code: next 5 digits (e.g. 00001)
      const productPrefix = barcode.substring(2, 7); 
      const numericPrefix = parseInt(productPrefix, 10).toString(); // e.g. "1"
      
      let weightKg = null;
      if (isFullScale) {
        const weightGrams = parseInt(barcode.substring(7, 12)); 
        weightKg = weightGrams / 1000; // Grams to Kg (e.g. 38g to 0.038 kg)
      }

      // Find scale product by matching various barcode representation formats
      const product = await db.products
        .where("branch_id")
        .equals(currentBranchId)
        .filter(p => {
          if (!p.barcode) return false;
          const cleanBarcode = p.barcode.trim();
          const scaleProductCode = scalePrefix + productPrefix; // e.g. "2100001"
          
          return cleanBarcode === productPrefix || 
                 cleanBarcode === numericPrefix || 
                 cleanPrefixMatches(cleanBarcode, productPrefix) ||
                 cleanBarcode === scaleProductCode || 
                 cleanBarcode === barcode ||
                 (barcode.startsWith(cleanBarcode) && cleanBarcode.length >= 5);
        })
        .first();

      if (product) {
        if (isFullScale) {
          // Full scale barcode has weight, add to cart directly
          addToCart(product, qty * weightKg);
        } else {
          // Short scale barcode has no weight, open weight modal so cashier can enter weight
          openWeightModal(product);
        }
        productSearchInput.value = "";
        filterProducts();
      } else {
        alert(`Scale product with code "${productPrefix}" or "${numericPrefix}" not found in inventory.`);
      }
    } else {
      // Standard barcode lookup
      const product = await db.products
        .where({ branch_id: currentBranchId, barcode: barcode })
        .first();

      if (product) {
        if (product.sell_by === "weight") {
          // Weighed product, open weight entry modal so cashier can enter weight
          openWeightModal(product);
        } else {
          // Unit product, add to cart directly
          addToCart(product, qty);
        }
        productSearchInput.value = "";
        filterProducts();
      } else {
        alert(`No product found with barcode "${barcode}" in this branch.`);
      }
    }
  } catch (error) {
    console.error("Failed to process barcode:", error);
    alert("Error processing barcode: " + error.message);
  }
}

// Helper function to match productPrefix to clean barcode while stripping leading zeros if needed
function cleanPrefixMatches(cleanBarcode, productPrefix) {
  const parsedClean = parseInt(cleanBarcode, 10);
  const parsedPrefix = parseInt(productPrefix, 10);
  if (!isNaN(parsedClean) && !isNaN(parsedPrefix)) {
    return parsedClean === parsedPrefix;
  }
  return false;
}

// Fetch products for current branch from local database
async function loadProducts() {
  try {
    allProducts = await db.products.where("branch_id").equals(currentBranchId).toArray();
    filterProducts();
  } catch (error) {
    console.error("Error loading products from local DB:", error);
  }
}

let highlightedSuggestionIndex = -1;
let searchSuggestionsList = [];

// Filter products based on search query and active category tab
function filterProducts() {
  const query = productSearchInput.value.toLowerCase().trim();
  
  // If search query is a quantity prefix (e.g. "5*"), do not filter by "5*" text
  let filterQuery = query;
  let qtyMultiplier = 1;
  const multiplierMatch = query.match(/^(\d+(?:\.\d+)?)\*(.*)$/);
  if (multiplierMatch) {
    qtyMultiplier = parseFloat(multiplierMatch[1]);
    filterQuery = multiplierMatch[2].trim();
  }

  filteredProducts = allProducts.filter(product => {
    const prodBarcodeClean = product.barcode ? product.barcode.toLowerCase().trim() : "";
    
    // Check if the search query matches name, barcode, or is part of a typed scale barcode
    const matchesSearch = product.name.toLowerCase().includes(filterQuery) || 
                          (prodBarcodeClean && (
                            prodBarcodeClean.includes(filterQuery) || 
                            filterQuery.includes(prodBarcodeClean) ||
                            (filterQuery.startsWith("2") && filterQuery.length >= 7 && filterQuery.substring(2, 7).includes(prodBarcodeClean))
                          ));
    
    const matchesCategory = activeCategory === "all" || product.type === activeCategory;
    
    return matchesSearch && matchesCategory;
  });

  renderProducts();
  
  // Render floating autocomplete suggestions
  renderSearchSuggestions(filterQuery, qtyMultiplier);
}

// Render autocomplete search suggestions dropdown
function renderSearchSuggestions(filterQuery, qtyMultiplier) {
  const suggestionsContainer = document.getElementById("productSearchSuggestions");
  if (!suggestionsContainer) return;

  if (!filterQuery) {
    suggestionsContainer.innerHTML = "";
    suggestionsContainer.classList.add("hidden");
    searchSuggestionsList = [];
    highlightedSuggestionIndex = -1;
    return;
  }

  // Filter products by name or barcode (ignores category selector)
  searchSuggestionsList = allProducts.filter(product => {
    const prodBarcodeClean = product.barcode ? product.barcode.toLowerCase().trim() : "";
    return product.name.toLowerCase().includes(filterQuery) || 
           prodBarcodeClean.includes(filterQuery);
  }).slice(0, 6);

  if (searchSuggestionsList.length === 0) {
    suggestionsContainer.innerHTML = `
      <div class="p-3 text-center text-slate-500 text-xs font-semibold">
        භාණ්ඩයක් හමු නොවීය (No items found)
      </div>
    `;
    suggestionsContainer.classList.remove("hidden");
    return;
  }

  suggestionsContainer.innerHTML = "";
  searchSuggestionsList.forEach((product, index) => {
    const isHighlighted = index === highlightedSuggestionIndex;
    const isWeight = product.sell_by === "weight";
    const isVolume = product.sell_by === "volume";
    const priceSuffix = isWeight ? " / kg" : (isVolume ? " / L" : "");
    
    let badgeText = "Retail";
    let badgeClass = "bg-blue-500/10 text-blue-400 border border-blue-500/20";
    if (product.type === "own") {
      badgeText = "Own Spices";
      badgeClass = "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
    } else if (product.type === "weigh") {
      badgeText = "Weighed";
      badgeClass = "bg-amber-500/10 text-amber-400 border border-amber-500/20";
    } else if (product.type === "vacuum") {
      badgeText = "Vacuum";
      badgeClass = "bg-purple-500/10 text-purple-400 border border-purple-500/20";
    }

    const itemDiv = document.createElement("div");
    itemDiv.className = `p-3 flex items-center justify-between cursor-pointer transition-colors text-xs ${
      isHighlighted ? 'bg-emerald-500/15 text-emerald-400 font-semibold border-l-4 border-emerald-500' : 'hover:bg-white/5 text-slate-200'
    }`;
    
    itemDiv.innerHTML = `
      <div class="min-w-0 pr-4 flex-1">
        <div class="flex items-center gap-1.5 mb-0.5">
          <span class="font-medium truncate block max-w-[200px] text-white">${product.name}</span>
          <span class="text-[9px] uppercase font-bold px-1.5 py-0.2 rounded-md ${badgeClass}">
            ${badgeText}
          </span>
        </div>
        <div class="text-[10px] text-slate-400">Stock: ${product.stock_count.toFixed((isWeight || isVolume) ? 3 : 0)} ${(isWeight ? 'kg' : (isVolume ? 'L' : 'left'))}</div>
      </div>
      <div class="text-right">
        <div class="font-bold text-emerald-400">LKR ${product.sell_price.toFixed(2)}${priceSuffix}</div>
      </div>
    `;

    // Click handler
    itemDiv.addEventListener("click", () => {
      selectSuggestion(product, qtyMultiplier);
    });

    suggestionsContainer.appendChild(itemDiv);
  });

  suggestionsContainer.classList.remove("hidden");
}

// Add the selected suggestion product to the shopping cart
function selectSuggestion(product, qtyMultiplier = 1) {
  const isWeight = product.sell_by === "weight" || product.sell_by === "volume";
  
  if (isWeight) {
    if (qtyMultiplier !== 1) {
      addToCart(product, qtyMultiplier);
    } else {
      openWeightModal(product);
    }
  } else {
    addToCart(product, qtyMultiplier);
  }

  // Clear input, hide dropdown
  productSearchInput.value = "";
  const suggestionsContainer = document.getElementById("productSearchSuggestions");
  if (suggestionsContainer) {
    suggestionsContainer.classList.add("hidden");
    suggestionsContainer.innerHTML = "";
  }
  searchSuggestionsList = [];
  highlightedSuggestionIndex = -1;
  filterProducts();
  productSearchInput.focus();
}

// Set active category and re-render grid
function changeCategory(cat) {
  activeCategory = cat;
  
  // Update UI tab styles
  const categories = ["all", "weigh", "own", "resell", "vacuum"];
  categories.forEach(c => {
    const btn = document.getElementById(`cat-${c}`);
    if (btn) {
      if (c === cat) {
        btn.className = "flex-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 text-slate-950 transition-all";
      } else {
        btn.className = "flex-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white transition-all";
      }
    }
  });

  filterProducts();
}

// Render filtered products in grid
function renderProducts() {
  productGridEl.innerHTML = "";

  if (filteredProducts.length === 0) {
    productGridEl.innerHTML = `
      <div class="col-span-full py-12 text-center text-slate-500 text-sm">
        <i class="fa-solid fa-box-open text-3xl mb-2 text-slate-600 block"></i>
        No products match criteria.
      </div>
    `;
    return;
  }

  filteredProducts.forEach(product => {
    const inCart = cart.find(item => item.id === product.id);
    const cartQty = inCart ? inCart.qty : 0;
    const remainingStock = product.stock_count - cartQty;
    const isOutOfStock = remainingStock <= 0;
    const isWeight = product.sell_by === "weight";
    const isVolume = product.sell_by === "volume";
    const stockLabel = isWeight ? `${remainingStock.toFixed(3)} kg` : (isVolume ? `${remainingStock.toFixed(3)} L` : `${remainingStock} left`);
    const priceSuffix = isWeight ? " / kg" : (isVolume ? " / L" : "");

    // Determine category display details
    let badgeText = "Retail";
    let badgeClass = "bg-blue-500/10 text-blue-400";
    if (product.type === "own") {
      badgeText = "Own Spices";
      badgeClass = "bg-emerald-500/10 text-emerald-400";
    } else if (product.type === "weigh") {
      badgeText = "Weighed Items";
      badgeClass = "bg-amber-500/10 text-amber-400 border border-amber-500/20";
    } else if (product.type === "vacuum") {
      badgeText = "Vacuum Pack";
      badgeClass = "bg-purple-500/10 text-purple-400";
    }

    const card = document.createElement("div");
    card.className = `grid-item-card bg-slate-900 border ${
      isOutOfStock ? "border-white/5 opacity-50 cursor-not-allowed" : "border-white/10 hover:border-emerald-500/30 cursor-pointer"
    } p-4 rounded-2xl relative overflow-hidden select-none flex flex-col justify-between h-40`;

    card.innerHTML = `
      <!-- Product Info -->
      <div>
        <div class="flex items-center justify-between gap-1 mb-1.5">
          <span class="text-[9px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded-md ${badgeClass}">
            ${badgeText}
          </span>
          <span class="text-[9px] text-slate-400 font-medium">Stock: ${stockLabel}</span>
        </div>
        <h3 class="font-semibold text-xs leading-tight text-white line-clamp-2">${product.name}</h3>
        <div class="text-[9px] text-slate-500 mt-1 font-mono">${product.barcode || ''}</div>
      </div>

      <!-- Price & Barcode -->
      <div class="mt-2 flex items-end justify-between">
        <div>
          <span class="text-xs text-slate-400 block font-light">Price</span>
          <span class="font-bold text-sm text-emerald-400">LKR ${product.sell_price.toFixed(2)}${priceSuffix}</span>
        </div>
        ${isOutOfStock ? 
          `<span class="text-[9px] bg-rose-500/20 text-rose-400 px-2 py-1 rounded-lg font-bold uppercase tracking-wider">Out of Stock</span>` : 
          ``
        }
      </div>
    `;

    if (!isOutOfStock) {
      card.addEventListener("click", () => {
        if (isWeight) {
          openWeightModal(product);
        } else {
          addToCart(product, 1);
        }
      });
    }
    productGridEl.appendChild(card);
  });
}

// Add product item to cart
function addToCart(product, customQty = 1) {
  const existingItem = cart.find(item => item.id === product.id);
  const isWeight = product.sell_by === "weight";

  // Safeguard: make sure customQty is valid
  if (isNaN(customQty) || customQty <= 0) {
    customQty = isWeight ? 0.100 : 1;
  }

  if (existingItem) {
    const newQty = existingItem.qty + customQty;
    existingItem.qty = parseFloat(newQty.toFixed(3));
  } else {
    cart.push({
      id: product.id,
      name: product.name,
      sell_price: product.sell_price,
      buy_price: product.buy_price,
      type: product.type,
      sell_by: product.sell_by || "unit",
      qty: parseFloat(customQty.toFixed(3)),
      stock_count: product.stock_count,
      discount: 0
    });
  }

  updateCart();
  renderProducts(); // Refresh stock displays
}

// Adjust discount amount for single product item in cart
function adjustDiscount(productId, discountVal) {
  const item = cart.find(i => i.id === productId);
  if (!item) return;
  const discountAmount = parseFloat(discountVal) || 0;

  // Safeguard: discount cannot exceed item total price
  const grossItemTotal = item.sell_price * item.qty;
  if (discountAmount < 0) {
    alert("Discount cannot be negative.");
    item.discount = 0;
  } else if (discountAmount > grossItemTotal) {
    alert("Discount cannot exceed the total item cost!");
    item.discount = 0;
  } else {
    item.discount = parseFloat(discountAmount.toFixed(2));
  }
  updateCart();
}

// Trigger full-bill discount recalculation
function applyCartDiscount() {
  updateCart();
}

// Update cart lists and summaries
function updateCart() {
  // Update mobile cart badge
  if (typeof updateMobCartBadge === "function") updateMobCartBadge(cart.length);

  if (cart.length === 0) {
    cartListEl.innerHTML = "";
    emptyCartStateEl.classList.remove("hidden");
    summarySubtotalEl.textContent = "LKR 0.00";
    if (document.getElementById("summaryDiscount")) {
      document.getElementById("summaryDiscount").textContent = "- LKR 0.00";
    }
    const cartDiscField = document.getElementById("cartDiscountVal");
    if (cartDiscField) cartDiscField.value = "";
    summaryTotalEl.textContent = "LKR 0.00";
    checkoutBtnEl.disabled = true;
    checkoutBtnEl.className = "w-full bg-slate-800 border border-white/5 text-slate-500 cursor-not-allowed font-bold py-4 rounded-2xl transition-all";
    return;
  }

  emptyCartStateEl.classList.add("hidden");
  cartListEl.innerHTML = "";

  let grossSubtotal = 0;
  let totalItemDiscounts = 0;

  cart.forEach(item => {
    const itemGrossTotal = item.sell_price * item.qty;
    const itemNetTotal = itemGrossTotal - (item.discount || 0);
    grossSubtotal += itemGrossTotal;
    totalItemDiscounts += (item.discount || 0);
    const isWeight = item.sell_by === "weight";
    const isVolume = item.sell_by === "volume";
    
    // Formatting
    const qtyDisplay = isWeight ? `${item.qty.toFixed(3)} kg` : (isVolume ? `${item.qty.toFixed(3)} L` : `${item.qty} pcs`);
    const unitPriceDisplay = isWeight ? `LKR ${item.sell_price.toFixed(2)} / kg` : (isVolume ? `LKR ${item.sell_price.toFixed(2)} / L` : `LKR ${item.sell_price.toFixed(2)} each`);

    const cartItem = document.createElement("div");
    cartItem.className = "flex items-center justify-between bg-slate-900 border border-white/5 rounded-2xl p-3 gap-3";
    cartItem.innerHTML = `
      <div class="flex-1 min-w-0">
        <h4 class="font-semibold text-xs leading-snug text-white truncate">${item.name}</h4>
        <div class="flex flex-col gap-0.5 mt-0.5">
          <span class="text-[10px] text-slate-400">${unitPriceDisplay}</span>
          <div class="flex items-center gap-1.5 mt-1 text-[10px]">
            <span class="text-slate-500">Disc (LKR):</span>
            <input type="number" min="0" step="any" value="${item.discount || ''}" placeholder="0" onchange="adjustDiscount(${item.id}, this.value)" class="w-16 bg-slate-950 border border-white/10 rounded px-1.5 py-0.5 text-slate-200 focus:outline-none focus:border-emerald-500 text-[10px]">
          </div>
        </div>
      </div>

      <!-- Qty Increments -->
      <div class="flex items-center bg-slate-950 rounded-xl border border-white/5 p-1">
        <button onclick="adjustQty(${item.id}, -1)" class="w-6 h-6 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 flex items-center justify-center transition-all">
          <i class="fa-solid fa-minus text-[10px]"></i>
        </button>
        <span class="text-xs font-semibold px-2 text-white min-w-[50px] text-center">${qtyDisplay}</span>
        <button onclick="adjustQty(${item.id}, 1)" class="w-6 h-6 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 flex items-center justify-center transition-all">
          <i class="fa-solid fa-plus text-[10px]"></i>
        </button>
      </div>

      <!-- Subtotal & Remove -->
      <div class="text-right flex items-center gap-3">
        <div>
          <span class="font-semibold text-xs text-white block">LKR ${itemNetTotal.toFixed(2)}</span>
          ${item.discount > 0 ? `<span class="text-[9px] text-rose-400 line-through">LKR ${itemGrossTotal.toFixed(2)}</span>` : ""}
        </div>
        <button onclick="removeFromCart(${item.id})" class="text-slate-500 hover:text-rose-400 p-1 transition-colors">
          <i class="fa-solid fa-trash-can text-xs"></i>
        </button>
      </div>
    `;
    cartListEl.appendChild(cartItem);
  });

  // Calculate cart-wide discount
  const cartDiscValEl = document.getElementById("cartDiscountVal");
  const cartDiscTypeEl = document.getElementById("cartDiscountType");
  const cartDiscVal = parseFloat(cartDiscValEl.value) || 0;
  const cartDiscType = cartDiscTypeEl.value;

  let cartDiscountAmount = 0;
  const subtotalAfterItemDiscounts = grossSubtotal - totalItemDiscounts;

  if (cartDiscVal < 0) {
    alert("Cart discount cannot be negative.");
    cartDiscValEl.value = "";
  } else if (cartDiscType === "percent") {
    if (cartDiscVal > 100) {
      alert("Percentage discount cannot exceed 100%!");
      cartDiscValEl.value = "";
    } else {
      cartDiscountAmount = subtotalAfterItemDiscounts * (cartDiscVal / 100);
    }
  } else {
    // Flat LKR
    if (cartDiscVal > subtotalAfterItemDiscounts) {
      alert("Flat discount cannot exceed the subtotal!");
      cartDiscValEl.value = "";
    } else {
      cartDiscountAmount = cartDiscVal;
    }
  }

  const finalTotalDiscount = totalItemDiscounts + cartDiscountAmount;
  const netTotal = grossSubtotal - finalTotalDiscount;

  summarySubtotalEl.textContent = `LKR ${grossSubtotal.toFixed(2)}`;
  if (document.getElementById("summaryDiscount")) {
    document.getElementById("summaryDiscount").textContent = `- LKR ${totalItemDiscounts.toFixed(2)}`;
  }
  summaryTotalEl.textContent = `LKR ${netTotal.toFixed(2)}`;

  // Enable checkout
  checkoutBtnEl.disabled = false;
  checkoutBtnEl.className = "w-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold py-4 rounded-2xl transition-all shadow-[0_4px_20px_-5px_rgba(16,185,129,0.3)] hover:shadow-[0_8px_30px_-5px_rgba(16,185,129,0.5)]";
}

// Increment/Decrement quantity controls in cart
function adjustQty(productId, change) {
  const item = cart.find(i => i.id === productId);
  if (!item) return;

  const isWeight = item.sell_by === "weight";
  
  // If weight based, adjust by 100g (0.100 kg), else by 1 unit
  const step = isWeight ? 0.100 : 1;
  const newQty = item.qty + (change * step);

  if (newQty <= 0) {
    removeFromCart(productId);
  } else if (newQty <= item.stock_count) {
    // Avoid float precision issues
    item.qty = parseFloat(newQty.toFixed(3));
    updateCart();
    renderProducts();
  } else {
    alert("Cannot add more. Reached maximum available stock limit!");
  }
}

// Remove single product item from cart
function removeFromCart(productId) {
  cart = cart.filter(i => i.id !== productId);
  updateCart();
  renderProducts();
}

// Clear entire shopping cart contents
function clearCart() {
  if (cart.length > 0 && confirm("Are you sure you want to clear the current cart?")) {
    cart = [];
    updateCart();
    renderProducts();
  }
}

// Handle billing checkout transaction
let checkoutTotals = {
  grossSubtotal: 0,
  totalItemDiscounts: 0,
  totalProfit: 0,
  cartDiscountAmount: 0,
  finalTotalDiscount: 0,
  totalAmount: 0,
  costTotal: 0
};

// Handle billing checkout transaction - step 1: Open details modal
async function processCheckout() {
  if (cart.length === 0 || isProcessingCheckout) return;
  
  // Calculate standard stats (Cash / Credit default)
  let grossSubtotal = 0;
  let totalItemDiscounts = 0;
  let totalProfit = 0;
  let costTotal = 0;

  cart.forEach(item => {
    grossSubtotal += item.sell_price * item.qty;
    totalItemDiscounts += (item.discount || 0);
    totalProfit += ((item.sell_price - item.buy_price) * item.qty) - (item.discount || 0);
    costTotal += item.buy_price * item.qty;
  });

  const cartDiscValEl = document.getElementById("cartDiscountVal");
  const cartDiscTypeEl = document.getElementById("cartDiscountType");
  const cartDiscVal = parseFloat(cartDiscValEl.value) || 0;
  const cartDiscType = cartDiscTypeEl.value;

  let cartDiscountAmount = 0;
  const subtotalAfterItemDiscounts = grossSubtotal - totalItemDiscounts;

  if (cartDiscVal > 0) {
    if (cartDiscType === "percent") {
      cartDiscountAmount = subtotalAfterItemDiscounts * (cartDiscVal / 100);
    } else {
      cartDiscountAmount = cartDiscVal;
    }
  }

  // Round values
  cartDiscountAmount = parseFloat(cartDiscountAmount.toFixed(2));
  const finalTotalDiscount = parseFloat((totalItemDiscounts + cartDiscountAmount).toFixed(2));
  const totalAmount = parseFloat((grossSubtotal - finalTotalDiscount).toFixed(2));
  totalProfit = parseFloat((totalProfit - cartDiscountAmount).toFixed(2));

  // Store totals in a global variable to access on submit
  checkoutTotals = {
    grossSubtotal,
    totalItemDiscounts,
    totalProfit,
    cartDiscountAmount,
    finalTotalDiscount,
    totalAmount,
    costTotal: parseFloat(costTotal.toFixed(2))
  };

  // Reset fields in details modal
  document.getElementById("checkoutPaymentType").value = "cash";
  document.getElementById("customerName").value = "";
  document.getElementById("customerPhone").value = "";
  document.getElementById("creditCustomerSection").classList.add("hidden");
  document.getElementById("drawingsNoticeSection").classList.add("hidden");

  // Reset Cash Tendered calculator
  document.getElementById("cashTenderedInput").value = "";
  document.getElementById("checkoutChangeDisplay").textContent = "LKR 0.00";
  document.getElementById("cashTenderedSection").classList.remove("hidden");

  // Display standard total
  document.getElementById("checkoutModalTotalAmount").textContent = `LKR ${totalAmount.toFixed(2)}`;

  // Show checkout details modal
  document.getElementById("checkoutDetailsModal").classList.remove("hidden");

  // Auto focus the cash tendered input to allow instant typing and rapid F3 -> cash amount -> Enter checkout
  setTimeout(() => {
    const cashInput = document.getElementById("cashTenderedInput");
    if (cashInput) {
      cashInput.focus();
    }
  }, 100);
}

// Toggle fields based on payment method selection
function toggleCheckoutPaymentFields() {
  const paymentType = document.getElementById("checkoutPaymentType").value;
  const creditSection = document.getElementById("creditCustomerSection");
  const drawingsNotice = document.getElementById("drawingsNoticeSection");
  const cashTenderedSection = document.getElementById("cashTenderedSection");
  const totalAmountDisplay = document.getElementById("checkoutModalTotalAmount");

  if (paymentType === "credit") {
    creditSection.classList.remove("hidden");
    drawingsNotice.classList.add("hidden");
    cashTenderedSection.classList.add("hidden");
    totalAmountDisplay.textContent = `LKR ${checkoutTotals.totalAmount.toFixed(2)}`;
    document.getElementById("customerName").required = true;
    
    // Auto focus customer name for keyboard entry
    setTimeout(() => {
      document.getElementById("customerName").focus();
    }, 100);
  } else if (paymentType === "drawings") {
    creditSection.classList.add("hidden");
    drawingsNotice.classList.remove("hidden");
    cashTenderedSection.classList.add("hidden");
    totalAmountDisplay.textContent = `LKR ${checkoutTotals.costTotal.toFixed(2)} (Billed at cost)`;
    document.getElementById("customerName").required = false;
  } else {
    // Cash
    creditSection.classList.add("hidden");
    drawingsNotice.classList.add("hidden");
    cashTenderedSection.classList.remove("hidden");
    totalAmountDisplay.textContent = `LKR ${checkoutTotals.totalAmount.toFixed(2)}`;
    document.getElementById("customerName").required = false;
    
    // Auto focus the cash tendered input when toggled to Cash
    setTimeout(() => {
      document.getElementById("cashTenderedInput").focus();
    }, 100);
  }
}

// Close checkout details modal
function closeCheckoutDetailsModal() {
  document.getElementById("checkoutDetailsModal").classList.add("hidden");
}

// Step 2: Confirm details and save transaction
async function submitCheckout(event) {
  event.preventDefault();
  if (isProcessingCheckout) return;

  const paymentType = document.getElementById("checkoutPaymentType").value;
  let customerName = "";
  let customerPhone = "";

  if (paymentType === "credit") {
    customerName = document.getElementById("customerName").value.trim();
    customerPhone = document.getElementById("customerPhone").value.trim();
    if (!customerName) {
      alert("පාරිභෝගිකයාගේ නම ඇතුළත් කිරීම අනිවාර්ය වේ. (Customer name is required for credit transactions!)");
      return;
    }
  }

  // Close details modal
  closeCheckoutDetailsModal();
  isProcessingCheckout = true;

  try {
    let finalTotal = checkoutTotals.totalAmount;
    let finalProfit = checkoutTotals.totalProfit;

    // Drawings adjustment: Billed at cost, net profit contribution is negative cost
    if (paymentType === "drawings") {
      finalTotal = checkoutTotals.costTotal;
      finalProfit = -checkoutTotals.costTotal; // Profit is negative cost
    }

    const receiptNo = `DW-${currentBranchId}-${Date.now().toString().slice(-6)}`;
    const dateTimeStr = new Date().toISOString();

    // Start database transaction
    await db.transaction("rw", [db.products, db.sales, db.sale_items], async () => {
      // 1. Deduct stock levels in products
      for (const item of cart) {
        const product = await db.products.get(item.id);
        if (product.stock_count < item.qty) {
          throw new Error(`Insufficient stock for product: ${product.name}`);
        }
        await db.products.update(item.id, {
          stock_count: parseFloat((product.stock_count - item.qty).toFixed(3)),
          is_synced: false
        });
      }

      // 2. Log sale transaction record
      const currentCashier = localStorage.getItem(CONFIG.CURRENT_CASHIER_KEY) || "Unknown Cashier";
      const saleRecord = {
        receipt_no: receiptNo,
        branch_id: currentBranchId,
        total_amount: finalTotal,
        profit: finalProfit,
        cashier_name: currentCashier,
        date_time: dateTimeStr,
        payment_type: paymentType,
        customer_name: customerName || null,
        customer_phone: customerPhone || null,
        is_synced: false
      };

      if (paymentType === "cash") {
        const cashTenderedVal = parseFloat(document.getElementById("cashTenderedInput").value) || finalTotal;
        const changeDueVal = Math.max(0, cashTenderedVal - finalTotal);
        saleRecord.cash_tendered = cashTenderedVal;
        saleRecord.change_due = changeDueVal;
      }

      const saleId = await db.sales.add(saleRecord);

      // 3. Log individual transaction sale items
      for (const item of cart) {
        // Under drawings, sale item subtotal is cost
        const itemSubtotal = (paymentType === "drawings") 
          ? (item.buy_price * item.qty) 
          : (item.sell_price * item.qty) - (item.discount || 0);

        await db.sale_items.add({
          sale_id: saleId,
          product_id: item.id,
          qty: item.qty,
          unit_price: (paymentType === "drawings") ? item.buy_price : item.sell_price,
          sub_total: itemSubtotal,
          is_synced: false
        });
      }
    });

    // Reconstruct receipt printing logic
    const customTitle = localStorage.getItem("dhanawijaya_receipt_title") || "ධනවිජය කුළුබඩු";
    const customAddress = localStorage.getItem("dhanawijaya_receipt_subtitle") || "ලිපිනය : ගුවන්තොටුපල පාර, නයිවල";
    const customPhone = localStorage.getItem("dhanawijaya_receipt_phone") || "0776319746";
    const defaultFooter = `ස්තූතියි!\nනැවතත් පැමිණෙන්න.\n\nThank You!\nVisit Us Again.`;
    const customFooter = localStorage.getItem("dhanawijaya_receipt_footer") || defaultFooter;

    document.getElementById("receiptTitle").textContent = customTitle;
    document.getElementById("receiptBranchName").textContent = customAddress;
    
    const phoneDisplayEl = document.getElementById("receiptPhoneDisplay");
    if (customPhone) {
      phoneDisplayEl.textContent = `දුරකථන : ${customPhone}`;
      phoneDisplayEl.classList.remove("hidden");
    } else {
      phoneDisplayEl.classList.add("hidden");
    }

    // Split Date and Time
    const dateObj = new Date(dateTimeStr);
    const formattedDate = dateObj.toLocaleDateString('en-GB');
    const formattedTime = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

    document.getElementById("receiptDateTimeCombo").textContent = `දිනය/Date: ${formattedDate} ${formattedTime}`;
    document.getElementById("receiptNo").textContent = receiptNo;
    const currentCashier = localStorage.getItem(CONFIG.CURRENT_CASHIER_KEY) || "Unknown Cashier";
    document.getElementById("receiptCashier").textContent = currentCashier;
    document.getElementById("receiptTotalAmount").textContent = `Rs. ${finalTotal.toFixed(2)}`;

    // Set Payment Method Text
    let paymentText = "මුදල් (Cash)";
    if (paymentType === "credit") paymentText = "ණය (Credit)";
    if (paymentType === "drawings") paymentText = "පරිභෝජන (Drawings)";
    document.getElementById("receiptPaymentMethodCombo").textContent = paymentText;

    // Toggle customer details combo
    const customerCombo = document.getElementById("receiptCustomerInfoCombo");
    if (paymentType === "credit" && customerName) {
      document.getElementById("receiptCustomerName").textContent = customerName;
      document.getElementById("receiptCustomerPhone").textContent = customerPhone || "N/A";
      customerCombo.classList.remove("hidden");
    } else {
      customerCombo.classList.add("hidden");
    }

    // Populate cash details row
    const cashDetailsRow = document.getElementById("receiptCashDetailsRow");
    if (paymentType === "cash") {
      const cashTenderedVal = parseFloat(document.getElementById("cashTenderedInput").value) || finalTotal;
      const changeDueVal = Math.max(0, cashTenderedVal - finalTotal);
      
      document.getElementById("receiptCashTendered").textContent = `Rs. ${cashTenderedVal.toFixed(2)}`;
      document.getElementById("receiptChangeBalance").textContent = `Rs. ${changeDueVal.toFixed(2)}`;
      cashDetailsRow.classList.remove("hidden");
    } else {
      cashDetailsRow.classList.add("hidden");
    }

    const receiptItemsContainer = document.getElementById("receiptItemsContainer");
    receiptItemsContainer.innerHTML = "";

    cart.forEach(item => {
      const isWeight = item.sell_by === "weight";
      const isVolume = item.sell_by === "volume";
      const receiptQtyDisplay = isWeight ? `${item.qty.toFixed(3)} kg` : (isVolume ? `${item.qty.toFixed(3)} L` : `${item.qty} pcs`);
      
      const itemUnitPrice = (paymentType === "drawings") ? item.buy_price : item.sell_price;
      const itemGrossTotal = itemUnitPrice * item.qty;
      
      const row = document.createElement("div");
      row.className = "flex flex-col text-slate-800 leading-snug text-xs my-1 item-row";
      
      let discountRowText = "";
      // Drawings has no discount
      if (paymentType !== "drawings" && item.discount > 0) {
        discountRowText = `
          <div class="grid grid-cols-12 text-[10px] text-rose-600 font-mono pl-2">
            <span class="col-span-9">- වට්ටම (Discount)</span>
            <span class="col-span-3 text-right">- Rs. ${item.discount.toFixed(2)}</span>
          </div>
        `;
      }

      row.innerHTML = `
        <div class="grid grid-cols-12 gap-0.5 text-slate-900 leading-normal text-xs font-medium">
          <span class="col-span-5 truncate">${item.name}</span>
          <span class="col-span-2 text-center font-mono">${receiptQtyDisplay}</span>
          <span class="col-span-2 text-right font-mono">${itemUnitPrice.toFixed(2)}</span>
          <span class="col-span-3 text-right font-bold font-mono">Rs. ${itemGrossTotal.toFixed(2)}</span>
        </div>
        ${discountRowText}
      `;
      receiptItemsContainer.appendChild(row);
    });

    // Populate separate discount rows
    const itemDiscountRowEl = document.getElementById("receiptItemDiscountRow");
    const itemDiscountAmountEl = document.getElementById("receiptItemDiscountAmount");
    if (paymentType !== "drawings" && checkoutTotals.totalItemDiscounts > 0) {
      itemDiscountAmountEl.textContent = `- Rs. ${checkoutTotals.totalItemDiscounts.toFixed(2)}`;
      itemDiscountRowEl.classList.remove("hidden");
    } else {
      itemDiscountRowEl.classList.add("hidden");
    }

    const cartDiscountRowEl = document.getElementById("receiptCartDiscountRow");
    const cartDiscountAmountEl = document.getElementById("receiptCartDiscountAmount");
    if (paymentType !== "drawings" && checkoutTotals.cartDiscountAmount > 0) {
      cartDiscountAmountEl.textContent = `- Rs. ${checkoutTotals.cartDiscountAmount.toFixed(2)}`;
      cartDiscountRowEl.classList.remove("hidden");
    } else {
      cartDiscountRowEl.classList.add("hidden");
    }

    const totalDiscountRowEl = document.getElementById("receiptDiscountRow");
    const totalDiscountAmountEl = document.getElementById("receiptDiscountAmount");
    if (paymentType !== "drawings" && checkoutTotals.finalTotalDiscount > 0) {
      totalDiscountAmountEl.textContent = `- Rs. ${checkoutTotals.finalTotalDiscount.toFixed(2)}`;
      totalDiscountRowEl.classList.remove("hidden");
    } else {
      totalDiscountRowEl.classList.add("hidden");
    }

    document.getElementById("receiptFooterMessage").textContent = customFooter;

    // Display receipt print modal
    document.getElementById("receiptModal").classList.remove("hidden");

    // Automatically trigger printing
    window.print();

    // Close the receipt modal
    closeReceiptModal();

    // Clear cart and reload updated product catalog
    cart = [];
    updateCart();
    await loadProducts();

    // Trigger background cloud sync
    updateSyncBadge();
    if (navigator.onLine && typeof syncLocalDataToCloud === "function") {
      syncLocalDataToCloud();
    }

    // Real-time Google Sheets Sync
    syncSaleToGoogleSheets({
      receipt_no: receiptNo,
      date_time: new Date().toLocaleString(),
      cashier_name: localStorage.getItem(CONFIG.CURRENT_CASHIER_KEY) || "Unknown",
      branch_name: localStorage.getItem(CONFIG.CURRENT_BRANCH_NAME_KEY) || "Main Branch",
      payment_type: paymentType,
      customer_name: customerName || "-",
      total_amount: finalTotal,
      profit: finalProfit,
      items_summary: cart.map(i => `${i.name} x${i.qty}`).join(", ")
    });

  } catch (error) {
    alert("Checkout failed: " + error.message);
    console.error(error);
  } finally {
    isProcessingCheckout = false;
  }
}

// Print invoice logic
function printReceipt() {
  window.print();
}

// Close receipt modal dialog
function closeReceiptModal() {
  document.getElementById("receiptModal").classList.add("hidden");
  productSearchInput.focus(); // Re-focus search bar for next scanner activity
}

// Log out active branch
function logoutBranch() {
  if (confirm("Are you sure you want to log out of this branch POS session?")) {
    localStorage.removeItem(CONFIG.CURRENT_BRANCH_KEY);
    localStorage.removeItem(CONFIG.CURRENT_BRANCH_NAME_KEY);
    window.location.href = "index.html";
  }
}

// Update local sync badge counter
async function updateSyncBadge() {
  const syncBadge = document.getElementById("unsyncedCountBadge");
  try {
    const unsyncedSales = await db.sales.where("is_synced").equals(0).count();
    const unsyncedSalesBool = await db.sales.where("is_synced").equals(false).count();
    const unsyncedCount = unsyncedSales + unsyncedSalesBool;

    if (unsyncedCount > 0) {
      syncBadge.textContent = unsyncedCount;
      syncBadge.classList.remove("hidden");
    } else {
      syncBadge.classList.add("hidden");
    }
  } catch (error) {
    console.error("Error updating sync count badge:", error);
  }
}

// Trigger manual cloud syncing
async function triggerManualSync() {
  const syncIcon = document.querySelector("#manualSyncBtn i");
  syncIcon.classList.add("fa-spin");
  
  if (!navigator.onLine) {
    alert("Cannot sync: Internet connection is currently offline.");
    syncIcon.classList.remove("fa-spin");
    return;
  }

  if (typeof syncLocalDataToCloud === "function") {
    try {
      await syncLocalDataToCloud();
      alert("Data cloud synchronization completed successfully!");
    } catch (e) {
      alert("Synchronization failed: " + e.message);
    }
  } else {
    alert("Synchronization module is currently not loaded.");
  }
  
  syncIcon.classList.remove("fa-spin");
  updateSyncBadge();
}

// Open Receipt Settings Modal
function openReceiptSettingsModal() {
  document.getElementById("receiptConfTitle").value = localStorage.getItem("dhanawijaya_receipt_title") || "ධනවිජය කුළුබඩු";
  document.getElementById("receiptConfAddress").value = localStorage.getItem("dhanawijaya_receipt_subtitle") || "ලිපිනය : ගුවන්තොටුපල පාර, නයිවල";
  document.getElementById("receiptConfPhone").value = localStorage.getItem("dhanawijaya_receipt_phone") || "0776319746";
  document.getElementById("receiptConfFooter").value = localStorage.getItem("dhanawijaya_receipt_footer") || "ස්තූතියි!\nනැවතත් පැමිණෙන්න.\n\nThank You!\nVisit Us Again.";
  document.getElementById("receiptSettingsModal").classList.remove("hidden");
}

// Close Receipt Settings Modal
function closeReceiptSettingsModal() {
  document.getElementById("receiptSettingsModal").classList.add("hidden");
}

// Save Receipt Settings Form
function saveReceiptSettings(event) {
  event.preventDefault();
  const title = document.getElementById("receiptConfTitle").value.trim();
  const address = document.getElementById("receiptConfAddress").value.trim();
  const phone = document.getElementById("receiptConfPhone").value.trim();
  const footer = document.getElementById("receiptConfFooter").value.trim();

  localStorage.setItem("dhanawijaya_receipt_title", title);
  localStorage.setItem("dhanawijaya_receipt_subtitle", address);
  localStorage.setItem("dhanawijaya_receipt_phone", phone);
  localStorage.setItem("dhanawijaya_receipt_footer", footer);

  closeReceiptSettingsModal();
  alert("Receipt Template settings saved successfully!");
}

let activeWeightModalProduct = null;

// Parse weight input supporting both kg/g and l/ml (e.g. "10g", "250ml", "1.5kg", "0.250", "1b", "hb")
function parseWeightInput(value) {
  const cleanVal = String(value || "").toLowerCase().trim();
  if (!cleanVal) return 0;

  // Volume-specific shortcuts (Bottle = 750ml = 0.750L)
  if (activeWeightModalProduct && activeWeightModalProduct.sell_by === "volume") {
    if (cleanVal === "q" || cleanVal === "qb" || cleanVal === "1/4" || cleanVal === "quarter") {
      return 0.1875; // 187.5 ml
    }
    if (cleanVal === "h" || cleanVal === "hb" || cleanVal === "1/2" || cleanVal === "half") {
      return 0.375; // 375 ml
    }
    if (cleanVal === "b" || cleanVal === "bottle") {
      return 0.750; // 750 ml
    }
    // Match patterns like "2b", "1.5b", "2 bottle"
    const bottleMatch = cleanVal.match(/^([\d\.]+)\s*(b|bottle|bottles)$/);
    if (bottleMatch) {
      const num = parseFloat(bottleMatch[1]);
      return isNaN(num) ? 0 : num * 0.750;
    }
  }

  // Check if ends with 'g' (but not 'kg') or 'ml'
  if ((cleanVal.endsWith("g") && !cleanVal.endsWith("kg")) || cleanVal.endsWith("ml")) {
    const stripChars = cleanVal.endsWith("ml") ? 2 : 1;
    const num = parseFloat(cleanVal.slice(0, -stripChars).trim());
    return isNaN(num) ? 0 : num / 1000; // grams to kg OR ml to L
  }

  // Check if ends with 'kg' or 'l'
  if (cleanVal.endsWith("kg") || cleanVal.endsWith("l")) {
    const stripChars = cleanVal.endsWith("kg") ? 2 : 1;
    const num = parseFloat(cleanVal.slice(0, -stripChars).trim());
    return isNaN(num) ? 0 : num;
  }

  // Treat as raw kg / L
  const num = parseFloat(cleanVal);
  return isNaN(num) ? 0 : num;
}

// Open Amount Entry Modal for weighed or volume products
function openWeightModal(product) {
  activeWeightModalProduct = product;
  document.getElementById("weightModalProductId").value = product.id;
  document.getElementById("weightModalProductLabel").textContent = product.name;
  document.getElementById("weightModalProductPrice").textContent = `LKR ${product.sell_price.toFixed(2)}`;
  
  const isVol = product.sell_by === "volume";
  const weightInput = document.getElementById("weightModalInput");
  weightInput.placeholder = isVol ? "e.g. 1b, hb, qb, 500ml, 1.5L" : "e.g. 250g or 0.250";
  weightInput.value = "";
  document.getElementById("weightModalCalculatedPrice").textContent = "LKR 0.00";
  
  document.getElementById("weightModal").classList.remove("hidden");
  
  // Quick focus delay so browser renders modal layout first
  setTimeout(() => {
    weightInput.focus();
  }, 100);
}

// Close Weight Entry Modal
function closeWeightModal() {
  document.getElementById("weightModal").classList.add("hidden");
  activeWeightModalProduct = null;
  productSearchInput.focus(); // Return focus to search bar
}

// Calculate price dynamically in entry modal
function calculateWeightModalPrice() {
  if (!activeWeightModalProduct) return;
  const rawValue = document.getElementById("weightModalInput").value;
  const amount = parseWeightInput(rawValue);
  const calculatedPrice = amount * activeWeightModalProduct.sell_price;
  
  const isVol = activeWeightModalProduct.sell_by === "volume";
  const unit = isVol ? "L" : "kg";
  
  // Format the helper text to show parsed amount (e.g. "0.010 kg") so they know it parsed correctly!
  const parsedAmountDisplay = amount > 0 ? `(${amount.toFixed(3)} ${unit})` : "";
  document.getElementById("weightModalCalculatedPrice").textContent = `LKR ${calculatedPrice.toFixed(2)} ${parsedAmountDisplay}`;
}

// Save amount entry and add to cart
function saveWeightEntry(event) {
  event.preventDefault();
  if (!activeWeightModalProduct) return;

  const rawValue = document.getElementById("weightModalInput").value;
  const amount = parseWeightInput(rawValue);
  const isVol = activeWeightModalProduct.sell_by === "volume";
  const unit = isVol ? "L" : "kg";
  
  if (amount <= 0) {
    alert(`Please enter a valid amount (e.g. ${isVol ? '500ml, 1.5' : '0.250, 100g'}).`);
    return;
  }

  // Stock check limit
  const inCart = cart.find(item => item.id === activeWeightModalProduct.id);
  const cartQty = inCart ? inCart.qty : 0;
  const totalNeeded = cartQty + amount;

  if (totalNeeded <= activeWeightModalProduct.stock_count) {
    addToCart(activeWeightModalProduct, amount);
    closeWeightModal();
  } else {
    alert(`Cannot add. Requested amount (${totalNeeded.toFixed(3)} ${unit}) exceeds available stock (${activeWeightModalProduct.stock_count.toFixed(3)} ${unit})!`);
  }
}

// Resume a specific sale by its ID (clears cart, restores stock, deletes sale record, populates cart)
async function resumeSaleById(saleId) {
  if (cart.length > 0) {
    if (!confirm("ඔබේ Cart එකේ දැනටමත් බඩු තිබේ. පෙර බිල ලබා ගත්තොත් මේ බඩු ඉවත් වේ. ඉදිරියට යන්නද? (Cart is not empty. Resuming will clear the current cart. Proceed?)")) {
      return;
    }
  }

  try {
    const sale = await db.sales.get(saleId);
    if (!sale) {
      alert("බිල්පත සොයා ගැනීමට නොහැකි විය. (Bill not found.)");
      return;
    }

    const confirmMessage = `බිල (${sale.receipt_no}) නැවත සංස්කරණය කිරීමට අවශ්‍යද?\n\n` +
      `මෙමඟින් එම බිල අවලංගු කර, එහි අඩංගු භාණ්ඩ සහ වට්ටම් නැවත Cart එකට එකතු කරනු ඇත. ` +
      `එවිට ඔබට අමතක වූ භාණ්ඩ එකතු කර අලුත් බිලක් නිකුත් කළ හැක.`;
    
    if (!confirm(confirmMessage)) return;

    // Fetch all items in that sale
    const saleItems = await db.sale_items.where("sale_id").equals(sale.id).toArray();
    
    // Clear active cart
    cart = [];

    // Reconstruct cart and restore stock level for each item
    await db.transaction("rw", [db.products, db.sales, db.sale_items], async () => {
      let sumSubtotals = 0;

      for (const item of saleItems) {
        const product = await db.products.get(item.product_id);
        if (!product) continue;

        // Restore stock
        const restoredStock = parseFloat((product.stock_count + item.qty).toFixed(3));
        await db.products.update(product.id, {
          stock_count: restoredStock,
          is_synced: false
        });

        // Reconstruct item discount
        const grossItemTotal = item.unit_price * item.qty;
        const itemDiscount = parseFloat(Math.max(0, grossItemTotal - item.sub_total).toFixed(2));
        sumSubtotals += item.sub_total;

        cart.push({
          id: product.id,
          name: product.name,
          sell_price: item.unit_price,
          buy_price: product.buy_price,
          type: product.type,
          sell_by: product.sell_by || "unit",
          qty: item.qty,
          stock_count: restoredStock,
          discount: itemDiscount
        });
      }

      // Reconstruct cart discount
      const cartDiscount = parseFloat(Math.max(0, sumSubtotals - sale.total_amount).toFixed(2));
      
      const cartDiscValEl = document.getElementById("cartDiscountVal");
      const cartDiscTypeEl = document.getElementById("cartDiscountType");
      
      if (cartDiscount > 0) {
        cartDiscValEl.value = cartDiscount;
        cartDiscTypeEl.value = "flat";
      } else {
        cartDiscValEl.value = "";
        cartDiscTypeEl.value = "flat";
      }

      // Delete the resumed sale and its sale items from local database
      await db.sale_items.where("sale_id").equals(sale.id).delete();
      await db.sales.delete(sale.id);
      
      // Delete from Supabase if connected and client is initialized
      if (typeof supabaseClient !== "undefined" && supabaseClient && navigator.onLine) {
        try {
          await supabaseClient.from("sale_items").delete().eq("sale_id", sale.id);
          await supabaseClient.from("sales").delete().eq("id", sale.id);
          console.log("[Sync Engine] Resumed sale deleted from Supabase.");
        } catch (supabaseErr) {
          console.warn("Failed to delete resumed sale from Supabase:", supabaseErr);
        }
      }
    });

    // Update POS UI
    updateCart();
    await loadProducts(); // Reload grid stock counts

    // Visual feedback for cashier
    alert(`බිල (#${sale.receipt_no}) සාර්ථකව Cart එකට ඇතුළත් කරන ලදී. අමතක වූ භාණ්ඩය එකතු කර නැවත Checkout කරන්න.`);
    
    // Close search modal if open
    closeSearchBillsModal();

    // Trigger background cloud sync
    updateSyncBadge();
    if (navigator.onLine && typeof syncLocalDataToCloud === "function") {
      syncLocalDataToCloud();
    }

  } catch (error) {
    alert("Error resuming sale: " + error.message);
    console.error(error);
  }
}

// Resume the last completed sale to add forgotten items
async function resumeLastSale() {
  try {
    const lastSale = await db.sales.orderBy("id").last();
    if (!lastSale) {
      alert("සංස්කරණය කිරීමට පෙර බිල්පත් කිසිවක් හමු නොවීය. (No previous bills found to edit.)");
      return;
    }
    await resumeSaleById(lastSale.id);
  } catch (error) {
    alert("Error finding last sale: " + error.message);
  }
}

// Reprint a past invoice
async function reprintSaleById(saleId) {
  try {
    const sale = await db.sales.get(saleId);
    if (!sale) {
      alert("බිල්පත සොයා ගැනීමට නොහැකි විය. (Bill not found.)");
      return;
    }

    const saleItems = await db.sale_items.where("sale_id").equals(sale.id).toArray();
    
    // Load config settings
    const customTitle = localStorage.getItem("dhanawijaya_receipt_title") || "ධනවිජය කුළුබඩු";
    const customAddress = localStorage.getItem("dhanawijaya_receipt_subtitle") || "ලිපිනය : ගුවන්තොටුපල පාර, නයිවල";
    const customPhone = localStorage.getItem("dhanawijaya_receipt_phone") || "0776319746";
    const defaultFooter = `ස්තූතියි!\nනැවතත් පැමිණෙන්න.\n\nThank You!\nVisit Us Again.`;
    const customFooter = localStorage.getItem("dhanawijaya_receipt_footer") || defaultFooter;

    document.getElementById("receiptTitle").textContent = customTitle;
    document.getElementById("receiptBranchName").textContent = customAddress;
    
    const phoneDisplayEl = document.getElementById("receiptPhoneDisplay");
    if (customPhone) {
      phoneDisplayEl.textContent = `දුරකථන : ${customPhone}`;
      phoneDisplayEl.classList.remove("hidden");
    } else {
      phoneDisplayEl.classList.add("hidden");
    }

    // Split Date and Time
    const dateObj = new Date(sale.date_time);
    const formattedDate = dateObj.toLocaleDateString('en-GB');
    const formattedTime = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

    document.getElementById("receiptDateTimeCombo").textContent = `දිනය/Date: ${formattedDate} ${formattedTime}`;
    document.getElementById("receiptNo").textContent = sale.receipt_no;
    document.getElementById("receiptCashier").textContent = sale.cashier_name || "Unknown Cashier";
    document.getElementById("receiptTotalAmount").textContent = `Rs. ${sale.total_amount.toFixed(2)}`;

    // Set Payment Method Text
    let paymentText = "මුදල් (Cash)";
    if (sale.payment_type === "credit") paymentText = "ණය (Credit)";
    if (sale.payment_type === "drawings") paymentText = "පරිභෝජන (Drawings)";
    document.getElementById("receiptPaymentMethodCombo").textContent = paymentText;

    // Toggle customer details combo
    const customerCombo = document.getElementById("receiptCustomerInfoCombo");
    if (sale.payment_type === "credit" && sale.customer_name) {
      document.getElementById("receiptCustomerName").textContent = sale.customer_name;
      document.getElementById("receiptCustomerPhone").textContent = sale.customer_phone || "N/A";
      customerCombo.classList.remove("hidden");
    } else {
      customerCombo.classList.add("hidden");
    }

    // Populate cash details row
    const cashDetailsRow = document.getElementById("receiptCashDetailsRow");
    if (sale.payment_type === "cash") {
      const cashTenderedVal = parseFloat(sale.cash_tendered) || sale.total_amount;
      const changeDueVal = parseFloat(sale.change_due) || 0;
      
      document.getElementById("receiptCashTendered").textContent = `Rs. ${cashTenderedVal.toFixed(2)}`;
      document.getElementById("receiptChangeBalance").textContent = `Rs. ${changeDueVal.toFixed(2)}`;
      cashDetailsRow.classList.remove("hidden");
    } else {
      cashDetailsRow.classList.add("hidden");
    }

    const receiptItemsContainer = document.getElementById("receiptItemsContainer");
    receiptItemsContainer.innerHTML = "";

    let totalItemDiscounts = 0;
    let sumSubtotals = 0;

    for (const item of saleItems) {
      const product = await db.products.get(item.product_id);
      const productName = product ? product.name : `Product #${item.product_id}`;
      const sellBy = product ? (product.sell_by || "unit") : "unit";
      const isWeight = sellBy === "weight";
      const isVolume = sellBy === "volume";
      const receiptQtyDisplay = isWeight ? `${item.qty.toFixed(3)} kg` : (isVolume ? `${item.qty.toFixed(3)} L` : `${item.qty} pcs`);
      
      const itemGrossTotal = item.unit_price * item.qty;
      const itemDiscount = parseFloat(Math.max(0, itemGrossTotal - item.sub_total).toFixed(2));
      totalItemDiscounts += itemDiscount;
      sumSubtotals += item.sub_total;

      const row = document.createElement("div");
      row.className = "flex flex-col text-slate-800 leading-snug text-xs my-1 item-row";
      
      let discountRowText = "";
      if (sale.payment_type !== "drawings" && itemDiscount > 0) {
        discountRowText = `
          <div class="grid grid-cols-12 text-[10px] text-rose-600 font-mono pl-2">
            <span class="col-span-9">- වට්ටම (Discount)</span>
            <span class="col-span-3 text-right">- Rs. ${itemDiscount.toFixed(2)}</span>
          </div>
        `;
      }

      row.innerHTML = `
        <div class="grid grid-cols-12 gap-0.5 text-slate-900 leading-normal text-xs font-medium">
          <span class="col-span-5 truncate">${productName}</span>
          <span class="col-span-2 text-center font-mono">${receiptQtyDisplay}</span>
          <span class="col-span-2 text-right font-mono">${item.unit_price.toFixed(2)}</span>
          <span class="col-span-3 text-right font-bold font-mono">Rs. ${itemGrossTotal.toFixed(2)}</span>
        </div>
        ${discountRowText}
      `;
      receiptItemsContainer.appendChild(row);
    }

    // Reconstruct cart discount
    const cartDiscountAmount = parseFloat(Math.max(0, sumSubtotals - sale.total_amount).toFixed(2));
    const finalTotalDiscount = totalItemDiscounts + cartDiscountAmount;

    // Populate separate discount rows
    const itemDiscountRowEl = document.getElementById("receiptItemDiscountRow");
    const itemDiscountAmountEl = document.getElementById("receiptItemDiscountAmount");
    if (sale.payment_type !== "drawings" && totalItemDiscounts > 0) {
      itemDiscountAmountEl.textContent = `- Rs. ${totalItemDiscounts.toFixed(2)}`;
      itemDiscountRowEl.classList.remove("hidden");
    } else {
      itemDiscountRowEl.classList.add("hidden");
    }

    const cartDiscountRowEl = document.getElementById("receiptCartDiscountRow");
    const cartDiscountAmountEl = document.getElementById("receiptCartDiscountAmount");
    if (sale.payment_type !== "drawings" && cartDiscountAmount > 0) {
      cartDiscountAmountEl.textContent = `- Rs. ${cartDiscountAmount.toFixed(2)}`;
      cartDiscountRowEl.classList.remove("hidden");
    } else {
      cartDiscountRowEl.classList.add("hidden");
    }

    const totalDiscountRowEl = document.getElementById("receiptDiscountRow");
    const totalDiscountAmountEl = document.getElementById("receiptDiscountAmount");
    if (sale.payment_type !== "drawings" && finalTotalDiscount > 0) {
      totalDiscountAmountEl.textContent = `- Rs. ${finalTotalDiscount.toFixed(2)}`;
      totalDiscountRowEl.classList.remove("hidden");
    } else {
      totalDiscountRowEl.classList.add("hidden");
    }

    document.getElementById("receiptFooterMessage").textContent = customFooter;

    // Display receipt print modal
    document.getElementById("receiptModal").classList.remove("hidden");

    // Automatically trigger printing
    window.print();

    // Close the receipt modal
    closeReceiptModal();

  } catch (error) {
    alert("Reprint failed: " + error.message);
    console.error(error);
  }
}

// Open Search Bills Modal
async function openSearchBillsModal() {
  document.getElementById("billSearchInput").value = "";
  document.getElementById("searchBillsModal").classList.remove("hidden");
  
  // Load default recent 10 sales
  await searchBills();
  
  // Focus search input
  setTimeout(() => {
    const searchInput = document.getElementById("billSearchInput");
    if (searchInput) {
      searchInput.focus();
    }
  }, 100);
}

// Close Search Bills Modal
function closeSearchBillsModal() {
  document.getElementById("searchBillsModal").classList.add("hidden");
  const pSearch = document.getElementById("productSearch");
  if (pSearch) {
    pSearch.focus();
  }
}

// Real-time filtering of bills
async function searchBills() {
  const query = document.getElementById("billSearchInput").value.trim().toLowerCase();
  const resultsContainer = document.getElementById("billSearchResults");
  
  try {
    let sales = [];
    if (!query) {
      // Fetch latest 10 sales
      sales = await db.sales.orderBy("id").reverse().limit(10).toArray();
    } else {
      // Fetch matching sales by scanning in memory
      const allSales = await db.sales.toArray();
      sales = allSales.filter(sale => {
        const receiptNo = (sale.receipt_no || "").toLowerCase();
        const custName = (sale.customer_name || "").toLowerCase();
        const payType = (sale.payment_type || "").toLowerCase();
        
        return receiptNo.includes(query) || 
               custName.includes(query) || 
               payType.includes(query);
      });
      // Sort recent first
      sales.sort((a, b) => b.id - a.id);
      // Limit to 50 results
      sales = sales.slice(0, 50);
    }
    
    // Render results
    resultsContainer.innerHTML = "";
    
    if (sales.length === 0) {
      resultsContainer.innerHTML = `
        <div class="text-center text-slate-500 text-xs py-10">
          ගැලපෙන බිල්පත් කිසිවක් හමු නොවීය. (No matching bills found.)
        </div>
      `;
      return;
    }
    
    sales.forEach(sale => {
      const dateStr = new Date(sale.date_time).toLocaleString();
      
      let badgeClass = "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
      let badgeText = "Cash";
      if (sale.payment_type === "credit") {
        badgeClass = "bg-blue-500/10 text-blue-400 border border-blue-500/20";
        badgeText = `Credit (${sale.customer_name || 'N/A'})`;
      } else if (sale.payment_type === "drawings") {
        badgeClass = "bg-purple-500/10 text-purple-400 border border-purple-500/20";
        badgeText = "Drawings";
      }
      
      const billCard = document.createElement("div");
      billCard.className = "bg-slate-950 border border-white/5 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs hover:border-emerald-500/30 transition-all";
      billCard.innerHTML = `
        <div class="space-y-1">
          <div class="flex items-center gap-2">
            <span class="font-bold text-white text-sm">${sale.receipt_no}</span>
            <span class="text-[9px] font-bold px-2 py-0.5 rounded uppercase ${badgeClass}">${badgeText}</span>
          </div>
          <div class="text-slate-400 text-[10px]">
            <span>${dateStr}</span>
            <span class="mx-1.5">•</span>
            <span>Cashier: ${sale.cashier_name || 'N/A'}</span>
          </div>
          <div class="font-semibold text-emerald-400 text-xs">Rs. ${sale.total_amount.toFixed(2)}</div>
        </div>
        <div class="flex items-center gap-2">
          <button onclick="reprintSaleById(${sale.id})" class="flex-1 sm:flex-initial bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/5 hover:border-white/10 font-bold py-1.5 px-3 rounded-xl transition-all flex items-center justify-center gap-1">
            <i class="fa-solid fa-print"></i> Reprint
          </button>
          <button onclick="resumeSaleById(${sale.id})" class="flex-1 sm:flex-initial bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold py-1.5 px-3 rounded-xl transition-all flex items-center justify-center gap-1">
            <i class="fa-solid fa-pen-to-square"></i> Edit / Resume
          </button>
        </div>
      `;
      resultsContainer.appendChild(billCard);
    });
    
  } catch (error) {
    console.error("Error searching bills:", error);
    resultsContainer.innerHTML = `
      <div class="text-center text-rose-400 text-xs py-10">
        Error searching bills: ${error.message}
      </div>
    `;
  }
}

// Calculate cash change due during checkout
function calculateChangeBalance() {
  const paymentType = document.getElementById("checkoutPaymentType").value;
  if (paymentType !== "cash") return;

  const cashTenderedVal = parseFloat(document.getElementById("cashTenderedInput").value) || 0;
  const finalTotal = checkoutTotals.totalAmount;
  const changeDue = Math.max(0, cashTenderedVal - finalTotal);

  document.getElementById("checkoutChangeDisplay").textContent = `LKR ${changeDue.toFixed(2)}`;
}

