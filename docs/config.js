// Public client config (the anon / publishable key is designed to be shipped to browsers; RLS protects the data).
// Leave SUPABASE_URL empty to run in demo mode (data stays on this device only).
window.APP_CONFIG = {
  SUPABASE_URL: "https://vxqdcymhddvqdvtrtwxn.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_7twphBA7wEIag3lJDgxF0A_gi8XSQSA",
  INBOX_DOMAIN: "" // e.g. "lista.example.com" -> <household token>@lista.example.com
};
