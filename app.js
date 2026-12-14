const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const iconNames = {
  chat: "▤", status: "◉", community: "♧", settings: "⚙", user: "●",
  search: "⌕", plus: "+", back: "‹", logout: "↪", call: "⌕",
  video: "▣", info: "ⓘ", paperclip: "⌁", smile: "☺", mic: "♩",
  send: "➤", image: "▧", group: "◉", shield: "⬡", bell: "♢",
  theme: "◐", storage: "▤", help: "?", language: "文", lock: "▣",
  privacy: "◈", archive: "▱", users: "♧", edit: "✎", close: "×",
};

const seedContacts = [
  { id: "naya", name: "Naya Putri", username: "naya.putri", initials: "NP", color: "#f0e2d9", about: "Sedang mencari tempat makan enak 🍜", online: true, unread: 2, messages: [
    { text: "Hai! Kamu jadi ikut ke pameran seni besok?", mine: false, time: "09.16" },
    { text: "Jadi dong, aku sudah nggak sabar ✨", mine: true, time: "09.18" },
    { text: "Katanya ada instalasi bunga yang cantik banget!", mine: false, time: "09.20" },
  ] },
  { id: "raka", name: "Raka Pratama", username: "raka.p", initials: "RP", color: "#dce9e7", about: "Pencinta kopi dan obrolan panjang.", online: true, unread: 0, messages: [
    { text: "Playlist yang kamu kirim kemarin enak banget.", mine: false, time: "08.42" },
    { text: "Kan! Lagu ketiga jadi favoritku sekarang.", mine: true, time: "08.45" },
  ] },
  { id: "ibu", name: "Ibu 🌼", username: "ibu", initials: "IB", color: "#f2ead4", about: "Ibu selalu ada buat kamu ❤️", online: false, unread: 0, messages: [
    { text: "Jangan lupa makan siang ya, Nak.", mine: false, time: "Kemarin" },
    { text: "Iya, Bu. Nanti aku kabari lagi 😊", mine: true, time: "Kemarin" },
  ] },
  { id: "dimas", name: "Dimas Ardi", username: "dimas.a", initials: "DA", color: "#e5e0ef", about: "Suka fotografi, jalan pagi, dan buku.", online: false, unread: 0, messages: [
    { text: "Fotonya sudah aku kirim, cek ya!", mine: false, time: "Kemarin" },
  ] },
  { id: "salsa", name: "Salsa Kirana", username: "salsa.k", initials: "SK", color: "#f2dfe4", about: "Hari ini akan jadi hari yang baik ✨", online: true, unread: 0, messages: [
    { text: "Sampai ketemu akhir pekan ini 🌿", mine: false, time: "Senin" },
  ] },
];

const seedGroups = [
  { id: "weekend", name: "Tim Akhir Pekan", initials: "TA", color: "#e7e5d7", about: "Rencana kecil, cerita besar.", members: ["naya", "raka", "salsa"], admins: ["naya"], unread: 1, messages: [
    { text: "Jadi piknik di taman kota hari Minggu?", mine: false, sender: "Naya Putri", time: "09.10" },
    { text: "Aku bawa camilan ya 🍓", mine: false, sender: "Salsa Kirana", time: "09.13" },
  ] },
  { id: "keluarga", name: "Keluarga Hangat", initials: "KH", color: "#f0e3cf", about: "Rumah selalu punya cerita.", members: ["ibu", "naya"], admins: ["ibu"], unread: 0, messages: [
    { text: "Minggu ini makan bersama di rumah, ya.", mine: false, sender: "Ibu 🌼", time: "Kemarin" },
  ] },
];

const defaultPreferences = {
  privacy: { lastSeen: "everyone", profilePhoto: "everyone", about: "everyone", status: "contacts", readReceipts: true, groupAdd: "contacts", ephemeral: "off", blocked: [] },
  security: { alerts: true },
  notifications: { messages: true, groups: true, calls: true, sound: true, previews: true, enabled: true },
  chat: { textSize: "normal", wallpaper: "mist", archived: false },
  theme: { mode: "system", accent: "#168a67" },
  language: "id",
  media: [],
};

const state = {
  route: "intro",
  authMode: "login",
  account: null,
  csrfToken: "",
  data: null,
  searchMessages: false,
  stickerPicker: false,
  pendingStatusFile: null,
  recorder: null,
  recorderStream: null,
  recorderChunks: [],
  toastTimer: null,
  websocket: null,
  reconnectTimer: null,
  searchRequest: 0,
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
}

function initials(name) {
  return String(name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
}

function shortTime(value = Date.now()) {
  return new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false }).format(value);
}

