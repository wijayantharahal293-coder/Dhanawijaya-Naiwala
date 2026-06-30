// js/db.js
// Dexie.js local database setup and schema definitions for Dhanawijaya POS (v3)

// Initialize Dexie database
const db = new Dexie("DhanawijayaPOS");

// Define schema v3
db.version(3).stores({
  branches: '++id, name, location',
  products: '++id, name, type, buy_price, margin, sell_price, branch_id, stock_count, barcode, sell_by, is_synced',
  sales: '++id, receipt_no, branch_id, total_amount, profit, cashier_name, date_time, is_synced',
  sale_items: '++id, sale_id, product_id, qty, unit_price, sub_total, is_synced'
});

// Define schema v4 - Added Trade Receivables (Credit) and Drawings fields
db.version(4).stores({
  branches: '++id, name, location',
  products: '++id, name, type, buy_price, margin, sell_price, branch_id, stock_count, barcode, sell_by, is_synced',
  sales: '++id, receipt_no, branch_id, total_amount, profit, cashier_name, date_time, payment_type, customer_name, customer_phone, is_synced',
  sale_items: '++id, sale_id, product_id, qty, unit_price, sub_total, is_synced'
});

// Seed helper to populate initial data if database is empty or needs schema upgrade
async function seedDatabase() {
  if (localStorage.getItem('dhanawijaya_db_cleared') === 'true') {
    return;
  }
  const branchCount = await db.branches.count();
  
  // Force reset if schema update is needed (check if we have vacuum products seeded or if we have old chili barcode 2200001)
  const hasVacuumSeeded = await db.products.where("type").equals("vacuum").first();
  const hasOldBarcode = await db.products.where("barcode").equals("2200001").first();
  const needsReSeed = (branchCount > 0 && !hasVacuumSeeded) || hasOldBarcode;

  if (branchCount === 0 || needsReSeed) {
    console.log("Database empty or version upgrade detected. Clearing and seeding DB...");
    
    // Clear existing tables to ensure clean seed
    await db.sale_items.clear();
    await db.sales.clear();
    await db.products.clear();
    await db.branches.clear();

    // Seed default SINGLE branch (User has only 1 branch right now)
    const branchId = await db.branches.add({ 
      name: "Dhanawijaya Production (Main Branch)", 
      location: "Colombo" 
    });

    console.log("Main branch seeded successfully with ID:", branchId);

    const defaultProducts = [
      // 1. Own Products (Type A - Spices Sold by Weight)
      {
        name: "Dhanawijaya Chili Powder (Bulk / Weigh)",
        type: "own", // Spices Own product
        sell_by: "weight",
        buy_price: 1200.00,
        margin: 0,
        sell_price: 1800.00,
        branch_id: branchId,
        stock_count: 55.5,
        barcode: "00001",
        is_synced: false
      },
      {
        name: "Dhanawijaya Turmeric Powder (Bulk / Weigh)",
        type: "own",
        sell_by: "weight",
        buy_price: 1500.00,
        margin: 0,
        sell_price: 2200.00,
        branch_id: branchId,
        stock_count: 30.0,
        barcode: "00002",
        is_synced: false
      },
      // Own Products (Type A - Pre-packed Spice Packs)
      {
        name: "Dhanawijaya Chili Powder 250g (Pack)",
        type: "own",
        sell_by: "unit",
        buy_price: 350.00,
        margin: 0,
        sell_price: 480.00,
        branch_id: branchId,
        stock_count: 50,
        barcode: "DW-CP-250",
        is_synced: false
      },
      {
        name: "Dhanawijaya Chili Pieces 250g (Pack)",
        type: "own",
        sell_by: "unit",
        buy_price: 380.00,
        margin: 0,
        sell_price: 520.00,
        branch_id: branchId,
        stock_count: 40,
        barcode: "DW-CP-PC",
        is_synced: false
      },

      // 2. Resell Products (Type B - Retail Items purchased from Third-party wholesalers)
      {
        name: "Premium Coconut Milk Bottle 500ml",
        type: "resell", // Resell products classification
        sell_by: "unit",
        buy_price: 250.00,
        margin: 20.00,
        sell_price: 300.00,
        branch_id: branchId,
        stock_count: 100,
        barcode: "RET-CM-500",
        is_synced: false
      },
      {
        name: "Local Table Salt 1kg (Pack)",
        type: "resell",
        sell_by: "unit",
        buy_price: 90.00,
        margin: 15.00,
        sell_price: 103.50,
        branch_id: branchId,
        stock_count: 150,
        barcode: "RET-TS-1KG",
        is_synced: false
      },

      // 3. Vacuum Packed Products (Type A - Vacuum Packed Local Curries)
      {
        name: "Dhanawijaya Ambul Thiyal (Vacuum Packed)",
        type: "vacuum", // Vacuum Packing products classification
        sell_by: "unit",
        buy_price: 600.00,
        margin: 0,
        sell_price: 850.00,
        branch_id: branchId,
        stock_count: 30,
        barcode: "DW-VP-AT",
        is_synced: false
      },
      {
        name: "Dhanawijaya Polos Curry (Vacuum Packed)",
        type: "vacuum",
        sell_by: "unit",
        buy_price: 400.00,
        margin: 0,
        sell_price: 600.00,
        branch_id: branchId,
        stock_count: 25,
        barcode: "DW-VP-PC",
        is_synced: false
      }
    ];

    await db.products.bulkAdd(defaultProducts);
    console.log("Default products successfully seeded for v3 schema (3 product sections).");
  }
}

// Register ready hook to run seedDatabase and prevent race conditions
db.on("ready", async () => {
  try {
    await seedDatabase();
  } catch (err) {
    console.error("Dexie database ready hook seeding failed:", err);
  }
});

// Open connection
db.open().catch(err => {
  console.error("Dexie database initialization failed:", err);
});

// One-off temporary code to clear sales logs as requested by user
async function tempClearSalesLogs() {
  // Safety guard: Only run this once!
  if (localStorage.getItem("dhanawijaya_sales_reset_done") === "true") {
    return;
  }

  try {
    await db.sales.clear();
    await db.sale_items.clear();
    console.log("IndexedDB Sales and Sale Items cleared.");

    // Clear Supabase sales tables if online
    const isDefaultUrl = CONFIG.supabaseUrl.includes("your-project") || !CONFIG.supabaseUrl;
    if (!isDefaultUrl && typeof supabase !== "undefined") {
      const tempSupabase = supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey);
      if (tempSupabase) {
        // Delete all rows in sales and sale_items
        const { error: err1 } = await tempSupabase.from("sale_items").delete().neq("id", 0);
        const { error: err2 } = await tempSupabase.from("sales").delete().neq("id", 0);
        if (err1 || err2) {
          console.error("Supabase clear failed:", err1, err2);
        } else {
          console.log("Supabase sales and sale items cleared successfully.");
        }
      }
    }

    // Set safety flag
    localStorage.setItem("dhanawijaya_sales_reset_done", "true");
    console.log("Sales reset completed successfully. Safety flag set to true.");

  } catch (error) {
    console.error("tempClearSalesLogs failed:", error);
  }
}

// Run the reset once on load
db.on("ready", () => {
  setTimeout(tempClearSalesLogs, 1000);
});
