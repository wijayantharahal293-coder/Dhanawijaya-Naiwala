// js/config.js
// Global configuration for Supabase Cloud Sync and security settings

const CONFIG = {
  // Supabase Configuration
  supabaseUrl: window.localStorage.getItem('SUPABASE_URL') || "https://lkljkfmxhongiqcejmip.supabase.co",
  supabaseKey: window.localStorage.getItem('SUPABASE_KEY') || "sb_publishable_Aj7JCVpeX04tBUVBTeqmRQ_IL3czIoB",
  
  // Security Supervisor Password (to authorize stock deductions or delete products)
  supervisorPassword: "admin123",
  
  // Owner dashboard credentials (configurable via localStorage)
  ownerUsername: window.localStorage.getItem('dhanawijaya_owner_username') || "Dhana@200600",
  ownerPassword: window.localStorage.getItem('dhanawijaya_owner_password') || "077631",
  
  // Local storage keys
  CURRENT_BRANCH_KEY: 'dhanawijaya_current_branch_id',
  CURRENT_BRANCH_NAME_KEY: 'dhanawijaya_current_branch_name',
  CURRENT_CASHIER_KEY: 'dhanawijaya_current_cashier',
  OWNER_AUTH_KEY: 'dhanawijaya_owner_authenticated'
};