function relativeTime(timestamp) {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return "Baru saja";
  if (minutes < 60) return `${minutes} mnt`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} jam`;
  return "Kemarin";
}

function icon(name) {
  return `<span class="icon icon-${escapeHtml(name)}" aria-hidden="true">${escapeHtml(iconNames[name] || "•")}</span>`;
}

function normalizeUsername(value) {
  return String(value || "").trim().toLowerCase();
}

function csrfToken() {
  if (state.csrfToken) return state.csrfToken;
  const cookie = document.cookie.split("; ").find((item) => item.startsWith("magic_dove_csrf="));
  return cookie ? decodeURIComponent(cookie.slice("magic_dove_csrf=".length)) : "";
}

const API_BASE = String(window.MAGIC_DOVE_API_BASE || "").replace(/\/$/, "");

async function apiRequest(path, options = {}) {
  const method = options.method || "GET";
  const headers = new Headers(options.headers || {});
  const body = options.body;
  if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
  const csrfExempt = path === "/api/auth/login" || path === "/api/auth/register";
  if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()) && !csrfExempt) {
    const token = csrfToken();
    if (!token) throw new Error("Sesi keamanan tidak tersedia. Silakan masuk kembali.");
    headers.set("X-CSRF-Token", token);
  }
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    body: body && !(body instanceof FormData) ? JSON.stringify(body) : body,
    credentials: "include",
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = Array.isArray(payload.detail)
      ? payload.detail.map((item) => item.msg).join(", ")
      : payload.detail;
    const error = new Error(detail || `Permintaan gagal (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

function defaultUserData(account) {
  return {
    profile: { displayName: account.displayName || account.username, username: account.username, bio: "", status: "Tersedia", photo: "" },
    contacts: [],
    groups: [],
    statuses: [],
    communities: [],
    preferences: JSON.parse(JSON.stringify(defaultPreferences)),
    calls: [],
    loginHistory: [],
    archivedChats: [],
  };
}

function mapApiMessage(message) {
  const attachment = message.attachments?.[0];
  const contentType = attachment?.content_type || "";
  const kind = contentType.startsWith("image/") ? "image"
    : contentType.startsWith("video/") ? "video"
      : contentType.startsWith("audio/") ? "voice" : "document";
  return {
    id: message.id,
    text: message.content || "",
    mine: Boolean(message.mine),
    sender: message.sender?.display_name || "",
    time: shortTime(new Date(message.created_at)),
    createdAt: message.created_at,
    attachment: attachment ? {
      id: attachment.id,
      name: attachment.name,
      data: attachment.url,
      kind,
      size: attachment.size_bytes,
      sizeLabel: `${Math.ceil(attachment.size_bytes / 1024)} KB`,
    } : null,
    pinned: Boolean(message.is_pinned),
    reactions: message.reactions || [],
    receipts: message.receipts || [],
  };
}

function mapApiChat(chat) {
  const directUser = chat.type === "direct"
    ? chat.members.find((member) => member.id !== state.account.id)
    : null;
  return {
    id: chat.id,
    type: chat.type,
    name: chat.type === "group" ? chat.title : (directUser?.display_name || directUser?.username || "Percakapan"),
    username: directUser?.username || "",
    userId: directUser?.id || "",
    initials: initials(chat.type === "group" ? chat.title : directUser?.display_name),
    photo: chat.type === "group" ? (chat.avatar_url || "") : (directUser?.avatar_url || ""),
    color: "#dcebe1",
    about: chat.description || directUser?.about || "",
    online: directUser?.presence === "online",
    unread: chat.unread_count || 0,
    messages: chat.last_message ? [mapApiMessage(chat.last_message)] : [],
    members: chat.members.map((member) => member.id),
    admins: Object.entries(chat.member_roles || {})
      .filter(([, role]) => role === "admin")
      .map(([userId]) => userId),
    role: chat.role,
    archived: Boolean(chat.is_archived),
    pinned: Boolean(chat.is_pinned),
  };
}

function mapApiStatus(status) {
  const attachment = status.attachment;
  const kind = attachment?.content_type?.startsWith("video/") ? "video" : "image";
  return {
    id: status.id,
    authorId: status.user.id,
    author: status.user.display_name || status.user.username,
    text: status.text || "",
    media: attachment ? { kind, name: attachment.name, data: attachment.url } : null,
    createdAt: new Date(status.created_at).getTime(),
    expiresAt: status.expires_at,
    viewers: [],
  };
}

function mapApiPreferences(preferences, blockedUsers) {
  const privacy = preferences?.privacy || {};
  const notifications = preferences?.notifications || {};
  return {
    ...JSON.parse(JSON.stringify(defaultPreferences)),
    privacy: {
      ...defaultPreferences.privacy,
      lastSeen: privacy.last_seen || "everyone",
      profilePhoto: privacy.profile_photo || "everyone",
      about: privacy.about || "everyone",
      status: privacy.status || "contacts",
      groupAdd: privacy.group_add || "contacts",
      readReceipts: privacy.read_receipts ?? true,
      blocked: blockedUsers.map((user) => ({ id: user.id, username: user.username })),
    },
    notifications: { ...defaultPreferences.notifications, ...notifications },
    theme: {
      mode: preferences?.theme || "system",
      accent: preferences?.accent || "#168a67",
    },
    chat: {
      ...defaultPreferences.chat,
      textSize: preferences?.text_size || "normal",
      wallpaper: preferences?.wallpaper || "mist",
    },
    language: preferences?.language || "id",
  };
}

async function loadAppData(user, userPreferences) {
  state.account = {
    id: user.id,
    username: user.username,
    usernameKey: normalizeUsername(user.username),
    displayName: user.display_name,
  };
  const [chatResponse, contactResponse, statusResponse, blockedResponse] = await Promise.all([
    apiRequest("/api/chats"),
    apiRequest("/api/contacts"),
    apiRequest("/api/statuses"),
    apiRequest("/api/users/blocked"),
  ]);
  const chats = chatResponse.chats.map(mapApiChat);
  const contactsById = new Map(contactResponse.contacts.map((contact) => [contact.id, contact]));
  const contacts = chats
    .filter((chat) => chat.type === "direct")
    .filter((chat) => chat.userId)
    .map((chat) => ({
      ...chat,
      id: chat.id,
      userId: chat.userId,
    }));
  for (const contact of contactsById.values()) {
    if (!contacts.some((item) => item.userId === contact.id)) {
      contacts.push({
        id: "",
        userId: contact.id,
        name: contact.display_name || contact.username,
        username: contact.username,
        about: contact.about,
        photo: contact.avatar_url || "",
        online: contact.presence === "online",
        unread: 0,
        messages: [],
      });
    }
  }
  const groups = chats.filter((chat) => chat.type === "group").map((chat) => ({
    ...chat,
    about: chat.about,
    admins: chat.admins,
  }));
  state.data = defaultUserData(state.account);
  state.data.profile = {
    displayName: user.display_name || user.username,
    username: user.username,
    bio: user.about || "",
    status: user.presence === "online" ? "Online" : "Tersedia",
    photo: user.avatar_url || "",
  };
  state.data.contacts = contacts;
  state.data.groups = groups;
  state.data.statuses = statusResponse.statuses.map(mapApiStatus);
  state.data.preferences = mapApiPreferences(userPreferences, blockedResponse.users);
  state.data.archivedChats = chats.filter((chat) => chat.archived).map((chat) => chat.id);
}

function upsertMessage(thread, message) {
  const index = thread.messages.findIndex((item) => item.id === message.id);
  if (index === -1) thread.messages.push(message);
  else thread.messages[index] = message;
  thread.messages.sort((left, right) => new Date(left.createdAt || 0) - new Date(right.createdAt || 0));
}

function setTheme(mode, accent) {
  const validMode = ["system", "light", "dark"].includes(mode) ? mode : "system";
  const darkBySystem = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const dark = validMode === "dark" || (validMode === "system" && darkBySystem);
  document.body.dataset.theme = validMode;
  document.body.classList.toggle("dark-mode", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  document.documentElement.style.setProperty("--accent", accent || "#168a67");
}

async function persistTheme() {
  if (!state.data || !state.account) return;
  const mode = state.data.preferences.theme.mode;
  const accent = state.data.preferences.theme.accent;
  setTheme(mode, accent);
  try {
    await apiRequest("/api/me/preferences", { method: "PATCH", body: { theme: mode, accent } });
  } catch (error) {
    console.error("Tema tidak dapat disimpan.", error);
    notify(error.message || "Tema diterapkan, tetapi tidak dapat disimpan.");
  }
}

function avatarMarkup(name, photo, className = "", color = "#e5eee7") {
  const style = photo
    ? `background-image:url('${escapeHtml(photo)}');background-size:cover;background-position:center`
    : `background:${escapeHtml(color)}`;
  return `<span class="avatar ${escapeHtml(className)}" style="${style}">${photo ? "" : escapeHtml(initials(name))}</span>`;
}

function visibleContacts() {
  const query = $("#global-search")?.value.trim().toLowerCase() || "";
  return state.data.contacts.filter((contact) => !state.data.archivedChats.includes(contact.id))
    .filter((contact) => `${contact.name} ${contact.username} ${contact.messages.at(-1)?.text || ""}`.toLowerCase().includes(query));
}

function threadTitle(type, id) {
  const thread = type === "group"
    ? state.data.groups.find((item) => item.id === id)
    : state.data.contacts.find((item) => item.id === id);
  return thread?.name || "Percakapan";
}

function threadData(type, id) {
  return type === "group"
    ? state.data.groups.find((item) => item.id === id)
    : state.data.contacts.find((item) => item.id === id);
}

function renderSidebar() {
  const profile = state.data.profile;
  $("#sidebar-avatar").innerHTML = avatarMarkup(profile.displayName || profile.username, profile.photo, "", "#dcebe1");
  $("#sidebar-name").textContent = profile.displayName || profile.username;
  $("#sidebar-username").textContent = `@${profile.username}`;
  const currentThread = /^chat:|^group:/.test(state.route) ? state.route.split(":") : [];
  const contacts = visibleContacts().map((contact) => `
    <button class="thread-row${currentThread[0] === "chat" && currentThread[1] === contact.id ? " selected" : ""}" data-thread-type="chat" data-thread-id="${escapeHtml(contact.id)}">
      ${avatarMarkup(contact.name, contact.photo, "thread-avatar", contact.color)}
      <span class="thread-copy"><span class="thread-title-row"><strong>${escapeHtml(contact.name)}</strong><time>${escapeHtml(contact.messages.at(-1)?.time || "")}</time></span>
      <span class="thread-preview">${escapeHtml(contact.messages.at(-1)?.text || "Mulai percakapan")}</span></span>
      ${contact.unread ? `<span class="unread-badge">${contact.unread}</span>` : ""}
    </button>`).join("");
  const query = $("#global-search").value.trim().toLowerCase();
  const groups = state.data.groups.filter((group) => !state.data.archivedChats.includes(group.id))
    .filter((group) => `${group.name} ${group.messages.at(-1)?.text || ""}`.toLowerCase().includes(query)).map((group) => `
    <button class="thread-row${currentThread[0] === "group" && currentThread[1] === group.id ? " selected" : ""}" data-thread-type="group" data-thread-id="${escapeHtml(group.id)}">
      ${avatarMarkup(group.name, group.photo, "thread-avatar group-avatar", group.color)}
      <span class="thread-copy"><span class="thread-title-row"><strong>${escapeHtml(group.name)}</strong><time>${escapeHtml(group.messages.at(-1)?.time || "")}</time></span>
      <span class="thread-preview">${escapeHtml(group.messages.at(-1)?.text || "Grup baru")}</span></span>
      ${group.unread ? `<span class="unread-badge">${group.unread}</span>` : ""}
    </button>`).join("");
  $("#sidebar-thread-list").innerHTML = contacts + groups || '<p class="side-empty">Belum ada percakapan.</p>';
  const unread = [...state.data.contacts, ...state.data.groups].reduce((total, thread) => total + (thread.unread || 0), 0);
  $("#unread-total").textContent = unread || "";
  $$(".main-nav-item, .mobile-nav-item").forEach((item) => {
    const route = state.route.split(":")[0];
    item.classList.toggle("active", item.dataset.route === route || (route.startsWith("settings") && item.dataset.route === "settings"));
  });
}

function setHeader(title, eyebrow, actions = "", back = false) {
  $("#workspace-title").textContent = title;
  $("#workspace-eyebrow").textContent = eyebrow;
  $("#workspace-actions").innerHTML = actions;
  $("#workspace-header").classList.toggle("has-back", back);
  $("#workspace").classList.toggle("has-back", back);
}

function routeButton(label, action, iconName = "") {
  return `<button class="outline-button" data-action="${escapeHtml(action)}">${iconName ? icon(iconName) : ""}<span>${escapeHtml(label)}</span></button>`;
}

function renderChatsHome() {
  setHeader("Percakapan", "RUANG KECILMU DI INTERNET", `${routeButton("Chat baru", "new-chat", "plus")}<button class="icon-button" data-action="new-group" aria-label="Buat grup" title="Buat grup">${icon("group")}</button>`);
  const total = state.data.contacts.length + state.data.groups.length;
  const searchValue = $("#global-search").value.trim();
  const mobileThreads = [...visibleContacts().map((thread) => ({ ...thread, type: "chat" })), ...state.data.groups.filter((thread) => !state.data.archivedChats.includes(thread.id)).map((thread) => ({ ...thread, type: "group" }))]
    .filter((thread) => `${thread.name} ${thread.messages.at(-1)?.text || ""}`.toLowerCase().includes(searchValue.toLowerCase()))
    .map((thread) => `<button class="thread-row" data-thread-type="${thread.type}" data-thread-id="${escapeHtml(thread.id)}">${avatarMarkup(thread.name, thread.photo, "thread-avatar", thread.color)}<span class="thread-copy"><span class="thread-title-row"><strong>${escapeHtml(thread.name)}</strong><time>${escapeHtml(thread.messages.at(-1)?.time || "")}</time></span><span class="thread-preview">${escapeHtml(thread.messages.at(-1)?.text || "Mulai percakapan")}</span></span>${thread.unread ? `<span class="unread-badge">${thread.unread}</span>` : ""}</button>`).join("");
  $("#page-view").innerHTML = `<section class="chat-home">
    <div class="mobile-thread-list"><div class="section-title-row"><h3>Pesan terbaru</h3><button class="quiet-button" data-action="new-group">＋ Grup</button></div><label class="mobile-search"><span class="icon icon-search"></span><input id="mobile-thread-search" type="search" value="${escapeHtml(searchValue)}" placeholder="Cari chat..." aria-label="Cari chat" /></label>${mobileThreads || '<p class="side-empty">Tidak ada chat yang cocok.</p>'}</div>
    <div class="chat-home-copy"><span class="home-orbit">✦</span><p class="eyebrow">SELAMAT DATANG, ${escapeHtml((state.data.profile.displayName || state.account.username).toUpperCase())}</p>
    <h2>Obrolan yang baik<br />dimulai dari <em>hai.</em></h2>
    <p>Pilih ruang obrolan dari daftar, atau buat percakapan baru.</p>
    ${routeButton("Mulai chat", "new-chat", "plus")}
    <div class="home-stats"><span><strong>${total}</strong> percakapan</span><span><strong>${state.data.statuses.length}</strong> status baru</span></div></div>
    <div class="home-art" aria-hidden="true"><div class="home-ring ring-one"></div><div class="home-ring ring-two"></div><div class="home-dove">✦</div><div class="home-chat-float float-one">Ada cerita baru? <b>♡</b></div><div class="home-chat-float float-two">Selalu ada waktu ✨</div></div>
  </section>`;
}

function renderMessage(message, type) {
  const mine = Boolean(message.mine);
  let content = `<p>${escapeHtml(message.text || "")}</p>`;
  const attachment = message.attachment;
  if (attachment?.data && attachment.kind === "image") content = `<img class="message-media" src="${escapeHtml(attachment.data)}" alt="${escapeHtml(attachment.name)}" /><p>${escapeHtml(message.text || attachment.name)}</p>`;
  else if (attachment?.data && attachment.kind === "video") content = `<video class="message-media" controls src="${escapeHtml(attachment.data)}"></video><p>${escapeHtml(message.text || attachment.name)}</p>`;
  else if (attachment?.kind === "voice" && attachment.data) content = `<audio controls src="${escapeHtml(attachment.data)}"></audio><p>Pesan suara · ${escapeHtml(attachment.duration || "rekaman")}</p>`;
  else if (attachment) content = `<a class="file-card" href="${attachment.data ? escapeHtml(attachment.data) : "#"}" ${attachment.data ? "download" : ""} data-action="${attachment.data ? "" : "file-unavailable"}"><span>${icon("storage")}</span><span><strong>${escapeHtml(attachment.name)}</strong><small>${escapeHtml(attachment.sizeLabel || "Lampiran")}</small></span></a><p>${escapeHtml(message.text || "")}</p>`;
  return `<article class="message${mine ? " mine" : ""}">${type === "group" && !mine ? `<strong class="message-sender">${escapeHtml(message.sender || "Anggota")}</strong>` : ""}
    <div class="message-bubble">${content}</div>    <div class="message-meta"><time>${escapeHtml(message.time || "")}</time>${mine ? `<span class="read-mark" title="Terkirim">${state.data.preferences.privacy.readReceipts ? "✓✓" : "✓"}</span>` : ""}</div></article>`;
}

function renderChat(type, id) {
  const thread = threadData(type, id);
  if (!thread) return navigate("chats", false);
  const profile = type === "chat" ? state.data.contacts.find((item) => item.id === id) : thread;
  const query = $("#message-search")?.value.trim().toLowerCase() || "";
  const search = state.searchMessages ? `<input class="inline-search" id="message-search" type="search" value="${escapeHtml(query)}" placeholder="Cari di percakapan..." aria-label="Cari pesan" />` : "";
  const actions = `<button class="icon-button" data-action="call" aria-label="Panggilan suara" title="Panggilan suara">${icon("call")}</button>
    <button class="icon-button" data-action="video-call" aria-label="Panggilan video" title="Panggilan video">${icon("video")}</button>
    <button class="icon-button" data-action="search-messages" aria-label="Cari pesan" title="Cari pesan">${icon("search")}</button>
    <button class="icon-button" data-action="thread-info" aria-label="Info percakapan" title="Info percakapan">${icon("info")}</button>`;
  setHeader("Percakapan", type === "group" ? `CHAT GRUP · ${thread.members.length} ANGGOTA` : "CHAT PRIBADI", "", true);
  const messages = (thread.messages || []).filter((message) => !query || `${message.text || ""} ${message.attachment?.name || ""}`.toLowerCase().includes(query));
  const memberAvatars = type === "group" ? `<div class="group-avatar-stack">${thread.members.slice(0, 4).map((memberId) => {
    const member = state.data.contacts.find((item) => item.id === memberId);
    return member ? avatarMarkup(member.name, member.photo, "mini-avatar", member.color) : "";
  }).join("")}<button class="mini-add" data-action="group-members" aria-label="Anggota grup">+</button></div>` : "";
  const stickerPicker = state.stickerPicker ? `<div class="sticker-picker">${["😀", "😂", "🥹", "😍", "😎", "🥳", "🤍", "💚", "🌿", "✨", "🎉", "☕", "🌸", "🕊️"].map((emoji) => `<button data-action="send-sticker" data-value="${emoji}" aria-label="Kirim ${emoji}">${emoji}</button>`).join("")}</div>` : "";
  const voiceLabel = state.recorder ? "Selesai rekam" : "Rekam pesan suara";
  $("#page-view").innerHTML = `<section class="conversation-page">
    <header class="conversation-head">
      <div class="conversation-person" data-action="thread-info">
        ${avatarMarkup(thread.name, thread.photo, "conversation-avatar", thread.color)}
        <span><strong>${escapeHtml(thread.name)}</strong><small>${type === "group" ? escapeHtml(thread.about || "Grup Magic Dove") : thread.online ? '<i class="online-pip"></i> online' : "terakhir dilihat baru-baru ini"}</small></span>
      </div>${memberAvatars}<div class="conversation-tools">${actions}</div>
    </header>
    ${search}
    <div class="conversation-wallpaper wallpaper-${escapeHtml(state.data.preferences.chat.wallpaper || "mist")}">
      <div class="date-divider"><span>HARI INI</span></div>
      <div class="messages">${messages.length ? messages.map((message) => renderMessage(message, type)).join("") : '<p class="no-messages">Belum ada pesan di percakapan ini. Sapa dulu, yuk!</p>'}</div>
      ${stickerPicker}
    </div>
    <form class="message-composer" id="message-form" data-thread-type="${type}" data-thread-id="${escapeHtml(id)}">
      <button class="icon-button composer-tool" type="button" data-action="attach" aria-label="Lampirkan gambar, video, atau dokumen">${icon("paperclip")}</button>
      <button class="icon-button composer-tool" type="button" data-action="toggle-stickers" aria-label="Emoji dan stiker">${icon("smile")}</button>
      <input id="composer-input" name="text" type="text" autocomplete="off" placeholder="Ketik pesan..." aria-label="Ketik pesan" />
      <button class="icon-button composer-tool record-button${state.recorder ? " recording" : ""}" type="button" data-action="record-voice" aria-label="${voiceLabel}" title="${voiceLabel}">${icon("mic")}</button>
      <button class="send-button" type="submit" aria-label="Kirim pesan">${icon("send")}</button>
    </form>
    <p class="composer-hint">${state.recorder ? "Sedang merekam… ketuk ikon mikrofon untuk mengirim" : "Pesan disimpan ke server Magic Dove"}</p>
  </section>`;
  const messageBox = $(".messages");
  messageBox.scrollTop = messageBox.scrollHeight;
  if (state.searchMessages) $("#message-search")?.focus();
}

function renderThreadInfo(type, id) {
  const thread = threadData(type, id);
  if (!thread) return navigate("chats", false);
  const isGroup = type === "group";
  setHeader(isGroup ? "Info grup" : "Info percakapan", isGroup ? "ANGGOTA DAN PENGATURAN" : "PROFIL KONTAK", "", true);
  const members = isGroup ? thread.members.map((memberId) => state.data.contacts.find((contact) => contact.userId === memberId)).filter(Boolean) : [];
  $("#page-view").innerHTML = `<section class="thread-info-page"><button class="back-link" data-route="${type}:${escapeHtml(id)}">${icon("back")} Kembali ke percakapan</button>
    <div class="thread-info-card">${avatarMarkup(thread.name, thread.photo, "thread-info-avatar", thread.color || "#e5eee7")}<h2>${escapeHtml(thread.name)}</h2>
      <p class="thread-username">${isGroup ? `${members.length + 1} anggota` : `@${escapeHtml(thread.username || "teman")}`}</p>
      <p class="thread-info-about">${escapeHtml(thread.about || "Selalu ada ruang untuk cerita.")}</p>
      <div class="thread-info-actions">${isGroup ? `<button class="outline-button" data-action="group-members">${icon("users")} Kelola anggota</button><button class="outline-button" data-action="group-call">${icon("call")} Panggilan grup</button>` : `<button class="outline-button" data-action="call">${icon("call")} Panggil</button><button class="outline-button" data-action="video-call">${icon("video")} Video call</button>`}</div>
    </div>
    ${isGroup ? `<div class="settings-detail-card"><div class="section-title-row"><h3>Anggota grup</h3><button class="quiet-button" data-action="add-group-member" data-group-id="${escapeHtml(id)}" ${thread.role === "admin" ? "" : "disabled"}>＋ Tambah</button></div>${members.map((member) => `<div class="member-row">${avatarMarkup(member.name, member.photo, "member-avatar", member.color)}<span><strong>${escapeHtml(member.name)}</strong><small>@${escapeHtml(member.username)}</small></span>${thread.admins.includes(member.userId) ? '<span class="tag">Admin</span>' : thread.role === "admin" ? `<button class="quiet-button" data-action="toggle-admin" data-group-id="${escapeHtml(id)}" data-member-id="${escapeHtml(member.userId)}">Jadikan admin</button>` : ""}</div>`).join("")}</div>` : `<div class="settings-detail-card"><button class="setting-control setting-click-row danger-row" data-action="block-thread" data-thread-id="${escapeHtml(id)}"><span><strong>Blokir kontak</strong><small>Kelola pesan dari kontak ini.</small></span><span class="settings-chevron">›</span></button><div class="setting-control setting-static danger-row"><span><strong>Hapus riwayat percakapan</strong><small>Belum tersedia.</small></span></div><button class="setting-control setting-click-row" data-action="archive-thread" data-thread-id="${escapeHtml(id)}"><span><strong>Arsipkan chat</strong><small>Sembunyikan percakapan dari daftar utama.</small></span><span class="settings-chevron">›</span></button></div>`}
  </section>`;
}

function renderStatus() {
  setHeader("Status", "MOMEN KECIL, CERITA BESAR", `${routeButton("Tambahkan status", "add-status", "plus")}`);
  const items = state.data.statuses.filter((status) => Date.now() - status.createdAt < 86400000);
  const own = items.filter((status) => status.authorId === state.account.id);
  const others = items.filter((status) => status.authorId !== state.account.id);
  $("#page-view").innerHTML = `<section class="status-page">
    <div class="page-intro"><div><p class="eyebrow">CERITA YANG HANYA SINGGAH SEBENTAR</p><h2>Hari ini, dalam <em>potongan kecil.</em></h2><p>Status menghilang setelah 24 jam.</p></div><button class="primary-button compact-button" data-action="add-status">${icon("plus")} Buat status</button></div>
    <div class="status-grid"><button class="status-own-card" data-action="add-status"><span class="own-avatar">${avatarMarkup(state.data.profile.displayName, state.data.profile.photo, "", "#dcebe1")}<i>+</i></span><strong>Status saya</strong><small>${own[0] ? escapeHtml(own[0].text || "Media status") : "Bagikan foto, video, atau kabar"}</small></button>
    ${others.map((status) => {
      const contact = state.data.contacts.find((item) => item.userId === status.authorId);
      return `<button class="status-card" data-action="view-status" data-status-id="${escapeHtml(status.id)}">
        ${status.media?.kind === "image" ? `<img src="${escapeHtml(status.media.data)}" alt="" />` : status.media?.kind === "video" ? `<video muted src="${escapeHtml(status.media.data)}"></video>` : `<span class="status-gradient"></span>`}
        <span class="status-card-content">${avatarMarkup(status.author, contact?.photo, "status-avatar", contact?.color || "#dcebe1")}<strong>${escapeHtml(status.author)}</strong><small>${relativeTime(status.createdAt)}</small><span class="status-snippet">${escapeHtml(status.text)}</span></span>
      </button>`;
    }).join("")}</div>
    <div class="privacy-note">${icon("lock")} Status disimpan di akun Magic Dove dan berakhir dalam 24 jam. ${own.length ? `<button data-action="status-viewers" data-status-id="${escapeHtml(own[0].id)}">${own[0].viewers.length} penonton</button>` : ""}</div>
  </section>`;
}

function renderCommunities() {
  setHeader("Komunitas", "TEMUKAN ORANG DENGAN MINAT YANG SAMA", routeButton("Buat komunitas", "new-community", "plus"));
  $("#page-view").innerHTML = `<section class="communities-page"><div class="page-intro"><div><p class="eyebrow">KOMUNITAS</p><h2>Belum tersedia</h2><p>Pembuatan komunitas, daftar anggota, dan pengumuman belum terhubung ke server.</p></div><div class="community-hero-icon">${icon("community")}</div></div></section>`;
}

function renderCommunity(id) {
  const community = state.data.communities.find((item) => item.id === id);
  if (!community) return navigate("communities", false);
  setHeader(community.name, "KOMUNITAS", `${routeButton("Tambah pengumuman", "new-announcement", "plus")}${routeButton("Anggota", "community-members", "users")}`, true);
  $("#page-view").innerHTML = `<section class="detail-page community-detail">
    <button class="back-link" data-route="communities">${icon("back")} Semua komunitas</button>
    <div class="detail-hero"><span class="community-art community-art-2">${icon("community")}</span><div><p class="eyebrow">KOMUNITAS</p><h2>${escapeHtml(community.name)}</h2><p>${escapeHtml(community.about)}</p><span class="subtle-count">${community.members.length + 1} anggota</span></div><button class="outline-button" data-action="community-members">${icon("users")} Anggota</button></div>
    <div class="section-title-row"><h3>Pengumuman</h3><button class="quiet-button" data-action="new-announcement">＋ Tambah</button></div>
    <div class="announcement-list">${community.announcements.map((announcement, index) => `<article class="announcement-card"><span class="announcement-icon">${icon("bell")}</span><div><p class="eyebrow">PENGUMUMAN ${index + 1}</p><p>${escapeHtml(announcement)}</p><small>Diposting oleh ${escapeHtml(state.data.profile.displayName || state.account.username)}</small></div></article>`).join("") || '<p class="empty-note">Belum ada pengumuman.</p>'}</div>
  </section>`;
}

function renderProfile() {
  const profile = state.data.profile;
  setHeader("Profil pengguna", "RUANG PERSONALMU", routeButton("Edit profil", "edit-profile", "edit"), true);
  $("#page-view").innerHTML = `<section class="profile-page">
    <div class="profile-cover"><span class="cover-orb cover-orb-a"></span><span class="cover-orb cover-orb-b"></span></div>
    <div class="profile-main">
      <div class="profile-photo-wrap">${avatarMarkup(profile.displayName, profile.photo, "profile-photo", "#dcebe1")}<button data-action="change-avatar" class="photo-edit-button" aria-label="Ubah foto profil">${icon("edit")}</button></div>
      <div class="profile-heading"><div><h2>${escapeHtml(profile.displayName || profile.username)}</h2><p>@${escapeHtml(profile.username)}</p></div><span class="online-status-pill"><i></i>${escapeHtml(profile.status || "Tersedia")}</span></div>
      <div class="profile-bio"><p class="eyebrow">BIO</p><p>${escapeHtml(profile.bio || "Belum ada bio. Ceritakan sedikit tentang dirimu.")}</p></div>
      <div class="profile-meta"><span>${icon("lock")} Profil tersimpan di akun Magic Dove</span><span>${icon("chat")} Bergabung dengan Magic Dove</span></div>
    </div>
  </section>`;
}

function renderEditProfile() {
  const profile = state.data.profile;
  setHeader("Edit profil", "TUNJUKKAN DIRIMU", "", true);
  $("#page-view").innerHTML = `<section class="form-page">
    <button class="back-link" data-route="profile">${icon("back")} Kembali ke profil</button>
    <form id="profile-form" class="profile-edit-card">
      <div class="edit-photo-row">${avatarMarkup(profile.displayName, profile.photo, "edit-profile-photo", "#dcebe1")}<div><strong>Foto profil</strong><small>Jadikan profil terasa lebih personal.</small></div><button class="outline-button" type="button" data-action="change-avatar">${icon("image")} Ubah foto</button></div>
      <label for="profile-display-name">Nama tampilan</label><input id="profile-display-name" name="displayName" maxlength="32" required value="${escapeHtml(profile.displayName)}" />
      <label for="profile-username">Username</label><div class="username-field"><span>@</span><input id="profile-username" name="username" minlength="3" maxlength="24" pattern="[A-Za-z0-9._\\x2d]+" required value="${escapeHtml(profile.username)}" /></div>
      <label for="profile-bio">Bio</label><textarea id="profile-bio" name="bio" rows="3" maxlength="160" placeholder="Sedikit tentang dirimu...">${escapeHtml(profile.bio || "")}</textarea>
      <div class="form-actions"><button type="button" class="outline-button" data-route="profile">Batal</button><button type="submit" class="primary-button">Simpan perubahan <span>↗</span></button></div>
      <p class="form-error" id="profile-error" role="alert"></p>
    </form>
  </section>`;
}

const settingItems = [
  ["privacy", "Privasi", "Atur siapa yang dapat melihat informasi dan aktivitasmu.", "privacy"],
  ["security", "Keamanan", "Pantau perangkat dan keamanan akun.", "shield"],
  ["notifications", "Notifikasi", "Atur pemberitahuan pesan, grup, dan panggilan.", "bell"],
  ["chat", "Chat", "Atur tampilan, arsip, dan riwayat percakapan.", "chat"],
  ["theme", "Tema", "Pilih mode terang, gelap, atau otomatis.", "theme"],
  ["wallpaper", "Wallpaper", "Pilih suasana latar untuk percakapan.", "image"],
  ["storage", "Penyimpanan", "Lihat dan kelola media di perangkat ini.", "storage"],
  ["language", "Bahasa", "Pilih bahasa tampilan aplikasi.", "language"],
  ["help", "Bantuan", "Panduan dan jawaban untuk pertanyaan umum.", "help"],
  ["about", "Tentang aplikasi", "Informasi tentang Magic Dove.", "info"],
  ["logout", "Keluar akun", "Akhiri sesi Magic Dove di perangkat ini.", "logout"],
];

function renderSettings() {
  setHeader("Pengaturan", "PREFERENSI MAGIC DOVE", "", true);
  $("#page-view").innerHTML = `<section class="settings-page"><div class="page-intro settings-intro"><div><p class="eyebrow">RUANGMU, CARA-MU</p><h2>Atur kenyamanan<br /><em>percakapanmu.</em></h2></div>${avatarMarkup(state.data.profile.displayName, state.data.profile.photo, "settings-avatar", "#dcebe1")}</div>
    <div class="settings-list">${settingItems.map(([id, title, description, glyph]) => `<button class="settings-row" data-route="${id === "logout" ? "logout" : `settings:${id}`}"><span class="settings-glyph ${id === "logout" ? "danger" : ""}">${icon(glyph)}</span><span class="settings-row-copy"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(description)}</small></span><span class="settings-chevron">›</span></button>`).join("")}</div>
  </section>`;
}

function optionField(label, key, values, names) {
  const current = state.data.preferences.privacy[key];
  return `<label class="setting-control"><span><strong>${escapeHtml(label)}</strong><small>Atur preferensi ${escapeHtml(label.toLowerCase())}.</small></span><select data-pref="privacy.${key}">${values.map((value, index) => `<option value="${value}"${current === value ? " selected" : ""}>${escapeHtml(names[index])}</option>`).join("")}</select></label>`;
}

function toggleField(label, description, key, section = "privacy") {
  const checked = Boolean(state.data.preferences[section][key]);
  return `<label class="setting-control"><span><strong>${escapeHtml(label)}</strong><small>${escapeHtml(description)}</small></span><input class="switch-input" type="checkbox" data-pref="${section}.${key}"${checked ? " checked" : ""} /><i class="switch-ui"></i></label>`;
}

function settingSubheader(title, description, route = "settings") {
  setHeader(title, description.toUpperCase(), "", true);
  return `<button class="back-link" data-route="${route}">${icon("back")} Kembali ke ${route === "settings" ? "pengaturan" : "percakapan"}</button>`;
}

function renderPrivacySettings() {
  const p = state.data.preferences.privacy;
  return `${settingSubheader("Privasi", "KONTROL INFORMASI PRIBADIMU")}<section class="settings-detail-card">
    ${optionField("Terakhir dilihat", "lastSeen", ["everyone", "contacts", "nobody"], ["Semua orang", "Kontak saya", "Tidak ada"])}
    ${optionField("Foto profil", "profilePhoto", ["everyone", "contacts", "nobody"], ["Semua orang", "Kontak saya", "Tidak ada"])}
    ${optionField("Info bio", "about", ["everyone", "contacts", "nobody"], ["Semua orang", "Kontak saya", "Tidak ada"])}
    ${optionField("Status", "status", ["everyone", "contacts", "nobody"], ["Semua orang", "Kontak saya", "Tidak ada"])}
    ${toggleField("Konfirmasi dibaca", "Tampilkan tanda pesan telah dibaca.", "readReceipts")}
    ${optionField("Grup yang dapat menambahkan", "groupAdd", ["everyone", "contacts"], ["Semua orang", "Kontak saya"])}
    <div class="setting-control setting-static"><span><strong>Pesan sementara</strong><small>Belum tersedia.</small></span></div>
    <button class="setting-control setting-click-row" data-action="manage-blocked"><span><strong>Daftar diblokir</strong><small>${p.blocked.length} kontak diblokir</small></span><span class="settings-chevron">›</span></button>
  </section>`;
}

function renderSecuritySettings() {
  return `${settingSubheader("Keamanan", "LINDUNGI AKUNMU")}<section class="settings-detail-card">
    <article class="security-info">${icon("lock")}<div><strong>Keamanan koneksi</strong><p>Cookie sesi dilindungi HttpOnly dan permintaan perubahan memakai token CSRF. Enkripsi ujung-ke-ujung belum tersedia; gunakan HTTPS saat aplikasi dipasang di jaringan.</p></div></article>
    <div class="setting-control setting-static"><span><strong>Notifikasi keamanan dan perangkat aktif</strong><small>Belum tersedia.</small></span></div>
  </section>`;
}

function renderNotificationSettings() {
  const n = state.data.preferences.notifications;
  return `${settingSubheader("Notifikasi", "TETAP TERHUBUNG TANPA TERGANGGU")}<section class="settings-detail-card">
    ${toggleField("Notifikasi", "Aktifkan atau nonaktifkan semua notifikasi.", "enabled", "notifications")}
    ${toggleField("Pesan", "Pemberitahuan untuk chat pribadi.", "messages", "notifications")}
    ${toggleField("Grup", "Pemberitahuan untuk percakapan grup.", "groups", "notifications")}
    ${toggleField("Panggilan", "Pemberitahuan panggilan masuk.", "calls", "notifications")}
    ${toggleField("Suara notifikasi", "Putar suara saat ada pesan baru.", "sound", "notifications")}
    ${toggleField("Pratinjau pesan", "Tampilkan cuplikan isi pesan.", "previews", "notifications")}
    <p class="setting-status">${n.enabled ? "Notifikasi aktif di perangkat ini." : "Semua notifikasi dinonaktifkan."}</p>
  </section>`;
}

function renderChatSettings() {
  const chat = state.data.preferences.chat;
  const archived = state.data.archivedChats.length;
  return `${settingSubheader("Pengaturan chat", "ATUR CARA KAMU MENGOBROL")}<section class="settings-detail-card">
    <label class="setting-control"><span><strong>Ukuran teks</strong><small>Atur kenyamanan membaca pesan.</small></span><select data-pref="chat.textSize">${["small", "normal", "large"].map((size) => `<option value="${size}"${chat.textSize === size ? " selected" : ""}>${size === "small" ? "Kecil" : size === "large" ? "Besar" : "Normal"}</option>`).join("")}</select></label>
    <button class="setting-control setting-click-row" data-route="settings:wallpaper"><span><strong>Wallpaper chat</strong><small>Pilih latar percakapan saat ini.</small></span><span class="tag">${escapeHtml(chat.wallpaper)}</span></button>
    <button class="setting-control setting-click-row" data-action="toggle-archive"><span><strong>Arsip chat</strong><small>${archived} percakapan diarsipkan.</small></span><span class="settings-chevron">›</span></button>
    <div class="setting-control setting-static"><span><strong>Backup dan hapus riwayat</strong><small>Belum tersedia.</small></span></div>
  </section>`;
}

function renderThemeSettings() {
  const theme = state.data.preferences.theme;
  return `${settingSubheader("Tema", "PILIH SUASANA RUANGMU")}<section class="theme-settings">
    <div class="theme-choice-grid">${[["light", "Terang", "Cerah dan bersih"], ["dark", "Gelap", "Nyaman di malam hari"], ["system", "Otomatis", "Ikuti pengaturan perangkat"]].map(([value, name, copy]) => `<button class="theme-choice${theme.mode === value ? " selected" : ""}" data-action="set-theme" data-value="${value}"><span class="theme-preview theme-${value}"><i></i><i></i><i></i></span><strong>${name}</strong><small>${copy}</small>${theme.mode === value ? '<span class="selected-check">✓</span>' : ""}</button>`).join("")}</div>
    <div class="settings-detail-card"><p class="control-heading">Warna aksen</p><div class="accent-options">${["#168a67", "#6477d8", "#c46b8b", "#d18b36", "#4b8e9a"].map((color) => `<button class="accent-dot${theme.accent === color ? " selected" : ""}" style="--swatch:${color}" data-action="set-accent" data-value="${color}" aria-label="Pilih aksen ${color}"></button>`).join("")}</div></div>
    <div class="theme-demo"><p class="eyebrow">PRATINJAU</p><div class="preview-chat"><span>${avatarMarkup("Teman", "", "preview-avatar", "#dcebe1")}</span><div><strong>Teman baik</strong><small>Obrolan terasa dekat ✨</small></div><span class="preview-bubble">Hai!</span></div></div>
  </section>`;
}

function renderWallpaperSettings() {
  const selected = state.data.preferences.chat.wallpaper;
  return `${settingSubheader("Wallpaper chat", "PILIH LATAR FAVORITMU", "settings:chat")}<section class="wallpaper-settings"><p>Pilih latar untuk percakapanmu. Pilihan ini langsung tersimpan.</p><div class="wallpaper-grid">${[["mist", "Kabut pagi"], ["garden", "Taman"], ["sand", "Pasir hangat"], ["night", "Malam tenang"], ["paper", "Kertas"], ["mint", "Mint"]].map(([value, title]) => `<button class="wallpaper-choice wallpaper-${value}${selected === value ? " selected" : ""}" data-action="set-wallpaper" data-value="${value}"><span>${selected === value ? "✓" : ""}</span><strong>${title}</strong></button>`).join("")}</div></section>`;
}

function mediaSummary() {
  const entries = [];
  for (const type of ["contacts", "groups"]) {
    for (const thread of state.data[type]) {
      for (const message of thread.messages) if (message.attachment) entries.push({ ...message.attachment, threadName: thread.name, threadType: type, threadId: thread.id, messageId: message.id });
    }
  }
  return entries;
}

function renderStorageSettings() {
  return `${settingSubheader("Penyimpanan", "KELOLA MEDIA AKUN")}<section class="storage-page"><div class="settings-detail-card"><p>Ringkasan penggunaan penyimpanan dan penghapusan media belum tersedia.</p></div></section>`;
}

function renderLanguageSettings() {
  return `${settingSubheader("Bahasa", "BAHASA TAMPILAN")}<section class="settings-detail-card"><label class="setting-control"><span><strong>Bahasa aplikasi</strong><small>Pilih bahasa untuk preferensi akun ini.</small></span><select data-pref="language"><option value="id"${state.data.preferences.language === "id" ? " selected" : ""}>Bahasa Indonesia</option><option value="en"${state.data.preferences.language === "en" ? " selected" : ""}>English</option></select></label><p class="setting-status">Preferensi bahasa tersimpan di akunmu.</p></section>`;
}

function renderHelpSettings() {
  return `${settingSubheader("Bantuan", "KAMI SIAP MEMBANTU")}<section class="help-page">
    <div class="help-hero"><span>${icon("help")}</span><h2>Ada yang bisa<br />kami bantu?</h2><p>Temukan jawaban atau kirim pesan kepada tim kami.</p></div>
    <div class="help-link-list"><a href="https://faq.whatsapp.com/" target="_blank" rel="noreferrer">${icon("help")}<span><strong>Pusat bantuan</strong><small>Panduan umum dan cara menggunakan chat.</small></span>↗</a><a href="#faq" data-action="focus-faq">${icon("chat")}<span><strong>Pertanyaan umum</strong><small>Jawaban untuk hal yang sering ditanyakan.</small></span>⌄</a><a href="mailto:support@magicdove.example?subject=Bantuan%20Magic%20Dove">${icon("bell")}<span><strong>Hubungi dukungan</strong><small>Kirim email ke tim dukungan.</small></span>↗</a><button data-action="report-problem">${icon("shield")}<span><strong>Laporkan masalah</strong><small>Beri tahu kami apa yang perlu diperbaiki.</small></span>↗</button></div>
    <div id="faq" class="faq-list"><details><summary>Apakah chat tersinkron ke perangkat lain?</summary><p>Ya, akun dan chat tersimpan pada database server Magic Dove. Sesi lain perlu masuk menggunakan username dan sandi.</p></details><details><summary>Bagaimana cara mengubah tema?</summary><p>Buka Pengaturan lalu pilih Tema untuk mode terang, gelap, atau otomatis.</p></details><details><summary>Apakah panggilan sudah terhubung?</summary><p>Panggilan suara/video belum tersedia.</p></details></div>
  </section>`;
}

function renderAboutSettings() {
  return `${settingSubheader("Tentang Magic Dove", "RUANG OBROLAN YANG TERASA DEKAT")}<section class="about-page"><div class="about-mark"><span class="brand-mark"><span></span><span></span></span></div><h2>magic <b>dove</b></h2><p class="about-version">Versi 1.0 · Pengembangan lokal</p><p>Magic Dove menggunakan API FastAPI dan database PostgreSQL lokal. Panggilan real-time dan enkripsi ujung-ke-ujung belum tersedia.</p><div class="about-links"><button data-action="open-help">Pusat bantuan <span>↗</span></button><button data-action="open-privacy">Kebijakan privasi <span>↗</span></button></div><small>Dibuat dengan perhatian, untuk percakapan yang berarti.</small></section>`;
}

function renderSettingsRoute(route) {
  const section = route.split(":")[1];
  let html;
  if (section === "privacy") html = renderPrivacySettings();
  else if (section === "security") html = renderSecuritySettings();
  else if (section === "notifications") html = renderNotificationSettings();
  else if (section === "chat") html = renderChatSettings();
  else if (section === "theme") html = renderThemeSettings();
  else if (section === "wallpaper") html = renderWallpaperSettings();
  else if (section === "storage") html = renderStorageSettings();
  else if (section === "language") html = renderLanguageSettings();
  else if (section === "help") html = renderHelpSettings();
  else if (section === "about") html = renderAboutSettings();
  else html = renderSettings();
  $("#page-view").innerHTML = `<section class="settings-subpage">${html}</section>`;
}

function renderLogout() {
  setHeader("Keluar akun", "AKHIRI SESI MAGIC DOVE", "", true);
  $("#page-view").innerHTML = `<section class="logout-page"><div class="logout-illustration">${icon("logout")}</div><p class="eyebrow">SAMPAI JUMPA LAGI</p><h2>Yakin ingin<br />keluar?</h2><p>Sesi ${escapeHtml(state.data.profile.displayName || state.account.username)} akan diakhiri di perangkat ini.</p><div class="form-actions"><button class="outline-button" data-route="settings">Batal</button><button class="danger-button" data-action="confirm-logout">Ya, keluar</button></div></section>`;
}

function setPageMeta(route) {
  const routeType = route.split(":")[0];
  $("#workspace").classList.toggle("mobile-thread-open", routeType === "chat" || routeType === "group");
  $("#workspace").classList.toggle("settings-route", routeType === "settings" || routeType === "profile" || routeType === "edit-profile" || routeType === "logout");
}

function renderPage() {
  if (!state.account || !state.data) return;
  document.body.dataset.textSize = state.data.preferences.chat.textSize || "normal";
  setPageMeta(state.route);
  renderSidebar();
  const route = state.route;
  if (route === "chats") renderChatsHome();
  else if (route === "status") renderStatus();
  else if (route === "communities") renderCommunities();
  else if (route.startsWith("community:")) renderCommunity(route.split(":")[1]);
  else if (route === "profile") renderProfile();
  else if (route === "edit-profile") renderEditProfile();
  else if (route === "settings") renderSettings();
  else if (route.startsWith("settings:")) renderSettingsRoute(route);
  else if (route.startsWith("chat:")) renderChat("chat", route.split(":")[1]);
  else if (route.startsWith("group:")) renderChat("group", route.split(":")[1]);
  else if (route.startsWith("chat-info:")) renderThreadInfo("chat", route.split(":")[1]);
  else if (route.startsWith("group-info:")) renderThreadInfo("group", route.split(":")[1]);
  else if (route === "logout") renderLogout();
  else navigate("chats", false);
}

function navigate(route, push = true) {
  if (!route) return;
  if (route === "intro" || route === "login" || route === "register") {
    state.route = route;
    $("#intro-screen").classList.toggle("is-hidden", route !== "intro");
    $("#auth-screen").classList.toggle("is-hidden", route === "intro");
    $("#app-screen").classList.add("is-hidden");
    if (route === "login" || route === "register") setAuthMode(route);
  } else {
    if (!state.account) return navigate("login");
    state.route = route;
    $("#intro-screen").classList.add("is-hidden");
    $("#auth-screen").classList.add("is-hidden");
    $("#app-screen").classList.remove("is-hidden");
    renderPage();
  }
  if (push) history.pushState({ route }, "", `#${encodeURIComponent(route)}`);
}

function notify(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("visible"), 2800);
}

