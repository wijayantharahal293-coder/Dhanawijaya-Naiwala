// js/sync.js
// Cloud syncing logic for Dhanawijaya POS with Supabase

let supabaseClient = null;
let isSyncing = false;

// Initialize Supabase Client
function initSupabase() {
  if (typeof supabase === "undefined") {
    // If CDN library hasn't loaded yet, try again in a bit
    return false;
  }
  
  const isDefaultUrl = CONFIG.supabaseUrl.includes("your-project") || !CONFIG.supabaseUrl;
  const isDefaultKey = CONFIG.supabaseKey.includes("your-anon-key") || !CONFIG.supabaseKey;

  if (isDefaultUrl || isDefaultKey) {
    console.warn("[Sync Engine] Supabase is not configured yet. System running in Local-Only Mode.");
    return false;
  }

  try {
    // Supabase JS CDN exports a global object 'supabase'
    supabaseClient = supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey);
    console.log("[Sync Engine] Supabase client initialized successfully.");
    return true;
  } catch (error) {
    console.error("[Sync Engine] Failed to initialize Supabase client:", error);
    return false;
  }
}

// Pull branches from Supabase to local database
async function pullBranchesFromCloud() {
  if (!supabaseClient) return;
  try {
    const { data: cloudBranches, error } = await supabaseClient
      .from("branches")
      .select("*");
      
    if (error) throw error;
    
    if (cloudBranches && cloudBranches.length > 0) {
      for (const branch of cloudBranches) {
        await db.branches.put(branch);
      }
      console.log("[Sync Engine] Branches pulled from cloud successfully.");
    }
  } catch (err) {
    console.error("[Sync Engine] Pull branches failed:", err);
  }
}

// Pull products from Supabase to local database
async function pullProductsFromCloud() {
  if (!supabaseClient) return;
  try {
    const { data: cloudProducts, error } = await supabaseClient
      .from("products")
      .select("*");
      
    if (error) throw error;
    
    if (cloudProducts && cloudProducts.length > 0) {
      for (const prod of cloudProducts) {
        const localProd = await db.products.get(prod.id);
        
        // If not found locally, insert it
        if (!localProd) {
          prod.is_synced = true;
          prod.sell_by = prod.sell_by || "unit";
          await db.products.put(prod);
        } else {
          // If it exists locally, only overwrite it if the local product is already synced (no pending local changes)
          if (localProd.is_synced === true || localProd.is_synced === 1) {
            prod.is_synced = true;
            prod.sell_by = prod.sell_by || localProd.sell_by || "unit";
            await db.products.put(prod);
          }
        }
      }
      console.log("[Sync Engine] Products pulled from cloud successfully.");
    }
  } catch (err) {
    console.error("[Sync Engine] Pull products failed:", err);
  }
}

// Pull sales from Supabase to local database
async function pullSalesFromCloud() {
  if (!supabaseClient) return;
  try {
    const { data: cloudSales, error } = await supabaseClient
      .from("sales")
      .select("*");
      
    if (error) throw error;
    
    if (cloudSales && cloudSales.length > 0) {
      for (const sale of cloudSales) {
        const localSale = await db.sales.get(sale.id);
        if (!localSale) {
          sale.is_synced = true;
          sale.cashier_name = "Cloud Sync";
          await db.sales.put(sale);
        }
      }
      console.log("[Sync Engine] Sales pulled from cloud successfully.");
    }
  } catch (err) {
    console.error("[Sync Engine] Pull sales failed:", err);
  }
}

// Global function to sync local Dexie.js data to Supabase
async function syncLocalDataToCloud() {
  if (isSyncing) return;
  
  // Make sure Supabase is initialized
  if (!supabaseClient) {
    const success = initSupabase();
    if (!success) return; // Exit if still not configured/initialized
  }

  if (!navigator.onLine) {
    console.log("[Sync Engine] Sync skipped: Network is offline.");
    return;
  }

  isSyncing = true;
  console.log("[Sync Engine] Starting background synchronization...");

  try {
    // A. PULL updates from Cloud first to stay up-to-date
    await pullBranchesFromCloud();
    await pullProductsFromCloud();
    await pullSalesFromCloud();

    // B. PUSH local unsynced edits to Cloud
    // 1. Sync Branches
    await syncBranches();

    // 2. Sync Products (Catalog updates / Stock levels)
    await syncProducts();

    // 3. Sync Sales & Sale Items
    await syncSales();

    console.log("[Sync Engine] Sync completed successfully.");

    // Update UI badge counter if the function is active on the current page
    if (typeof updateSyncBadge === "function") {
      updateSyncBadge();
    }
    // Update product list if active
    if (typeof loadProducts === "function") {
      await loadProducts();
    }
    // Update inventory list if active
    if (typeof loadInventoryTable === "function") {
      await loadInventoryTable();
    }

  } catch (error) {
    console.error("[Sync Engine] Sync failed with error:", error);
  } finally {
    isSyncing = false;
  }
}

