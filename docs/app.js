const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = (id) => document.getElementById(id);

let items = [];

function setMsg(el, text, isError = false) {
  el.textContent = text || "";
  el.classList.toggle("error", isError);
}

// ---------- Kirjautuminen ----------

async function signIn(e) {
  e.preventDefault();
  setMsg($("auth-msg"), "");
  const { error } = await db.auth.signInWithPassword({
    email: $("email").value.trim(),
    password: $("password").value,
  });
  if (error) setMsg($("auth-msg"), error.message, true);
}

async function signUp() {
  const form = $("auth-form");
  if (!form.reportValidity()) return;
  setMsg($("auth-msg"), "");
  const { data, error } = await db.auth.signUp({
    email: $("email").value.trim(),
    password: $("password").value,
  });
  if (error) return setMsg($("auth-msg"), error.message, true);
  if (!data.session) {
    setMsg($("auth-msg"), "Tunnus luotu. Vahvista sähköpostisi linkistä ja kirjaudu sitten sisään.");
  }
}

async function signOut() {
  await db.auth.signOut();
}

function showSession(session) {
  const signedIn = !!session;
  $("auth-view").hidden = signedIn;
  $("list-view").hidden = !signedIn;
  if (signedIn) {
    $("user-email").textContent = session.user.email;
    $("password").value = "";
    loadItems();
  } else {
    items = [];
    render();
  }
}

// ---------- Lista ----------

async function loadItems() {
  const { data, error } = await db
    .from("items")
    .select("id, name, quantity, bought")
    .order("bought")
    .order("created_at", { ascending: false });
  if (error) return setMsg($("list-msg"), error.message, true);
  setMsg($("list-msg"), "");
  items = data;
  render();
}

function render() {
  const ul = $("items");
  ul.replaceChildren();
  for (const item of items) {
    const li = document.createElement("li");
    li.classList.toggle("bought", item.bought);

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = item.bought;
    cb.setAttribute("aria-label", `Ostettu: ${item.name}`);
    cb.addEventListener("change", () => toggleBought(item, cb.checked));

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = item.name;

    const qty = document.createElement("span");
    qty.className = "qty";
    qty.textContent = `× ${item.quantity}`;

    const del = document.createElement("button");
    del.type = "button";
    del.className = "del";
    del.textContent = "✕";
    del.setAttribute("aria-label", `Poista: ${item.name}`);
    del.addEventListener("click", () => removeItem(item));

    li.append(cb, name, qty, del);
    ul.append(li);
  }
  $("empty").hidden = items.length > 0;
  $("clear-btn").hidden = !items.some((i) => i.bought);
}

async function addItem(e) {
  e.preventDefault();
  const name = $("item-name").value.trim();
  const quantity = parseInt($("item-qty").value, 10) || 1;
  if (!name) return;
  const { data, error } = await db
    .from("items")
    .insert({ name, quantity })
    .select("id, name, quantity, bought")
    .single();
  if (error) return setMsg($("list-msg"), error.message, true);
  setMsg($("list-msg"), "");
  items.unshift(data);
  items.sort((a, b) => a.bought - b.bought);
  $("item-name").value = "";
  $("item-qty").value = 1;
  $("item-name").focus();
  render();
}

async function toggleBought(item, bought) {
  const { error } = await db.from("items").update({ bought }).eq("id", item.id);
  if (error) {
    setMsg($("list-msg"), error.message, true);
    return render();
  }
  item.bought = bought;
  items.sort((a, b) => a.bought - b.bought);
  render();
}

async function removeItem(item) {
  const { error } = await db.from("items").delete().eq("id", item.id);
  if (error) return setMsg($("list-msg"), error.message, true);
  items = items.filter((i) => i.id !== item.id);
  render();
}

async function clearBought() {
  const { error } = await db.from("items").delete().eq("bought", true);
  if (error) return setMsg($("list-msg"), error.message, true);
  items = items.filter((i) => !i.bought);
  render();
}

// ---------- Käynnistys ----------

$("auth-form").addEventListener("submit", signIn);
$("signup-btn").addEventListener("click", signUp);
$("logout-btn").addEventListener("click", signOut);
$("add-form").addEventListener("submit", addItem);
$("clear-btn").addEventListener("click", clearBought);

db.auth.onAuthStateChange((_event, session) => {
  // Kutsutaan ulos callbackista, jotta Supabase-kutsut eivät lukitu.
  setTimeout(() => showSession(session), 0);
});