function showDialog(content, className = "") {
  const dialog = $("#dialog");
  dialog.className = `app-dialog ${className}`;
  dialog.innerHTML = `<button class="dialog-close" data-action="close-dialog" aria-label="Tutup">×</button>${content}`;
  dialog.showModal();
}

async function openThread(type, id) {
  const thread = threadData(type, id);
  if (!thread) return;
  try {
    const response = await apiRequest(`/api/chats/${encodeURIComponent(id)}/messages`);
    thread.messages = response.messages.map(mapApiMessage);
    thread.unread = 0;
  } catch (error) {
    notify(error.message || "Pesan tidak dapat dimuat.");
    return;
  }
  navigate(`${type}:${id}`);
  apiRequest(`/api/chats/${encodeURIComponent(id)}/read`, { method: "POST" })
    .catch((error) => notify(error.message || "Status pesan belum dapat diperbarui."));
}

async function addMessage(type, id, message) {
  const thread = threadData(type, id);
  if (!thread) return false;
  try {
    const attachmentIds = message.attachment?.id ? [message.attachment.id] : [];
    const response = await apiRequest(`/api/chats/${encodeURIComponent(id)}/messages`, {
      method: "POST",
      body: { content: message.text || "", attachment_ids: attachmentIds },
    });
    upsertMessage(thread, mapApiMessage(response.message));
    renderPage();
    return true;
  } catch (error) {
    notify(error.message || "Pesan tidak dapat dikirim.");
    return false;
  }
}

