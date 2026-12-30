(async () => {
  'use strict';

  const ITEM = 'yt-lockup-view-model, ytd-playlist-video-renderer';
  const MORE = 'yt-continuation-item-view-model, ytd-continuation-item-renderer';
  const LAST = 2147483647;
  const STALL_MS = 12000;

  const MODES = [
    ['', 'Sırala: YouTube sırası'],
    ['duration-desc', 'Süre (en uzun)'],
    ['duration-asc', 'Süre (en kısa)'],
    ['views-desc', 'İzlenme (en çok)'],
    ['views-asc', 'İzlenme (en az)'],
    ['titleKey-asc', 'Başlık (A-Z)'],
    ['channelKey-asc', 'Kanal (A-Z)'],
  ];

  // YouTube'un kendi sıralama menüsündeki yazılar (bkz. updateNativeMenu)
  const NATIVE = [
    'Manuel', 'Eklendiği tarih (en yeni)', 'Eklendiği tarih (en eski)', 'En popüler',
    'Yayınlandığı tarih (en yeni)', 'Yayınlandığı tarih (en eski)', 'Sırala',
    'Manual', 'Date added (newest)', 'Date added (oldest)', 'Most popular',
    'Date published (newest)', 'Date published (oldest)', 'Sort',
  ].sort((a, b) => b.length - a.length);

  // Her listenin seçili sıralaması yalnızca bu tarayıcıda saklanır: { listeKimliği: 'views-asc' }
  const saved = new Map(Object.entries(await chrome.storage.local.get()));
  chrome.storage.onChanged.addListener((changes) => {
    for (const [id, { newValue }] of Object.entries(changes)) {
      if (newValue) saved.set(id, newValue);
      else saved.delete(id);
    }
  });

  const listId = () => new URLSearchParams(location.search).get('list') || '';

  function savedMode() {
    let value = location.pathname === '/playlist' ? saved.get(listId()) : '';
    if (value === 'title-asc' || value === 'channel-asc') value = value.replace('-', 'Key-'); // 1.1.0 kaydı
    return MODES.some(([m]) => m === value) ? value : '';
  }

  function saveMode() {
    const id = listId();
    if (!id) return;
    if (mode) {
      saved.set(id, mode);
      chrome.storage.local.set({ [id]: mode });
    } else {
      saved.delete(id);
      chrome.storage.local.remove(id);
    }
  }

  let mode = savedMode();
  let run = 0; // artınca devam eden yükleme iptal olur
  let loading = false;
  let stalled = false; // YouTube devamını vermedi; kendiliğinden yeniden deneme
  let list = null;
  let timer = 0;
  const cache = new WeakMap();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isTurkish = () => document.documentElement.lang.toLowerCase().startsWith('tr');

  // ---- Metinleri okuma ----

  function parseDuration(text) {
    const m = text.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
    return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
  }

  // "1,2 milyon görüntüleme", "452 B görüntüleme", "1.234 görüntüleme", "1.2M views"
  function parseViews(text) {
    const t = text.replace(/\u00a0/g, ' ').trim().toLowerCase();
    if (!/görüntüleme|izlenme|views?\b/.test(t)) return null;
    const m = t.match(/(\d[\d.,]*)\s*(milyar|milyon|bin|mr|mn|billion|million|thousand|[kmb])?(?![a-zçğıöşü])/);
    if (!m) return /yok|\bno\b/.test(t) ? 0 : null;
    return toNumber(m[1], m[2]);
  }

  // "Ateş Akıncı • 6,4 B • 2 yıl önce": sayının yanında "görüntüleme" yazmayan görünüm
  function parseBareViews(text) {
    for (const part of text.replace(/\u00a0/g, ' ').toLowerCase().split('•')) {
      const m = part.trim().match(/^(\d[\d.,]*)\s*(milyar|milyon|bin|mr|mn|[kmb])?$/);
      if (m) return toNumber(m[1], m[2]);
    }
    return null;
  }

  function toNumber(digits, suffix) {
    if (!suffix) return Number(digits.replace(/[.,]/g, ''));
    const unit = {
      bin: 1e3, k: 1e3, thousand: 1e3,
      mn: 1e6, m: 1e6, milyon: 1e6, million: 1e6,
      mr: 1e9, milyar: 1e9, billion: 1e9,
      b: isTurkish() ? 1e3 : 1e9, // Türkçede "B" = bin, İngilizcede milyar
    }[suffix];
    return Number(digits.replace(',', '.')) * unit;
  }

  // Baştaki tırnak, emoji, parantez gibi işaretler ve süslü harfler sıralamayı bozmasın
  function sortKey(text) {
    const t = text.normalize('NFKC');
    return t.replace(/^[^\p{L}\p{N}]+/u, '') || t;
  }
  const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });

  // ---- Sayfayı okuma ----

  const page = () =>
    location.pathname === '/playlist'
      ? document.querySelector('ytd-browse[page-subtype="playlist"]:not([hidden])')
      : null;

  function findList() {
    const item = page()?.querySelector(ITEM);
    return item?.parentElement.closest('#contents') || null;
  }

  function readItem(cell) {
    const item = cell.matches(ITEM) ? cell : cell.querySelector(ITEM);
    if (!item) return null;
    const href = item.querySelector('a[href*="/watch"], a[href*="/shorts/"]')?.getAttribute('href') || '';
    const known = cache.get(cell);
    if (known && known.href === href) return known;

    const info = { href, duration: null, views: null, title: '', channel: '' };
    for (const el of item.querySelectorAll('badge-shape, ytd-thumbnail-overlay-time-status-renderer')) {
      info.duration = parseDuration(el.textContent);
      if (info.duration !== null) break;
    }
    for (const el of item.querySelectorAll('.ytContentMetadataViewModelMetadataText, #video-info span')) {
      info.views = parseViews(el.getAttribute('aria-label') || '') ?? parseViews(el.textContent);
      if (info.views !== null) break;
    }
    const meta = item.querySelector('yt-content-metadata-view-model, #video-info')?.textContent || '';
    if (info.views === null) info.views = parseBareViews(meta);
    info.title = (item.querySelector('h3 a, #video-title')?.textContent || '').trim();
    info.channel = (
      item.querySelector('ytd-channel-name a, a[href^="/@"], a[href^="/channel/"], a[href^="/c/"], a[href^="/user/"]')
        ?.textContent || (meta.includes('•') ? meta.split('•')[0] : '')
    ).trim();
    info.titleKey = sortKey(info.title);
    info.channelKey = sortKey(info.channel);
    if (info.duration !== null && info.views !== null) cache.set(cell, info);
    return info;
  }

  const readAll = () =>
    [...list.children].map((cell) => ({ cell, info: readItem(cell) })).filter((x) => x.info);

  const moreCell = () =>
    [...list.children].find((c) => c.matches(MORE) || c.querySelector(MORE)) || null;

  // ---- Sıralama ----

  function compare(a, b, key, dir) {
    const x = a.info[key];
    const y = b.info[key];
    const noX = x === null || x === '';
    const noY = y === null || y === '';
    if (noX || noY) return noX - noY; // bilgisi olmayanlar hep sonda
    return dir * (typeof x === 'string' ? collator.compare(x, y) : x - y);
  }

  function applySort() {
    if (!list || !mode) return;
    const [key, direction] = mode.split('-');
    const rows = readAll().sort((a, b) => compare(a, b, key, direction === 'asc' ? 1 : -1));
    const place = new Map(rows.map((r, i) => [r.cell, String(i)]));
    for (const cell of list.children) {
      const order = place.get(cell) ?? String(LAST);
      if (cell.style.order !== order) cell.style.order = order;
    }
    list.classList.add('yls-sorted');
  }

  function clearSort() {
    if (!list) return;
    list.classList.remove('yls-sorted', 'yls-loading');
    for (const cell of list.children) {
      cell.style.order = '';
      cell.classList.remove('yls-more');
    }
  }

  // Listenin tamamını yükler. true: hepsi geldi, false: yarıda kaldı, null: iptal.
  async function loadAll(id) {
    let count = -1;
    let since = Date.now();
    for (;;) {
      if (id !== run || !list?.isConnected) return null;
      const more = moreCell();
      for (const c of list.querySelectorAll(':scope > .yls-more')) {
        if (c !== more) c.classList.remove('yls-more');
      }
      if (!more) return true;
      more.classList.add('yls-more');
      list.classList.add('yls-loading');

      const now = readAll().length;
      if (now !== count) {
        count = now;
        since = Date.now();
        setStatus(`Liste yükleniyor… ${count} video`);
      } else if (Date.now() - since > STALL_MS) {
        return false;
      }
      await sleep(250);
    }
  }

  async function start() {
    const id = ++run;
    clearSort();
    if (!mode) {
      loading = false;
      setStatus('');
      return;
    }
    loading = true;
    stalled = false;
    const complete = await loadAll(id);
    if (id !== run) return;
    loading = false;
    if (complete === null) {
      schedule();
      return;
    }
    stalled = !complete;
    list.classList.remove('yls-loading');
    moreCell()?.classList.remove('yls-more');
    applySort();
    showSummary(complete);
  }

  function showSummary(complete) {
    const rows = readAll();
    const minutes = Math.round(rows.reduce((s, r) => s + (r.info.duration || 0), 0) / 60);
    const total = minutes >= 60 ? `${Math.floor(minutes / 60)} sa ${minutes % 60} dk` : `${minutes} dk`;
    setStatus(
      `${rows.length} video · toplam ${total}` +
        (complete ? '' : ' · Listenin devamı yüklenemedi, yalnızca bu videolar sıralandı')
    );
  }

  // ---- Arayüz ----

  function setStatus(text) {
    const el = document.querySelector('#yls-bar span');
    if (el) el.textContent = text;
  }

  function ensureBar() {
    const host = list.closest('#primary') || list.parentElement;
    let bar = document.getElementById('yls-bar');
    if (bar && bar.parentElement === host) return;
    bar?.remove();

    bar = document.createElement('div');
    bar.id = 'yls-bar';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Videoları sırala');
    for (const [value, label] of MODES) select.add(new Option(label, value));
    select.value = mode;
    select.addEventListener('change', () => {
      mode = select.value;
      saveMode();
      updateNativeMenu();
      start();
    });
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    bar.append(select, status);
    host.prepend(bar);
  }

  // Bizim sıralama açıkken YouTube'un sıralama menüsü etkisiz kalır ve kafa karıştırır; gizle.
  // Menü sınıf adıyla değil yazısıyla bulunur, çünkü YouTube sınıf adlarını sık değiştiriyor.
  function updateNativeMenu() {
    const host = document.getElementById('yls-bar')?.parentElement;
    if (!host) return;
    const onlyLabels = (el) => {
      let text = el.textContent.replace(/\s+/g, ' ').trim();
      if (!text || text.length > 400) return false;
      for (const label of NATIVE) text = text.replaceAll(label, '');
      return !text.trim();
    };
    for (const el of host.querySelectorAll('.yls-native')) {
      if (!mode || !onlyLabels(el)) el.classList.remove('yls-native');
    }
    if (!mode) return;
    for (let el of host.querySelectorAll('button, [role="button"], [role="combobox"], tp-yt-paper-button')) {
      if (list.contains(el) || el.closest('#yls-bar, .yls-native') || !onlyLabels(el)) continue;
      while (el.parentElement !== host && onlyLabels(el.parentElement)) el = el.parentElement;
      el.classList.add('yls-native');
    }
  }

  // Sayfa değiştikçe (başka liste, silinen video, YouTube'un kendi sıralaması) güncel tutar.
  function refresh() {
    const found = findList();
    if (!found) {
      if (!page()) document.getElementById('yls-bar')?.remove();
      return;
    }
    const changed = found !== list;
    if (changed) {
      clearSort();
      list = found;
    }
    ensureBar();
    updateNativeMenu();
    if (!mode || (loading && !changed)) return;
    if (changed || (moreCell() && !stalled)) start();
    else {
      applySort();
      showSummary(!stalled);
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 300);
  }

  document.addEventListener('yt-navigate-finish', () => {
    run++;
    loading = false;
    mode = savedMode();
    clearSort();
    list = null;
    document.getElementById('yls-bar')?.remove();
    schedule();
  });

  // Sıralı görünümde sürükleme gerçek listeyi yanlış yere taşırdı: küçük resmin solundaki
  // tutamacı ve tarayıcının kendi sürüklemesini durdur.
  function blockDrag(e) {
    if (!mode || !list?.contains(e.target)) return;
    if (e.type !== 'dragstart') {
      const cell = [...list.children].find((c) => c.contains(e.target));
      const thumb = cell?.querySelector('yt-thumbnail-view-model, ytd-thumbnail');
      const x = e.touches?.[0]?.clientX ?? e.clientX;
      if (!thumb || x >= thumb.getBoundingClientRect().left - 4) return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  for (const type of ['dragstart', 'pointerdown', 'mousedown', 'touchstart']) {
    window.addEventListener(type, blockDrag, { capture: true, passive: false });
  }

  new MutationObserver((records) => {
    if (location.pathname !== '/playlist') return;
    const bar = document.getElementById('yls-bar');
    if (records.some((r) => !bar?.contains(r.target))) schedule();
  }).observe(document.documentElement, { childList: true, subtree: true });

  schedule();
})();
