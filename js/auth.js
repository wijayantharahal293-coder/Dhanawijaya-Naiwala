// js/auth.js
// Logic for handling cashier name login without PIN codes for a single branch

document.addEventListener("DOMContentLoaded", async () => {
  // Ensure Dexie database is ready
  await db.open();
  await initializeBranch();
  
  // Clear any existing cashier session on page reload
  localStorage.removeItem(CONFIG.CURRENT_CASHIER_KEY);
});

// Load the single branch from database and prefill values
async function initializeBranch() {
  const branchDisplay = document.getElementById("branchDisplay");
  const selectedBranchIdInput = document.getElementById("selectedBranchId");

  try {
    let mainBranch = await db.branches.toCollection().first();
    
    if (!mainBranch) {
      console.log("No branch found. Running seedDatabase...");
      if (typeof seedDatabase === "function") {
        await seedDatabase();
      }
      mainBranch = await db.branches.toCollection().first();
    }
    
    if (mainBranch) {
      branchDisplay.textContent = `${mainBranch.name} (${mainBranch.location})`;
      selectedBranchIdInput.value = mainBranch.id;
      
      // Store branch in localStorage immediately as it's the only branch
      localStorage.setItem(CONFIG.CURRENT_BRANCH_KEY, mainBranch.id);
      localStorage.setItem(CONFIG.CURRENT_BRANCH_NAME_KEY, mainBranch.name);
    } else {
      branchDisplay.textContent = "No branches seeded. Please reload.";
    }
  } catch (error) {
    console.error("Error loading main branch:", error);
    branchDisplay.textContent = "Error loading branch terminal";
  }
}

// Handle login submission
function handleLogin(event) {
  event.preventDefault();
  
  const cashierNameInput = document.getElementById("cashierName");
  const cashierName = cashierNameInput.value.trim();
  const branchId = localStorage.getItem(CONFIG.CURRENT_BRANCH_KEY);
  const branchName = localStorage.getItem(CONFIG.CURRENT_BRANCH_NAME_KEY);

  if (!cashierName) {
    alert("Please enter your name to log in.");
    return;
  }

  if (!branchId || !branchName) {
    alert("System terminal is not initialized properly. Please reload.");
    return;
  }

  // Save cashier name session state
  localStorage.setItem(CONFIG.CURRENT_CASHIER_KEY, cashierName);

  console.log(`Cashier logged in: ${cashierName} at terminal ${branchName}`);
  
  // Redirect to POS terminal billing screen
  window.location.href = "pos.html";
}