async function sendMessage(form) {
  const text = String(new FormData(form).get("text") || "").trim();
  if (!text) return;
  await addMessage(form.dataset.threadType, form.dataset.threadId, { text });
}

function connectRealtime() {
  if (!state.account) return;
  clearTimeout(state.reconnectTimer);
  state.websocket?.close();
  let socketUrl;
  if (API_BASE) {
    const apiUrl = new URL(API_BASE);
    apiUrl.protocol = apiUrl.protocol === "https:" ? "wss:" : "ws:";
    apiUrl.pathname = "/ws";
    apiUrl.search = "";
    apiUrl.hash = "";
    socketUrl = apiUrl.toString();
  } else {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    socketUrl = `${protocol}//${location.host}/ws`;
  }
  const socket = new WebSocket(socketUrl);
  state.websocket = socket;
  socket.addEventListener("message", (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch (error) {
      console.error("Event realtime tidak valid.", error);
      return;
    }
    if (payload.type === "message.new") {
      const thread = threadData(payload.message.chat_type === "group" ? "group" : "chat", payload.chat_id);
      const target = thread || [...state.data.contacts, ...state.data.groups].find((item) => item.id === payload.chat_id);
      if (!target) return;
      upsertMessage(target, mapApiMessage(payload.message));
      const isOpen = state.route.endsWith(`:${payload.chat_id}`);
      if (!isOpen && !payload.message.mine) target.unread += 1;
      renderSidebar();
      if (isOpen || state.route === "chats") renderPage();
    } else if (payload.type === "presence" && payload.user) {
      const contact = state.data.contacts.find((item) => item.userId === payload.user.id);
      if (contact) {
        contact.online = payload.presence === "online";
        renderSidebar();
        if (state.route === `chat:${contact.id}`) renderPage();
      }
    }
  });
  socket.addEventListener("close", () => {
    if (state.websocket !== socket || !state.account) return;
    state.reconnectTimer = setTimeout(connectRealtime, 1500);
  });
  socket.addEventListener("error", () => socket.close());
}

