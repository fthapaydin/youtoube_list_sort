(async () => {
  'use strict';

  const ITEM = 'yt-lockup-view-model, ytd-playlist-video-renderer';
  const MORE = 'yt-continuation-item-view-model, ytd-continuation-item-renderer';
  const LAST = 2147483647;
  const PLAY_MAX = 50; // YouTube geçici listeye en çok 50 video alıyor
  const TICK_MS = 100;
  const STALL_TICKS = 500; // bu kadar gelmezse vazgeç
  const STEP = 100; // sıralı görünümde bir seferde açılan satır sayısı

  const MODES = [
    ['', 'Sırala: YouTube sırası'],
    ['duration-desc', 'Süre (en uzun)'],
    ['duration-asc', 'Süre (en kısa)'],
    ['views-desc', 'İzlenme (en çok)'],
    ['views-asc', 'İzlenme (en az)'],
    ['titleKey-asc', 'Başlık (A-Z)'],
    ['channelKey-asc', 'Kanal (A-Z)'],
  ];

  const GONE_MODES = [
    ['', 'Silinenler: gizli'],
    ['show', 'Silinenler: göster'],
    ['only', 'Yalnızca silinenler'],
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
  let gone = ''; // silinen/gizli videolar: '' gizli, 'show' göster, 'only' yalnızca onlar
  let goneLoaded = false; // YouTube'dan silinenleri de içeren liste istendi ve geldi
  let onlyLoaded = false; // gelen listede yalnızca silinenler var (bkz. page.js)
  let goneRequest = null; // istek sürerken geçilecek seçenek
  let query = ''; // listede arama kutusundaki yazı
  let run = 0; // artınca devam eden yükleme iptal olur
  let loading = false;
  let notice = ''; // özetin yanında bir kez gösterilecek uyarı
  let stalled = false; // YouTube devamını vermedi; kendiliğinden yeniden deneme
  let trimmed = false; // sıralama kapalı ama tüm liste yüklü: satırlar yine parça parça açılır
  let list = null;
  let timer = 0;
  let ranked = []; // sıraya dizilmiş satırlar
  let shown = STEP; // bunlardan ekranda açık olanların sayısı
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

  // Aramada büyük/küçük harf ve Türkçe karakter farkı önemsiz: "cisini" → "ÇİŞİNİ"
  const fold = (text) =>
    text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('tr').replace(/ı/g, 'i');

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
    const known = cache.get(cell);
    if (known) return known;
    const href = item.querySelector('a[href*="/watch"], a[href*="/shorts/"]')?.getAttribute('href') || '';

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
    // Silinen veya gizliye alınan videoların süresi, adı ve kanalı gelmez
    info.gone = info.duration === null && (!info.title || /^\[.*(video|vidéo).*\]$/i.test(info.title));
    if (info.gone) info.views = null;
    info.titleKey = sortKey(info.title);
    info.channelKey = sortKey(info.channel);
    info.search = fold(`${info.title} ${info.channel}`);
    cache.set(cell, info); // satır değişirse onMutations siler
    return info;
  }

  function videoId(href) {
    const url = new URL(href || '/', location.origin);
    return url.searchParams.get('v') || url.pathname.match(/^\/shorts\/([\w-]+)/)?.[1] || null;
  }

  function readAll() {
    const rows = [];
    for (const cell of list.children) {
      const info = readItem(cell);
      if (info) rows.push({ cell, info });
    }
    return rows;
  }

  // YouTube'un "devamını yükle" satırı her zaman listenin sonundadır.
  function moreCell() {
    for (let c = list.lastElementChild, i = 0; c && i < 3; c = c.previousElementSibling, i++) {
      if (c.matches(MORE) || c.querySelector(MORE)) return c;
    }
    return null;
  }
  const hasMore = () => moreCell() !== null;

  function markMore() {
    const more = moreCell();
    for (const c of list.querySelectorAll(':scope > .yls-more')) {
      if (c !== more) c.classList.remove('yls-more');
    }
    more?.classList.add('yls-more');
  }

  // ---- Sıralama ----

  const isActive = () => mode !== '' || gone === 'only' || query !== '';

  // Seçeneklere ve aramaya uyan satırlar
  function wantedRows() {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return readAll().filter(
      ({ info }) =>
        (gone !== 'only' || info.gone) &&
        (gone || !goneLoaded || !info.gone) &&
        words.every((w) => info.search.includes(w))
    );
  }

  function compare(a, b, key, dir) {
    if (!key) return 0; // YouTube sırası
    if (a.info.gone !== b.info.gone) return a.info.gone - b.info.gone; // silinenler sonda
    const x = a.info[key];
    const y = b.info[key];
    const noX = x === null || x === '';
    const noY = y === null || y === '';
    if (noX || noY) return noX - noY; // bilgisi olmayanlar hep sonda
    return dir * (typeof x === 'string' ? collator.compare(x, y) : x - y);
  }

  function applySort() {
    if (!list || !(isActive() || trimmed)) return;
    const [key, direction] = mode.split('-');
    const rows = wantedRows();
    rows.sort((a, b) => compare(a, b, key, direction === 'asc' ? 1 : -1));
    ranked = rows.map((r) => r.cell);
    const place = new Map(ranked.map((cell, i) => [cell, String(i)]));
    for (const cell of list.children) {
      const order = place.get(cell) ?? String(LAST);
      if (cell.style.order !== order) cell.style.order = order;
      cell.classList.toggle('yls-top', Number(order) < shown);
    }
    markMore();
    list.classList.add('yls-sorted');
  }

  // Binlerce satırı birden açık tutmak YouTube'u kasar; aşağı indikçe 100'er 100'er aç.
  function showMoreRows() {
    if (!list || !(isActive() || trimmed)) return;
    while (shown < ranked.length && list.getBoundingClientRect().bottom < innerHeight * 3) {
      for (const cell of ranked.slice(shown, shown + STEP)) cell.classList.add('yls-top');
      shown += STEP;
    }
  }
  window.addEventListener('scroll', showMoreRows, { passive: true });

  // Silinen videoları seçime göre gösterir/gizler ve boş satırlarına açıklama ekler.
  function updateGone() {
    if (!list) return;
    list.classList.toggle('yls-gone-hide', goneLoaded && !gone);
    for (const { cell, info } of readAll()) {
      cell.classList.toggle('yls-gone', info.gone);
      const id = info.gone ? videoId(info.href) : null;
      const label = cell.querySelector('.yls-label');
      if (label && label.dataset.id === id) continue;
      label?.remove();
      if (!id) continue;
      const box = cell.querySelector('.ytLockupMetadataViewModelTextContainer, #meta');
      if (!box) continue;
      const el = document.createElement('div');
      el.className = 'yls-label';
      el.dataset.id = id;
      const link = document.createElement('a');
      link.href = `https://web.archive.org/web/2/https://www.youtube.com/watch?v=${id}`;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = 'Arşivde ara';
      link.title = 'Videonun eski adını archive.org üzerinde arar';
      el.append(info.title || 'Silinmiş veya gizli video', ' · ', link);
      box.prepend(el);
    }
  }

  // Listeyi YouTube'dan yeniden ister; next doluysa "Kullanılamayan videoları göster"
  // komutunun aynısıdır. "Yalnızca silinenler"de gerisini page.js hızlandırır.
  async function requestGone(next) {
    const id = listId();
    const request = { id, next };
    const { dataset } = document.documentElement;
    goneRequest = request;
    run++; // süren yükleme bununla yarışmasın
    loading = false;
    list?.classList.remove('yls-loading');
    delete dataset.ylsScanned;
    if (next === 'only') dataset.ylsOnly = id;
    else delete dataset.ylsOnly;
    const waiting = next ? 'Silinen videolar aranıyor…' : 'Liste yükleniyor…';
    setStatus(waiting);
    document.querySelector('ytd-app')?.dispatchEvent(
      new CustomEvent('yt-navigate', {
        bubbles: true,
        composed: true,
        detail: {
          endpoint: {
            commandMetadata: {
              webCommandMetadata: {
                url: `/playlist?list=${id}`,
                webPageType: 'WEB_PAGE_TYPE_PLAYLIST',
                rootVe: 5754,
                apiUrl: '/youtubei/v1/browse',
              },
            },
            browseEndpoint: { browseId: `VL${id}`, ...(next && { params: 'wgYCCAA%3D' }) },
          },
        },
      })
    );
    let scanned;
    for (let idle = 0; idle < STALL_TICKS; idle++) {
      await sleep(TICK_MS);
      if (goneRequest !== request) return; // geldi ya da başka sayfaya geçildi
      if (dataset.ylsScanned === scanned) continue;
      scanned = dataset.ylsScanned;
      idle = 0;
      setStatus(`${waiting} ${scanned} video tarandı`);
    }
    goneRequest = null;
    delete dataset.ylsOnly;
    const select = document.getElementById('yls-gone');
    if (select) select.value = gone;
    notice = 'YouTube listeyi getirmedi, tekrar dene';
    if (isActive()) start();
    else setStatus(notice);
  }

  function setGone(next) {
    const ready = goneLoaded && !onlyLoaded && !(next === 'only' && hasMore());
    if (goneRequest || (next ? !ready : onlyLoaded)) {
      requestGone(next);
      return;
    }
    gone = next;
    start();
  }

  function clearSort() {
    if (!list) return;
    list.classList.remove('yls-sorted', 'yls-loading', 'yls-gone-hide');
    for (const cell of list.children) {
      cell.style.order = '';
      cell.classList.remove('yls-top', 'yls-more');
    }
  }

  // Yarıda kalan yüklemeyi sekmeye dönülünce sürdür.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && stalled && !loading && !goneRequest && isActive() && list?.isConnected) start();
  });

  // Listenin tamamını yükler; her gelen parçayı hemen sıraya koyar.
  // true: hepsi geldi, false: yarıda kaldı, null: iptal.
  async function loadAll(id) {
    let size = -1;
    let idle = 0; // saat yerine tur sayılır: YouTube donunca veya sekme arkadayken süre işlemez
    for (;;) {
      if (id !== run || !list?.isConnected) return null;
      if (!hasMore()) return true;
      if (list.childElementCount !== size) {
        size = list.childElementCount;
        idle = 0;
        applySort();
        updateGone();
        list.classList.add('yls-loading');
        setStatus(`${readAll().length} video tarandı, devamı yükleniyor…`);
      } else if (!document.hidden && ++idle >= STALL_TICKS) {
        return false;
      }
      await sleep(TICK_MS);
    }
  }

  async function start() {
    const id = ++run;
    clearSort();
    shown = STEP;
    updateGone();
    loading = isActive();
    updatePlay();
    trimmed = !loading && !hasMore() && list.childElementCount > 2 * STEP;
    if (!loading) {
      applySort();
      setStatus('');
      if (gone && !hasMore()) showSummary(true);
      return;
    }
    stalled = false;
    const complete = await loadAll(id);
    if (id !== run) return;
    loading = false;
    if (complete === null) {
      schedule();
      return;
    }
    stalled = !complete;
    // Yarım çizilmişken okunan satırları bir kez daha oku
    for (const cell of list.children) {
      const info = cache.get(cell);
      if (info && (info.duration === null || !info.title)) cache.delete(cell);
    }
    list.classList.remove('yls-loading');
    applySort();
    updateGone();
    showSummary(complete);
  }

  function showSummary(complete) {
    const rows = isActive() ? wantedRows() : readAll();
    const lost = rows.filter((r) => r.info.gone).length;
    const parts = [];
    if (query && !rows.length) parts.push('Eşleşen video yok');
    else if (gone !== 'only') {
      const minutes = Math.round(rows.reduce((s, r) => s + (r.info.duration || 0), 0) / 60);
      const total = minutes >= 60 ? `${Math.floor(minutes / 60)} sa ${minutes % 60} dk` : `${minutes} dk`;
      parts.push(`${rows.length - lost} video`, `toplam ${total}`);
    }
    if (gone && !query) parts.push(lost ? `${lost} silinmiş veya gizli` : 'silinmiş video yok');
    if (!complete) parts.push('Listenin devamı yüklenemedi, yalnızca bu videolar sıralandı');
    if (notice) parts.push(notice);
    notice = '';
    setStatus(parts.join(' · '));
    updatePlay();
  }

  // Ekrandaki sırayla oynatmak için YouTube'un geçici liste bağlantısını hazırlar.
  // Geçici liste hesaptaki listelere eklenmez.
  function updatePlay() {
    const link = document.getElementById('yls-play');
    if (!link) return;
    const ids =
      isActive() && !loading
        ? [...new Set(ranked.map(readItem).filter((i) => i && !i.gone).map((i) => videoId(i.href)))]
            .filter(Boolean)
            .slice(0, PLAY_MAX)
        : [];
    link.hidden = !ids.length;
    if (!ids.length) return;
    link.href = `https://www.youtube.com/watch_videos?video_ids=${ids.join(',')}`;
    link.textContent = ids.length === PLAY_MAX ? `▶ İlk ${PLAY_MAX}'yi bu sırayla oynat` : '▶ Bu sırayla oynat';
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
    const goneSelect = document.createElement('select');
    goneSelect.id = 'yls-gone';
    goneSelect.setAttribute('aria-label', 'Silinen videolar');
    for (const [value, label] of GONE_MODES) goneSelect.add(new Option(label, value));
    goneSelect.value = gone;
    goneSelect.addEventListener('change', () => setGone(goneSelect.value));
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Listede ara';
    search.setAttribute('aria-label', 'Listede başlık veya kanal ara');
    search.value = query;
    let typing = 0;
    search.addEventListener('input', () => {
      clearTimeout(typing);
      typing = setTimeout(() => {
        if (query === search.value.trim() || !search.isConnected) return;
        query = search.value.trim();
        start();
      }, 250);
    });
    // Yazarken YouTube'un klavye kısayolları çalışmasın
    for (const type of ['keydown', 'keypress', 'keyup']) {
      search.addEventListener(type, (e) => e.stopPropagation());
    }
    const play = document.createElement('a');
    play.id = 'yls-play';
    play.target = '_blank';
    play.title = 'Videoları ekrandaki sırayla yeni sekmede oynatır';
    play.hidden = true;
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    bar.append(select, goneSelect, search, play, status);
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
    const buttons = [];
    const walk = (node) => {
      for (const el of node.children) {
        if (el === list || el.id === 'yls-bar' || el.classList.contains('yls-native')) continue;
        if (el.matches('button, [role="button"], [role="combobox"], tp-yt-paper-button')) buttons.push(el);
        else walk(el);
      }
    };
    walk(host);
    for (let el of buttons) {
      if (el.closest('.yls-native') || !onlyLabels(el)) continue;
      while (el.parentElement !== host && onlyLabels(el.parentElement)) el = el.parentElement;
      el.classList.add('yls-native');
    }
  }

  // Sayfa değiştikçe (başka liste, silinen video, YouTube'un kendi sıralaması) güncel tutar.
  function refresh() {
    if (goneRequest) return; // liste birazdan yenilenecek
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
    if (!isActive()) {
      applySort();
      updateGone();
      if (gone && !hasMore()) showSummary(true);
      return;
    }
    if (loading && !changed) return;
    if (changed || (hasMore() && !stalled)) start();
    else {
      applySort();
      updateGone();
      showSummary(!stalled);
    }
  }

  function schedule() {
    if (timer) return; // sayfa sürekli değişse de en geç 300 ms'de bir çalışsın
    timer = setTimeout(() => {
      timer = 0;
      refresh();
    }, 300);
  }

  document.addEventListener('yt-navigate-finish', () => {
    run++;
    loading = false;
    trimmed = false;
    mode = savedMode();
    stalled = false;
    delete document.documentElement.dataset.ylsOnly;
    const ours = goneRequest?.id === listId(); // istek sürerken başka listeye geçilmiş olabilir
    gone = ours ? goneRequest.next : '';
    goneLoaded = gone !== '';
    onlyLoaded = gone === 'only';
    if (!ours) query = '';
    goneRequest = null;
    clearSort();
    list = null;
    document.getElementById('yls-bar')?.remove();
    watch();
  });

  // Sıralı görünümde sürükleme gerçek listeyi yanlış yere taşırdı: küçük resmin solundaki
  // tutamacı ve tarayıcının kendi sürüklemesini durdur.
  function blockDrag(e) {
    if (!isActive() || !list?.contains(e.target)) return;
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

  // ---- Değişiklikleri izleme ----

  const isOurs = (n) =>
    n.nodeType === 1 && (n.id === 'yls-bar' || n.classList.contains('yls-label'));

  // YouTube sayfayı sürekli değiştirir (küçük resimler, üzerine gelince oynayan önizlemeler…).
  // Bütün listeyi ancak gerçekten gerekince yeniden oku; aksi hâlde uzun listeler kasar.
  function onMutations(records) {
    if (!list?.isConnected) {
      schedule();
      return;
    }
    const bar = document.getElementById('yls-bar');
    const cells = new Set();
    let needed = !bar;
    for (const { target, addedNodes, removedNodes } of records) {
      if (bar?.contains(target)) continue;
      if (target === list) {
        needed = true;
      } else if (list.contains(target)) {
        if ([...addedNodes, ...removedNodes].every(isOurs)) continue;
        let cell = target;
        while (cell.parentElement !== list) cell = cell.parentElement;
        cells.add(cell);
      } else if (mode && !target.contains(list) && bar?.parentElement.contains(target)) {
        needed = true; // liste başlığı değişti: YouTube'un menüsü yeni gelmiş olabilir
      }
    }
    for (const cell of cells) {
      const before = cache.get(cell);
      if (!before) continue;
      cache.delete(cell);
      const after = readItem(cell);
      if (!after) {
        needed = true;
        continue;
      }
      // Fareyle üzerine gelince süre rozeti geçici olarak kaybolur; bilineni koru.
      if (after.href === before.href) {
        after.duration ??= before.duration;
        after.views ??= before.gone ? null : before.views;
        after.gone = after.gone && before.gone;
      }
      if (['href', 'duration', 'views', 'title', 'channel', 'gone'].some((k) => after[k] !== before[k])) {
        needed = true;
      }
    }
    if (needed) schedule();
  }

  // Yalnızca oynatma listesi sayfasında çalış; YouTube'un geri kalanına hiç dokunma.
  const observer = new MutationObserver(onMutations);
  function watch() {
    observer.disconnect();
    if (location.pathname !== '/playlist') return;
    const root = document.querySelector('ytd-page-manager') || document.documentElement;
    observer.observe(root, { childList: true, subtree: true });
    schedule();
  }

  watch();
})();