// 1. Push local branches to Cloud
async function syncBranches() {
  const localBranches = await db.branches.toArray();
  if (localBranches.length === 0) return;

  // Supabase upsert will insert or update based on 'id' matching
  const { error } = await supabaseClient
    .from("branches")
    .upsert(localBranches);

  if (error) throw new Error("Sync branches failed: " + error.message);
  console.log("[Sync Engine] Branches synced successfully.");
}

// 2. Push unsynced products / stock modifications to Cloud
async function syncProducts() {
  const unsyncedProducts = await db.products
    .where("is_synced")
    .equals(0) // 0 or false depending on how it's saved
    .toArray();
    
  const unsyncedProductsBool = await db.products
    .where("is_synced")
    .equals(false)
    .toArray();

  const productsToSync = [...unsyncedProducts, ...unsyncedProductsBool];
  if (productsToSync.length === 0) return;

  // Format data: Remove local UI tracking values, keep clean database keys
  const uploadData = productsToSync.map(p => ({
    id: p.id,
    name: p.name,
    type: p.type,
    buy_price: p.buy_price,
    margin: p.margin,
    sell_price: p.sell_price,
    branch_id: p.branch_id,
    stock_count: p.stock_count,
    barcode: p.barcode,
    sell_by: p.sell_by || "unit"
  }));

  const { error } = await supabaseClient
    .from("products")
    .upsert(uploadData);

  if (error) throw new Error("Sync products failed: " + error.message);

  // Update local Dexie flag to is_synced = true
  for (const product of productsToSync) {
    await db.products.update(product.id, { is_synced: true });
  }

  console.log(`[Sync Engine] ${productsToSync.length} products synced to cloud.`);
}

// 3. Push unsynced sales & sale items to Cloud
async function syncSales() {
  // Fetch unsynced sales
  const unsyncedSales = await db.sales.where("is_synced").equals(0).toArray();
  const unsyncedSalesBool = await db.sales.where("is_synced").equals(false).toArray();
  const salesToSync = [...unsyncedSales, ...unsyncedSalesBool];

  if (salesToSync.length === 0) return;

  for (const sale of salesToSync) {
    // A. Format sale data for upload
    const saleUpload = {
      id: sale.id,
      receipt_no: sale.receipt_no,
      branch_id: sale.branch_id,
      total_amount: sale.total_amount,
      profit: sale.profit,
      date_time: sale.date_time,
      payment_type: sale.payment_type || "cash",
      customer_name: sale.customer_name || null,
      customer_phone: sale.customer_phone || null
    };

    // Upload Sale Header
    const { error: saleError } = await supabaseClient
      .from("sales")
      .upsert(saleUpload);

    if (saleError) throw new Error(`Sync sale #${sale.receipt_no} failed: ` + saleError.message);

    // B. Fetch corresponding sale items for this sale
    const saleItems = await db.sale_items.where("sale_id").equals(sale.id).toArray();
    
    if (saleItems.length > 0) {
      const itemsUpload = saleItems.map(item => ({
        id: item.id,
        sale_id: item.sale_id,
        product_id: item.product_id,
        qty: item.qty,
        unit_price: item.unit_price,
        sub_total: item.sub_total
      }));

      // Upload Sale Items
      const { error: itemsError } = await supabaseClient
        .from("sale_items")
        .upsert(itemsUpload);

      if (itemsError) throw new Error(`Sync items for sale #${sale.receipt_no} failed: ` + itemsError.message);

      // Mark local sale items as synced
      for (const item of saleItems) {
        await db.sale_items.update(item.id, { is_synced: true });
      }
    }

    // Mark local sale header as synced
    await db.sales.update(sale.id, { is_synced: true });
  }

  console.log(`[Sync Engine] ${salesToSync.length} sales and associated items synced to cloud.`);
}

// Attempt initialization on script load
document.addEventListener("DOMContentLoaded", () => {
  // Delay initialization slightly to let the Supabase library load from CDN
  setTimeout(initSupabase, 500);
});