function openNewChatDialog() {
  showDialog(`<p class="eyebrow">MULAI MENGOBROL</p><h2>Chat baru</h2><p class="dialog-copy">Cari akun Magic Dove dengan username atau nama tampilan.</p>
    <label for="new-chat-search">Cari teman</label><input id="new-chat-search" type="search" autocomplete="off" placeholder="Contoh: @dove_arya atau nama teman" />
    <div id="new-chat-results" class="friend-search-results" aria-live="polite"><p class="search-result-empty">Ketik username atau nama tampilan untuk mencari.</p></div>`, "compact-dialog");
  $("#new-chat-search")?.focus();
}

async function renderNewChatResults(searchValue) {
  const results = $("#new-chat-results");
  if (!results) return;
  const requestId = ++state.searchRequest;
  const query = String(searchValue || "").trim().toLocaleLowerCase();
  if (!query) {
    results.innerHTML = '<p class="search-result-empty">Ketik username atau nama tampilan untuk mencari.</p>';
    return;
  }
  if (query === "@") {
    results.innerHTML = '<p class="search-result-empty">Masukkan username setelah tanda @.</p>';
    return;
  }
  try {
    results.innerHTML = '<p class="search-result-empty">Mencari akun…</p>';
    const response = await apiRequest(`/api/users/search?q=${encodeURIComponent(query)}`);
    if (requestId !== state.searchRequest || !$("#new-chat-results")) return;
    const matches = response.users.map((user) => {
      const existing = state.data.contacts.find((contact) => contact.userId === user.id);
      const name = user.display_name || user.username;
      return `<button type="button" class="friend-search-result" data-action="chat-with-user" data-user-id="${escapeHtml(user.id)}">
        ${avatarMarkup(name, user.avatar_url || "", "friend-search-avatar", "#dcebe1")}<span class="friend-search-copy"><strong>${escapeHtml(name)}</strong><small>@${escapeHtml(user.username)} · ${existing ? "Percakapan sudah ada" : "Pengguna Magic Dove"}</small></span><span class="friend-search-arrow">↗</span>
      </button>`;
    });
    results.innerHTML = matches.length
      ? matches.join("")
      : '<p class="search-result-empty">Tidak ada akun terdaftar yang cocok.</p>';
  } catch (error) {
    if ($("#new-chat-results")) results.innerHTML = `<p class="search-result-empty">${escapeHtml(error.message || "Pencarian gagal.")}</p>`;
  }
}

async function openUserChat(userId) {
  if (!userId || userId === state.account.id) return;
  try {
    const response = await apiRequest(`/api/contacts/${encodeURIComponent(userId)}`, { method: "POST" });
    const thread = mapApiChat(response.chat);
    const index = state.data.contacts.findIndex((contact) => contact.userId === thread.userId);
    if (index === -1) state.data.contacts.unshift(thread);
    else state.data.contacts[index] = { ...state.data.contacts[index], ...thread };
    $("#dialog").close();
    await openThread("chat", thread.id);
  } catch (error) {
    notify(error.message || "Chat tidak dapat dibuka.");
  }
}

async function openContactChat(contactId) {
  const contact = state.data.contacts.find((item) => item.id === contactId);
  if (!contact?.id) {
    if (contact?.userId) return openUserChat(contact.userId);
    notify("Kontak tidak tersedia.");
    return;
  }
  $("#dialog").close();
  await openThread("chat", contact.id);
}

function openGroupDialog() {
  showDialog(`<p class="eyebrow">KUMPULKAN TEMAN-TEMANMU</p><h2>Buat grup</h2><form id="new-group-form"><label>Nama grup<input name="name" required maxlength="80" placeholder="Contoh: Teman kuliah" /></label><label>Tentang grup<textarea name="about" maxlength="300" rows="3" placeholder="Cerita singkat tentang grup"></textarea></label><label>Pilih anggota<select name="members" multiple size="4">${state.data.contacts.filter((contact) => contact.userId).map((contact) => `<option value="${escapeHtml(contact.userId)}">${escapeHtml(contact.name)}</option>`).join("")}</select><small>Anggota grup harus sudah menjadi kontak.</small></label><button class="primary-button" type="submit">Buat grup <span>↗</span></button></form>`, "compact-dialog");
  $("#dialog input")?.focus();
}

function openCommunityDialog() {
  notify("Fitur komunitas belum tersedia di server Magic Dove.");
}

function openStatusDialog() {
  state.pendingStatusFile = null;
  showDialog(`<p class="eyebrow">BAGIKAN POTONGAN HARI INI</p><h2>Status baru</h2><form id="status-form"><label>Tulis kabar<textarea name="text" maxlength="280" rows="4" placeholder="Apa yang ingin kamu bagikan?"></textarea></label><button class="outline-button" type="button" data-action="choose-status-media">${icon("image")} Tambahkan foto atau video</button><p id="status-file-label" class="file-label">Belum ada media dipilih</p><div class="form-actions"><button type="button" class="outline-button" data-action="close-dialog">Batal</button><button type="submit" class="primary-button">Bagikan status <span>↗</span></button></div></form>`, "compact-dialog");
}

async function openStatusViewer(id) {
  const status = state.data.statuses.find((item) => item.id === id);
  if (!status) return;
  try {
    if (status.authorId === state.account.id) {
      const response = await apiRequest(`/api/statuses/${encodeURIComponent(id)}/views`);
      status.viewers = response.viewers;
    } else {
      await apiRequest(`/api/statuses/${encodeURIComponent(id)}/views`, { method: "POST" });
      if (!status.viewed) status.viewed = true;
    }
  } catch (error) {
    notify(error.message || "Status tidak dapat dibuka.");
    return;
  }
  const media = status.media?.kind === "image" ? `<img class="status-view-media" src="${escapeHtml(status.media.data)}" alt="Status ${escapeHtml(status.author)}" />`
    : status.media?.kind === "video" ? `<video class="status-view-media" controls autoplay src="${escapeHtml(status.media.data)}"></video>` : "";
  showDialog(`<div class="status-viewer">${media}<div class="status-viewer-overlay">${avatarMarkup(status.author, "", "status-avatar", "#dcebe1")}<strong>${escapeHtml(status.author)}</strong><small>${relativeTime(status.createdAt)}</small><p>${escapeHtml(status.text)}</p><div class="status-viewer-actions">${status.authorId === state.account.id ? `<span>${icon("user")} ${status.viewers.length} penonton</span>` : `<button class="primary-button" data-action="reply-status" data-author-id="${escapeHtml(status.authorId)}" data-status-text="${escapeHtml(status.text)}">${icon("chat")} Balas status</button>`}<button class="outline-button" data-action="close-dialog">Tutup</button></div></div></div>`, "status-dialog");
}

function openCommunityMembers() {
  const id = state.route.split(":")[1];
  const community = state.data.communities.find((item) => item.id === id);
  if (!community) return;
  const members = community.members.map((memberId) => state.data.contacts.find((contact) => contact.id === memberId)).filter(Boolean);
  showDialog(`<p class="eyebrow">KOMUNITAS</p><h2>Anggota · ${members.length + 1}</h2><div class="member-list"><div class="member-row">${avatarMarkup(state.data.profile.displayName, state.data.profile.photo, "member-avatar", "#dcebe1")}<span><strong>${escapeHtml(state.data.profile.displayName)}</strong><small>@${escapeHtml(state.account.username)} · Kamu</small></span><span class="tag">Admin</span></div>${members.map((member) => `<div class="member-row">${avatarMarkup(member.name, member.photo, "member-avatar", member.color)}<span><strong>${escapeHtml(member.name)}</strong><small>@${escapeHtml(member.username)}</small></span></div>`).join("")}</div><button class="outline-button" data-action="close-dialog">Selesai</button>`, "compact-dialog");
}

function openGroupMembers() {
  const [type, id] = state.route.split(":");
  if (type !== "group" && type !== "group-info") return;
  const group = state.data.groups.find((item) => item.id === id);
  if (!group) return;
  const members = group.members.map((memberId) => state.data.contacts.find((contact) => contact.userId === memberId)).filter(Boolean);
  showDialog(`<p class="eyebrow">INFO GRUP</p><h2>${escapeHtml(group.name)}</h2><p class="dialog-copy">${escapeHtml(group.about || "Obrolan bersama teman-teman.")}</p><div class="member-list">${members.map((member) => `<div class="member-row">${avatarMarkup(member.name, member.photo, "member-avatar", member.color)}<span><strong>${escapeHtml(member.name)}</strong><small>@${escapeHtml(member.username)}</small></span>${group.admins.includes(member.userId) ? '<span class="tag">Admin</span>' : group.role === "admin" ? `<button class="quiet-button" data-action="toggle-admin" data-group-id="${escapeHtml(id)}" data-member-id="${escapeHtml(member.userId)}">Jadikan admin</button>` : ""}</div>`).join("")}</div><button class="outline-button" data-action="add-group-member" data-group-id="${escapeHtml(id)}" ${group.role === "admin" ? "" : "disabled"}>${icon("plus")} Tambah anggota</button>`, "compact-dialog");
}

function openMemberPicker(groupId) {
  const group = state.data.groups.find((item) => item.id === groupId);
  if (!group) return;
  if (group.role !== "admin") return notify("Hanya admin yang dapat menambahkan anggota.");
  const available = state.data.contacts.filter((contact) => !group.members.includes(contact.userId));
  showDialog(`<p class="eyebrow">INFO GRUP</p><h2>Tambah anggota</h2>${available.length ? `<form id="add-member-form" data-group-id="${escapeHtml(groupId)}"><label>Pilih kontak<select name="member" required>${available.map((contact) => `<option value="${escapeHtml(contact.userId)}">${escapeHtml(contact.name)}</option>`).join("")}</select></label><button class="primary-button" type="submit">Tambahkan</button></form>` : '<p class="empty-note">Semua kontak sudah menjadi anggota.</p>'}`, "compact-dialog");
}

function setComposerText(text) {
  const input = $("#composer-input");
  if (input) {
    input.value = text;
    input.focus();
  }
}

function mediaKind(file) {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  return "document";
}

function sizeLabel(size) {
  return size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

async function uploadToChat(file) {
  if (!file) return;
  if (file.size > 20000000) {
    notify("Ukuran file maksimal 20 MB.");
    return;
  }
  const [type, id] = state.route.split(":");
  if (type !== "chat" && type !== "group") {
    notify("Buka percakapan sebelum melampirkan file.");
    return;
  }
  try {
    const kind = mediaKind(file);
    const formData = new FormData();
    formData.append("file", file);
    const response = await apiRequest("/api/uploads", { method: "POST", body: formData });
    const sent = await addMessage(type, id, {
      text: kind === "document" ? "" : file.name,
      attachment: {
        id: response.attachment.id,
        name: response.attachment.name,
        kind,
        size: response.attachment.size_bytes,
        sizeLabel: sizeLabel(response.attachment.size_bytes),
        data: response.attachment.url,
      },
    });
    if (!sent) notify("Lampiran terunggah, tetapi pesan belum terkirim.");
  } catch (error) {
    console.error("Lampiran tidak dapat ditambahkan.", error);
    notify(error.message || "Lampiran tidak dapat ditambahkan.");
  }
}

async function toggleVoiceRecording() {
  if (state.recorder) {
    state.recorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    notify("Perekam suara tidak tersedia di browser ini.");
    return;
  }
  try {
    const activeRoute = state.route;
    state.recorderStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.recorderChunks = [];
    state.recorder = new MediaRecorder(state.recorderStream);
    state.recorder.ondataavailable = (event) => {
      if (event.data.size) state.recorderChunks.push(event.data);
    };
    state.recorder.onstop = async () => {
      const blob = new Blob(state.recorderChunks, { type: state.recorder.mimeType || "audio/webm" });
      state.recorderStream?.getTracks().forEach((track) => track.stop());
      const [type, id] = activeRoute.split(":");
      state.recorder = null;
      state.recorderStream = null;
      if (blob.size > 20000000) {
        notify("Rekaman terlalu besar untuk diunggah.");
        renderPage();
        return;
      }
      try {
        const file = new File([blob], "pesan-suara.weba", { type: "audio/webm" });
        const formData = new FormData();
        formData.append("file", file);
        const uploaded = await apiRequest("/api/uploads", { method: "POST", body: formData });
        await addMessage(type, id, {
          text: "Pesan suara",
          attachment: {
            id: uploaded.attachment.id,
            name: uploaded.attachment.name,
            kind: "voice",
            size: uploaded.attachment.size_bytes,
            sizeLabel: sizeLabel(uploaded.attachment.size_bytes),
            data: uploaded.attachment.url,
          },
        });
      } catch (error) {
        console.error("Rekaman suara tidak dapat disimpan.", error);
        notify(error.message || "Rekaman suara tidak dapat disimpan.");
      }
    };
    state.recorder.start();
    renderPage();
  } catch (error) {
    console.error("Mikrofon tidak dapat diakses.", error);
    notify("Izinkan akses mikrofon untuk merekam pesan suara.");
  }
}

async function changeAvatar(file) {
  if (!file) return;
  if (!file.type.startsWith("image/") || file.size > 4000000) {
    notify("Pilih gambar PNG, JPEG, atau WebP dengan ukuran maksimal 4 MB.");
    return;
  }
  try {
    const formData = new FormData();
    formData.append("file", file);
    const response = await apiRequest("/api/me/avatar", { method: "POST", body: formData });
    state.data.profile.photo = response.user.avatar_url || "";
    renderPage();
    notify("Foto profil berhasil diperbarui.");
  } catch (error) {
    notify(error.message || "Foto profil tidak dapat diperbarui.");
  }
}

function openReportDialog() {
  showDialog(`<p class="eyebrow">BANTU MAGIC DOVE MENJADI LEBIH BAIK</p><h2>Laporkan masalah</h2><form id="report-form"><label>Jenis masalah<select name="category"><option>Masalah aplikasi</option><option>Masalah akun</option><option>Saran fitur</option></select></label><label>Ceritakan detailnya<textarea name="details" required rows="4" maxlength="600" placeholder="Apa yang terjadi?"></textarea></label><button class="primary-button" type="submit">Kirim laporan <span>↗</span></button></form>`, "compact-dialog");
}

function handleAction(action, target) {
  const value = target.dataset.value;
  const id = target.dataset.id;
  const routeParts = state.route.split(":");
  if (action === "new-chat") openNewChatDialog();
  else if (action === "chat-with-user") openUserChat(target.dataset.userId);
  else if (action === "open-contact") openContactChat(target.dataset.contactId);
  else if (action === "new-group") openGroupDialog();
  else if (action === "new-community") openCommunityDialog();
  else if (action === "add-status") openStatusDialog();
  else if (action === "view-status") openStatusViewer(target.dataset.statusId);
  else if (action === "status-viewers") openStatusViewer(target.dataset.statusId);
  else if (action === "thread-info") navigate(routeParts[0] === "group" ? `group-info:${routeParts[1]}` : `chat-info:${routeParts[1]}`);
  else if (action === "call" || action === "video-call" || action === "group-call") notify("Panggilan suara/video belum tersedia.");
  else if (action === "search-messages") { state.searchMessages = !state.searchMessages; renderPage(); }
  else if (action === "toggle-stickers") { state.stickerPicker = !state.stickerPicker; renderPage(); }
  else if (action === "send-sticker") addMessage(routeParts[0], routeParts[1], { mine: true, text: value, sticker: true });
  else if (action === "attach") $("#media-input").click();
  else if (action === "record-voice") toggleVoiceRecording();
  else if (action === "new-announcement" || action === "community-members") notify("Fitur komunitas belum tersedia di server Magic Dove.");
  else if (action === "group-members") openGroupMembers();
  else if (action === "add-group-member") openMemberPicker(target.dataset.groupId);
  else if (action === "toggle-admin") {
    const group = state.data.groups.find((item) => item.id === target.dataset.groupId);
    if (group) updateGroupRole(group, target.dataset.memberId);
  }
  else if (action === "reply-status") {
    const contact = state.data.contacts.find((item) => item.userId === target.dataset.authorId);
    $("#dialog").close();
    if (!contact) return notify("Kontak tidak tersedia.");
    openUserChat(contact.userId);
    setTimeout(() => setComposerText(`Membalas status: ${target.dataset.statusText} — `), 50);
  }
  else if (action === "change-avatar") $("#avatar-input").click();
  else if (action === "choose-status-media") $("#status-input").click();
  else if (action === "close-dialog") $("#dialog").close();
  else if (action === "logout") navigate("logout");
  else if (action === "confirm-logout") confirmLogout();
  else if (action === "mobile-back") mobileBack();
  else if (action === "set-theme") {
    state.data.preferences.theme.mode = value;
    persistTheme();
    renderPage();
  }
  else if (action === "set-accent") {
    state.data.preferences.theme.accent = value;
    persistTheme();
    renderPage();
  }
  else if (action === "set-wallpaper") {
    setWallpaper(value);
  }
  else if (action === "toggle-archive") {
    const archived = state.data.archivedChats.length;
    showDialog(`<p class="eyebrow">RIWAYAT CHAT</p><h2>Arsip percakapan</h2><div class="member-list">${state.data.contacts.map((contact) => `<label class="archive-row"><input type="checkbox" data-archive-id="${escapeHtml(contact.id)}"${state.data.archivedChats.includes(contact.id) ? " checked" : ""} /><span><strong>${escapeHtml(contact.name)}</strong><small>${escapeHtml(contact.messages.at(-1)?.text || "Belum ada pesan")}</small></span></label>`).join("")}</div><p class="dialog-copy">${archived} chat saat ini diarsipkan.</p>`, "compact-dialog");
  }
  else if (action === "archive-thread") {
    setChatArchived(target.dataset.threadId, true);
  }
  else if (action === "block-thread") {
    const contact = state.data.contacts.find((item) => item.id === target.dataset.threadId);
    if (contact?.userId) setBlocked(contact.userId, true);
  }
  else if (action === "unblock") setBlocked(target.dataset.userId, false);
  else if (["clear-thread", "backup-chat", "clear-history", "confirm-clear-history", "delete-media", "clear-media", "clear-sessions"].includes(action)) notify("Pengelolaan riwayat dan sesi belum tersedia.");
  else if (action === "manage-blocked") manageBlocked();
  else if (action === "report-problem") notify("Pengiriman laporan belum tersedia.");
  else if (action === "focus-faq") $("#faq")?.scrollIntoView({ behavior: "smooth" });
  else if (action === "open-help") navigate("settings:help");
  else if (action === "open-privacy") navigate("settings:privacy");
  else if (action === "file-unavailable") notify("Dokumen ini hanya tersimpan sebagai informasi lampiran lokal.");
  else if (action === "edit-profile") navigate("edit-profile");
}

function manageBlocked() {
  const blocked = state.data.preferences.privacy.blocked;
  showDialog(`<p class="eyebrow">PENGATURAN PRIVASI</p><h2>Daftar diblokir</h2><div class="member-list">${blocked.length ? blocked.map((user) => `<div class="member-row"><span class="member-avatar">${escapeHtml(initials(user.username))}</span><span><strong>@${escapeHtml(user.username)}</strong><small>Tidak dapat menghubungimu</small></span><button class="quiet-button" data-action="unblock" data-user-id="${escapeHtml(user.id)}">Buka blokir</button></div>`).join("") : '<p class="empty-note">Belum ada akun yang diblokir.</p>'}</div><form id="block-form"><label>Blokir username<input name="username" placeholder="username" required /></label><button class="outline-button">Blokir</button></form>`, "compact-dialog");
}

async function setBlocked(userId, blocked) {
  if (!userId) return;
  try {
    await apiRequest(`/api/users/${encodeURIComponent(userId)}/block`, { method: blocked ? "POST" : "DELETE" });
    const response = await apiRequest("/api/users/blocked");
    state.data.preferences.privacy.blocked = response.users.map((user) => ({ id: user.id, username: user.username }));
    const dialogWasOpen = $("#dialog").open;
    if (dialogWasOpen) $("#dialog").close();
    renderPage();
    if (dialogWasOpen) manageBlocked();
    notify(blocked ? "Akun diblokir." : "Akun dibuka blokirnya.");
  } catch (error) {
    notify(error.message || "Pengaturan blokir tidak dapat diperbarui.");
  }
}

async function setChatArchived(chatId, archived) {
  try {
    await apiRequest(`/api/chats/${encodeURIComponent(chatId)}/membership`, {
      method: "PATCH",
      body: { is_archived: archived },
    });
    const thread = [...state.data.contacts, ...state.data.groups].find((item) => item.id === chatId);
    if (thread) thread.archived = archived;
    state.data.archivedChats = [...state.data.contacts, ...state.data.groups]
      .filter((item) => item.archived)
      .map((item) => item.id);
    if (archived && state.route.endsWith(`:${chatId}`)) navigate("chats");
    else renderPage();
    notify(archived ? "Percakapan diarsipkan." : "Percakapan dikeluarkan dari arsip.");
  } catch (error) {
    notify(error.message || "Status arsip tidak dapat diperbarui.");
  }
}

async function setWallpaper(value) {
  try {
    await apiRequest("/api/me/preferences", { method: "PATCH", body: { wallpaper: value } });
    state.data.preferences.chat.wallpaper = value;
    renderPage();
    notify("Wallpaper percakapan diperbarui.");
  } catch (error) {
    notify(error.message || "Wallpaper tidak dapat disimpan.");
  }
}

async function updateGroupRole(group, memberId) {
  try {
    await apiRequest(`/api/chats/${encodeURIComponent(group.id)}/members/${encodeURIComponent(memberId)}`, {
      method: "PATCH",
      body: { role: "admin" },
    });
    if (!group.admins.includes(memberId)) group.admins.push(memberId);
    openGroupMembers();
  } catch (error) {
    notify(error.message || "Peran anggota tidak dapat diperbarui.");
  }
}

async function confirmLogout() {
  try {
    await apiRequest("/api/auth/logout", { method: "POST" });
  } catch (error) {
    notify(error.message || "Tidak dapat keluar dari akun.");
    return;
  }
  clearTimeout(state.reconnectTimer);
  state.websocket?.close();
  state.websocket = null;
  state.account = null;
  state.data = null;
  state.route = "intro";
  setTheme("system");
  history.pushState({ route: "intro" }, "", "#intro");
  renderShell();
}

function mobileBack() {
  if ($("#workspace").classList.contains("mobile-thread-open")) navigate("chats");
  else if (state.route.startsWith("chat-info:")) navigate(`chat:${state.route.split(":")[1]}`);
  else if (state.route.startsWith("group-info:")) navigate(`group:${state.route.split(":")[1]}`);
  else if (state.route.startsWith("settings:")) navigate("settings");
  else if (state.route.startsWith("community:")) navigate("communities");
  else if (state.route === "edit-profile") navigate("profile");
  else navigate("chats");
}

function renderShell() {
  const intro = state.route === "intro";
  const auth = state.route === "login" || state.route === "register";
  $("#intro-screen").classList.toggle("is-hidden", !intro);
  $("#auth-screen").classList.toggle("is-hidden", !auth);
  $("#app-screen").classList.toggle("is-hidden", intro || auth);
  if (auth) setAuthMode(state.route);
  if (!intro && !auth && state.account) renderPage();
}

function handleSubmit(event) {
  const form = event.target;
  event.preventDefault();
  if (form.id === "login-form") login(form);
  else if (form.id === "register-form") register(form);
  else if (form.id === "message-form") sendMessage(form);
  else if (form.id === "new-group-form") createGroup(form);
  else if (form.id === "status-form") createStatus(form);
  else if (form.id === "profile-form") saveProfile(form);
  else if (form.id === "add-member-form") addGroupMember(form);
  else if (form.id === "report-form") {
    $("#dialog").close();
    notify("Pengiriman laporan belum tersedia.");
  }
  else if (form.id === "block-form") blockUsername(form);
}

async function login(form) {
  const errorBox = $("#login-error");
  const values = new FormData(form);
  const username = String(values.get("username") || "").trim();
  const password = String(values.get("password") || "");
  errorBox.textContent = "";
  try {
    const response = await apiRequest("/api/auth/login", {
      method: "POST",
      body: { username, password },
    });
    state.csrfToken = response.csrf_token || "";
    await enterApp(response.user);
  } catch (error) {
    if (error.status !== 401 && error.status !== 422) console.error("Gagal masuk.", error);
    errorBox.textContent = error.message || "Tidak dapat masuk.";
  }
}

async function register(form) {
  const errorBox = $("#register-error");
  const values = new FormData(form);
  const username = String(values.get("username") || "").trim();
  const password = String(values.get("password") || "");
  const confirmation = String(values.get("confirmPassword") || "");
  const displayName = String(values.get("displayName") || "").trim();
  errorBox.textContent = "";
  if (!/^[A-Za-z0-9._-]{3,24}$/.test(username)) return errorBox.textContent = "Username 3–24 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.";
  if (password.length < 8) return errorBox.textContent = "Sandi minimal 8 karakter.";
  if (password !== confirmation) return errorBox.textContent = "Konfirmasi sandi belum cocok.";
  try {
    const response = await apiRequest("/api/auth/register", {
      method: "POST",
      body: { username, display_name: displayName, password },
    });
    state.csrfToken = response.csrf_token || "";
    await enterApp(response.user);
  } catch (error) {
    if (error.status !== 409 && error.status !== 422) console.error("Gagal mendaftar.", error);
    errorBox.textContent = error.message || "Akun tidak dapat dibuat.";
  }
}

async function enterApp(user) {
  try {
    const response = await apiRequest("/api/me");
    await loadAppData(response.user || user, response.preferences);
    state.route = "chats";
    history.pushState({ route: "chats" }, "", "#chats");
    setTheme(state.data.preferences.theme.mode, state.data.preferences.theme.accent);
    renderShell();
    connectRealtime();
  } catch (error) {
    state.account = null;
    state.data = null;
    throw error;
  }
}

async function createStatus(form) {
  const text = String(new FormData(form).get("text") || "").trim();
  const media = state.pendingStatusFile;
  if (!text && !media) return notify("Tulis sesuatu atau tambahkan media sebelum membagikan status.");
  try {
    let attachmentId = null;
    if (media) {
      const upload = new FormData();
      upload.append("file", media.file);
      const uploaded = await apiRequest("/api/uploads", { method: "POST", body: upload });
      attachmentId = uploaded.attachment.id;
    }
    const response = await apiRequest("/api/statuses", {
      method: "POST",
      body: { text, attachment_id: attachmentId },
    });
    state.data.statuses.unshift(mapApiStatus(response.status));
    state.pendingStatusFile = null;
    $("#dialog").close();
    navigate("status");
    notify("Status dibagikan dan akan berakhir dalam 24 jam.");
  } catch (error) {
    notify(error.message || "Status tidak dapat dibagikan.");
  }
}

async function saveProfile(form) {
  const values = new FormData(form);
  const username = String(values.get("username") || "").trim();
  const displayName = String(values.get("displayName") || "").trim();
  if (!/^[A-Za-z0-9._-]{3,24}$/.test(username)) return $("#profile-error").textContent = "Format username tidak valid.";
  try {
    const response = await apiRequest("/api/me", {
      method: "PATCH",
      body: { username, display_name: displayName, about: String(values.get("bio") || "").trim() },
    });
    const user = response.user;
    state.account.username = username;
    state.account.usernameKey = normalizeUsername(username);
    state.account.displayName = displayName;
    state.data.profile = { ...state.data.profile, username: user.username, displayName: user.display_name, bio: user.about };
    navigate("profile");
    notify("Profil berhasil diperbarui.");
  } catch (error) {
    $("#profile-error").textContent = error.message || "Profil tidak dapat disimpan.";
  }
}

async function createGroup(form) {
  const values = new FormData(form);
  try {
    const response = await apiRequest("/api/chats", {
      method: "POST",
      body: {
        title: String(values.get("name") || "").trim(),
        description: String(values.get("about") || "").trim(),
        member_ids: values.getAll("members"),
      },
    });
    const group = mapApiChat(response.chat);
    state.data.groups.unshift(group);
    $("#dialog").close();
    await openThread("group", group.id);
  } catch (error) {
    notify(error.message || "Grup tidak dapat dibuat.");
  }
}

async function addGroupMember(form) {
  const group = state.data.groups.find((item) => item.id === form.dataset.groupId);
  const memberId = String(new FormData(form).get("member") || "");
  if (!group || !memberId) return;
  try {
    await apiRequest(`/api/chats/${encodeURIComponent(group.id)}/members`, {
      method: "POST",
      body: { user_id: memberId },
    });
    if (!group.members.includes(memberId)) group.members.push(memberId);
    $("#dialog").close();
    openGroupMembers();
    notify("Anggota berhasil ditambahkan.");
  } catch (error) {
    notify(error.message || "Anggota tidak dapat ditambahkan.");
  }
}

async function blockUsername(form) {
  const username = normalizeUsername(new FormData(form).get("username")).replace(/^@/, "");
  if (!username) return;
  try {
    const response = await apiRequest(`/api/users/search?q=${encodeURIComponent(username)}`);
    const match = response.users.find((user) => normalizeUsername(user.username) === username);
    if (!match) return notify("Username terdaftar tidak ditemukan.");
    await setBlocked(match.id, true);
  } catch (error) {
    notify(error.message || "Pengguna tidak dapat diblokir.");
  }
}

async function updatePreference(input) {
  const [section, key] = input.dataset.pref.split(".");
  const value = input.type === "checkbox" ? input.checked : input.value;
  let body;
  if (section === "language") body = { language: value };
  else if (section === "privacy") {
    const serverKey = { lastSeen: "last_seen", profilePhoto: "profile_photo", groupAdd: "group_add", readReceipts: "read_receipts" }[key] || key;
    body = { privacy: { [serverKey]: value } };
  } else if (section === "notifications") body = { notifications: { [key]: value } };
  else if (section === "chat" && key === "textSize") body = { text_size: value };
  else {
    notify("Pengaturan ini belum tersedia di server.");
    renderPage();
    return;
  }
  try {
    await apiRequest("/api/me/preferences", { method: "PATCH", body });
    if (section === "language") state.data.preferences.language = value;
    else if (section === "privacy") state.data.preferences.privacy[key] = value;
    else state.data.preferences[section][key] = value;
    if (key === "textSize") document.body.dataset.textSize = value;
    notify("Pengaturan tersimpan di akun.");
  } catch (error) {
    notify(error.message || "Pengaturan tidak dapat disimpan.");
    renderPage();
  }
}

async function updateArchive(input) {
  const id = input.dataset.archiveId;
  await setChatArchived(id, input.checked);
}

function handleClick(event) {
  const routeTarget = event.target.closest("[data-route]");
  if (routeTarget) {
    event.preventDefault();
    navigate(routeTarget.dataset.route);
    return;
  }
  const threadTarget = event.target.closest(".thread-row[data-thread-id]");
  if (threadTarget) {
    openThread(threadTarget.dataset.threadType, threadTarget.dataset.threadId);
    return;
  }
  const actionTarget = event.target.closest("[data-action]");
  if (!actionTarget) return;
  if (actionTarget.dataset.action === "file-unavailable") event.preventDefault();
  handleAction(actionTarget.dataset.action, actionTarget);
}

function handleChange(event) {
  const input = event.target;
  if (input.matches("[data-pref]")) updatePreference(input);
  else if (input.matches("[data-archive-id]")) updateArchive(input);
}

function handleKeyDown(event) {
  if (event.key === "Escape" && $("#dialog").open) $("#dialog").close();
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    $("#global-search")?.focus();
  }
}

function handleMediaChange(event) {
  if (event.target === $("#media-input")) {
    uploadToChat(event.target.files[0]);
    event.target.value = "";
  } else if (event.target === $("#avatar-input")) {
    changeAvatar(event.target.files[0]);
    event.target.value = "";
  } else if (event.target === $("#status-input")) {
    const file = event.target.files[0];
    if (file) {
      state.pendingStatusFile = { file };
      $("#status-file-label").textContent = file.name;
    }
    event.target.value = "";
  }
}

function attachEventListeners() {
  document.addEventListener("click", handleClick);
  document.addEventListener("submit", handleSubmit);
  document.addEventListener("change", handleChange);
  document.addEventListener("keydown", handleKeyDown);
  $("#intro-start").addEventListener("click", () => navigate("login"));
  $("#auth-switch").addEventListener("click", () => navigate(state.authMode === "login" ? "register" : "login"));
  $("#global-search").addEventListener("input", () => {
    renderSidebar();
    if (state.route.startsWith("chat:") || state.route.startsWith("group:")) renderPage();
    else if (state.route === "chats") renderChatsHome();
  });
  $("#page-view").addEventListener("input", (event) => {
    if (event.target.id === "mobile-thread-search") {
      $("#global-search").value = event.target.value;
      renderChatsHome();
      $("#mobile-thread-search")?.focus();
    } else if (event.target.id === "message-search") {
      const cursor = event.target.selectionStart;
      renderPage();
      const input = $("#message-search");
      input?.setSelectionRange(cursor, cursor);
    }
  });
  $$(".password-toggle").forEach((button) => button.addEventListener("click", () => {
    const input = document.getElementById(button.dataset.passwordToggle);
    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    button.textContent = showing ? "Lihat" : "Sembunyikan";
  }));
  $("#media-input").addEventListener("change", (event) => handleMediaChange(event));
  $("#avatar-input").addEventListener("change", (event) => handleMediaChange(event));
  $("#status-input").addEventListener("change", (event) => handleMediaChange(event));
  $("#dialog").addEventListener("click", (event) => {
    if (event.target === $("#dialog")) $("#dialog").close();
  });
  $("#dialog").addEventListener("input", (event) => {
    if (event.target.id === "new-chat-search") renderNewChatResults(event.target.value);
  });
  window.addEventListener("popstate", (event) => {
    const route = event.state?.route || decodeURIComponent(location.hash.slice(1)) || "intro";
    if ((route === "login" || route === "register") && state.account) navigate("chats", false);
    else navigate(route, false);
  });
  const themeQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const updateSystemTheme = () => {
    if ((state.data?.preferences.theme.mode || "system") === "system") setTheme("system", state.data?.preferences.theme.accent);
  };
  themeQuery.addEventListener?.("change", updateSystemTheme);
  if (!themeQuery.addEventListener) themeQuery.addListener?.(updateSystemTheme);
}

function setAuthMode(mode) {
  state.authMode = mode;
  const registering = mode === "register";
  $("#login-form").classList.toggle("is-hidden", registering);
  $("#register-form").classList.toggle("is-hidden", !registering);
  $("#auth-eyebrow").textContent = registering ? "BUAT RUANG BARUMU" : "RUANG KECILMU DI INTERNET";
  $("#auth-title").innerHTML = registering ? "Satu akun,<br />banyak cerita." : "Senang bertemu<br />kembali.";
  $("#auth-description").textContent = registering ? "Buat akun dengan username dan sandi untuk mulai mengobrol." : "Masuk dan lanjutkan cerita bersama orang-orang tersayang.";
  $("#auth-switch-prompt").textContent = registering ? "Sudah punya akun?" : "Belum punya akun?";
  $("#auth-switch").textContent = registering ? "Masuk" : "Daftar dulu";
}

async function initialize() {
  attachEventListeners();
  setTheme("system");
  renderShell();
  try {
    const response = await apiRequest("/api/me");
    await enterApp(response.user);
  } catch (error) {
    if (error.status !== 401) {
      console.error("Sesi tidak dapat dipulihkan.", error);
      notify(error.message || "Server Magic Dove belum dapat dijangkau.");
    }
  }
}

initialize();
