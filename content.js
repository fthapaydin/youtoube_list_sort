(async () => {
  'use strict';

  const {
    parseDuration, parseViews, parseBareViews, complete, arrange, identify, learn, tally,
    isVideoId, isListId, isWant,
  } = globalThis.ylsShared;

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
    ['', 'Silinen/gizli: kapalı'],
    ['show', 'Silinen/gizli: göster'],
    ['deleted', 'Yalnızca silinenler'],
    ['private', 'Yalnızca gizliler'],
  ];

  const GONE_NAMES = {
    true: 'Gizli video',
    false: 'Silinmiş video',
    null: 'Silinmiş veya gizli video',
    hidden: 'YouTube bu videoyu saklıyor',
  };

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

  const listIn = (search) => {
    const id = new URLSearchParams(search).get('list');
    return isListId(id) ? id : '';
  };
  const listId = () => listIn(location.search);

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
  let gone = ''; // silinen ve gizli videolar (değerleri: GONE_MODES)
  let fullLoaded = false; // YouTube'un sakladığı videoları da içeren liste istendi ve geldi
  let served = null; // satırları page.js sıraladıysa özeti
  let slowOnly = false; // page.js bu listede iş görmedi; satırları YouTube'a yükletip burada sırala
  let typing = false; // arama kutusuna yazılıyor: liste yenilenince imleç orada kalsın
  let request = null; // YouTube'dan istenmiş, henüz gelmemiş görünüm
  let query = ''; // listede arama kutusundaki yazı
  let run = 0; // artınca devam eden yükleme iptal olur
  let loading = false;
  let notice = ''; // özetin yanında bir kez gösterilecek uyarı
  let stalled = false; // YouTube devamını vermedi; kendiliğinden yeniden deneme
  let trimmed = false; // sıralama kapalı ama tüm liste yüklü: satırlar yine parça parça açılır
  let list = null;
  let openId = listId(); // sayfası açık olan liste
  let bar = null; // kutularımız; YouTube sayfayı tazelerken silerse aynısı geri konur
  let timer = 0;
  let ranked = []; // sıraya dizilmiş satırlar
  let shown = STEP; // bunlardan ekranda açık olanların sayısı
  const cache = new WeakMap();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

    const info = { href, id: videoId(href), duration: null, views: null, title: '', channel: '' };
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
    complete(info);
    cache.set(cell, info); // satır değişirse onMutations siler
    return info;
  }

  function videoId(href) {
    const url = new URL(href || '/', location.origin);
    const id = url.searchParams.get('v') || url.pathname.match(/^\/shorts\/([\w-]+)/)?.[1];
    return isVideoId(id) ? id : null;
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

  const onlyGone = () => gone === 'deleted' || gone === 'private';
  const isActive = () => mode !== '' || gone !== '' || query !== '';

  const wantedRows = () => arrange(readAll(), { mode, gone: fullLoaded ? gone : 'show', query });

  function applySort() {
    if (!list || served || !(isActive() || trimmed)) return;
    ranked = wantedRows().map((r) => r.cell);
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
    if (!list || served || !(isActive() || trimmed)) return;
    while (shown < ranked.length && list.getBoundingClientRect().bottom < innerHeight * 3) {
      for (const cell of ranked.slice(shown, shown + STEP)) cell.classList.add('yls-top');
      shown += STEP;
    }
  }
  window.addEventListener('scroll', showMoreRows, { passive: true });

  // Silinen videoları seçime göre gösterir/gizler ve boş satırlarına açıklama ekler.
  function updateGone() {
    if (!list) return;
    list.classList.toggle('yls-gone-hide', fullLoaded && !gone && !served);
    const rows = readAll();
    // Sebep sonradan öğrenilirse yazılar düzelsin
    if (gone) identify(rows.map((r) => r.info)).then((found) => found && schedule());
    for (const { cell, info } of rows) {
      cell.classList.toggle('yls-gone', info.gone);
      const id = info.gone || info.hidden ? info.id : null;
      const kind = info.hidden ? 'hidden' : String(info.secret);
      const label = cell.querySelector('.yls-label');
      if (label && label.dataset.id === id && label.dataset.kind === kind) continue;
      label?.remove();
      if (!id) continue;
      const box = cell.querySelector('.ytLockupMetadataViewModelTextContainer, #meta');
      if (!box) continue;
      const el = document.createElement('div');
      el.className = 'yls-label';
      el.dataset.id = id;
      el.dataset.kind = kind;
      const link = document.createElement('a');
      link.href = `https://web.archive.org/web/2/https://www.youtube.com/watch?v=${id}`;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = 'Arşivde ara';
      link.title = 'Videonun eski adını archive.org üzerinde arar';
      el.append((info.gone && info.title) || GONE_NAMES[kind], ' · ', link);
      box.prepend(el);
    }
  }

  // Şu anki seçimin page.js'e anlatımı; sıralanacak bir şey yoksa null.
  const wish = () => (isActive() ? JSON.stringify({ id: listId(), mode, gone, query }) : null);

  // page.js'in özeti sayfadan geçer, yani başkası da yazmış olabilir: biçimi tutmuyorsa yok say.
  function readResult(text) {
    try {
      const r = JSON.parse(text);
      const numbers = [r.count, r.seconds, r.lost, r.deleted, r.secret, r.hidden];
      if (!isWant(r.want) || !numbers.every(Number.isFinite)) return null;
      if (!Array.isArray(r.hiddenIds) || !Array.isArray(r.play) || typeof r.kinds !== 'object' || !r.kinds) return null;
      return { ...r, play: r.play.filter(isVideoId).slice(0, PLAY_MAX) };
    } catch {
      return null;
    }
  }

  // Listeyi YouTube'dan yeniden ister. Bir seçim yapılmışsa
  // yanıtı page.js hazırlar. İstek "Kullanılamayan videoları göster" komutudur.
  async function requestList() {
    const id = listId();
    const { dataset } = document.documentElement;
    const want = wish();
    if (want) dataset.ylsWant = want;
    else delete dataset.ylsWant;
    const lostName = { show: 'Silinen ve gizli', deleted: 'Silinen', private: 'Gizli' };
    const waiting = () => (gone ? `${lostName[gone]} videolar aranıyor…` : mode ? 'Sıralanıyor…' : 'Liste hazırlanıyor…');
    if (request?.id === id) {
      request.again = true; // YouTube açılmakta olan sayfa için ikinci isteği yok sayar; gelince bak
      setStatus(waiting());
      return;
    }
    // YouTube açılabilen bazı videoları da saklıyor; eksik sıralamamak için hepsini iste
    const full = Boolean(want);
    const mine = { id, full, started: false, again: false };
    request = mine;
    run++; // süren yükleme bununla yarışmasın
    loading = false;
    list?.classList.remove('yls-loading');
    list?.classList.add('yls-wait');
    delete dataset.ylsShort;
    delete dataset.ylsScanned;
    delete dataset.ylsResult;
    dataset.ylsStay = '1';
    setStatus(waiting());
    updatePlay();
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
            browseEndpoint: { browseId: `VL${id}`, ...(full && { params: 'wgYCCAA%3D' }) },
          },
        },
      })
    );
    let scanned;
    for (let idle = 0; idle < STALL_TICKS; idle++) {
      await sleep(TICK_MS);
      if (request !== mine) return; // geldi ya da başka bir şey istendi
      if (dataset.ylsScanned === scanned) continue;
      scanned = dataset.ylsScanned;
      idle = 0;
      setStatus(`${waiting()} ${scanned} video tarandı`);
    }
    request = null;
    delete dataset.ylsWant;
    delete dataset.ylsStay;
    list?.classList.remove('yls-wait');
    if (gone && !fullLoaded) {
      gone = '';
      notice = 'YouTube silinen ve gizli videoları getirmedi, tekrar dene';
      syncBar();
    }
    slowOnly = true;
    if (!served) start();
    else setStatus('YouTube listeyi getirmedi, tekrar dene');
  }

  // Seçim değişince: satırların hepsi zaten sayfadaysa burada sırala, değilse listeyi iste.
  function update() {
    const enough = slowOnly ? fullLoaded || !gone : !isActive() || (fullLoaded && !gone);
    if (enough && !served && !request && (!isActive() || !hasMore() || slowOnly)) start();
    else requestList();
  }

  function clearSort() {
    if (!list) return;
    list.classList.remove('yls-sorted', 'yls-loading', 'yls-gone-hide', 'yls-wait', 'yls-empty');
    for (const cell of list.children) {
      cell.style.order = '';
      cell.classList.remove('yls-top', 'yls-more');
    }
  }

  // Yarıda kalan yüklemeyi sekmeye dönülünce sürdür.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && stalled && !loading && !request && isActive() && list?.isConnected) start();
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
    if (gone) await identify(readAll().map((r) => r.info));
    if (id !== run || !list?.isConnected) return;
    list.classList.remove('yls-loading');
    applySort();
    updateGone();
    showSummary(complete);
  }

  function showSummary(complete) {
    const { count, seconds, lost, deleted, secret, hidden } =
      served ?? tally(isActive() ? wantedRows() : readAll());
    const parts = [];
    if (query && !count && !lost) parts.push('Eşleşen video yok');
    else if (!onlyGone()) {
      const minutes = Math.round(seconds / 60);
      const total = minutes >= 60 ? `${Math.floor(minutes / 60)} sa ${minutes % 60} dk` : `${minutes} dk`;
      parts.push(`${count} video`, `toplam ${total}`);
    }
    if (gone && !query) {
      const unknown = lost - deleted - secret;
      if (deleted) parts.push(`${deleted} silinmiş`);
      if (secret) parts.push(`${secret} gizli`);
      if (unknown) parts.push(`${unknown} silinmiş veya gizli`);
      if (hidden) parts.push(`${hidden} YouTube'un sakladığı`);
      if (!lost && !hidden) parts.push({ show: 'silinen veya gizli video yok', deleted: 'Silinen video yok', private: 'Gizli video yok' }[gone]);
    }
    if (!complete) parts.push('Listenin devamı yüklenemedi, yalnızca bu videolar sıralandı');
    if (notice) parts.push(notice);
    notice = '';
    setStatus(parts.join(' · '));
    updatePlay();
  }

  // Ekrandaki sırayla oynatmak için YouTube'un geçici liste bağlantısını hazırlar.
  // Geçici liste hesaptaki listelere eklenmez.
  function updatePlay() {
    const link = bar?.querySelector('#yls-play');
    if (!link) return;
    const ids = served
      ? request ? [] : served.play
      : isActive() && !loading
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
    if (bar) bar.lastElementChild.textContent = text;
  }

  function syncBar() {
    if (!bar) return;
    const [sort, lost, search] = bar.children;
    if (sort.value !== mode) sort.value = mode;
    if (lost.value !== gone) lost.value = gone;
    if (!typing && search.value.trim() !== query) search.value = query;
  }

  function ensureBar() {
    const host = list.closest('#primary') || list.parentElement;
    if (bar) {
      if (bar.parentElement !== host) {
        host.prepend(bar);
        if (typing) bar.querySelector('input').focus({ preventScroll: true });
      }
      syncBar();
      return;
    }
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
      update();
    });
    const goneSelect = document.createElement('select');
    goneSelect.id = 'yls-gone';
    goneSelect.setAttribute('aria-label', 'Silinen ve gizli videolar');
    for (const [value, label] of GONE_MODES) goneSelect.add(new Option(label, value));
    goneSelect.value = gone;
    goneSelect.addEventListener('change', () => {
      gone = goneSelect.value;
      update();
    });
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Listede ara';
    search.setAttribute('aria-label', 'Listede başlık veya kanal ara');
    search.value = query;
    let delay = 0;
    search.addEventListener('focus', () => (typing = true));
    search.addEventListener('blur', () => {
      if (!request) typing = false;
    });
    search.addEventListener('input', () => {
      clearTimeout(delay);
      delay = setTimeout(() => {
        if (query === search.value.trim()) return;
        query = search.value.trim();
        update();
      }, 400);
    });
    // Yazarken YouTube'un klavye kısayolları çalışmasın
    for (const type of ['keydown', 'keypress', 'keyup']) {
      search.addEventListener(type, (e) => e.stopPropagation());
    }
    const play = document.createElement('a');
    play.id = 'yls-play';
    play.target = '_blank';
    play.rel = 'noopener';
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
    const host = bar?.parentElement;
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
    if (request) return; // liste birazdan yenilenecek
    const found = findList();
    if (!found) {
      if (!page()) bar?.remove();
      return;
    }
    const changed = found !== list;
    if (changed) {
      clearSort();
      list = found;
    }
    ensureBar();
    updateNativeMenu();
    if (served) {
      list.classList.toggle('yls-empty', !served.count && !served.lost);
      updateGone();
      showSummary(served.complete);
      return;
    }
    if (!isActive()) {
      applySort();
      updateGone();
      return;
    }
    if (loading && !changed) return;
    if (changed || (hasMore() && !stalled)) update();
    else {
      applySort();
      updateGone();
      showSummary(!stalled);
    }
  }

  function schedule() {
    if (timer) return; // sayfa sürekli değişse de en geç 300 ms'de bir çalışsın
    const wait = bar && !bar.isConnected && page() ? 16 : 300;
    timer = setTimeout(() => {
      timer = 0;
      refresh();
    }, wait);
  }

  // YouTube listeyi istemeden hemen önce: sıralaması kayıtlıysa page.js'e haber ver (bkz. shorten).
  window.addEventListener(
    'yt-navigate',
    (e) => {
      if (request) return;
      const link = String(e.detail?.endpoint?.commandMetadata?.webCommandMetadata?.url);
      const id = link.startsWith('/playlist?') ? listIn(link.slice('/playlist'.length)) : '';
      if (saved.has(id)) document.documentElement.dataset.ylsShort = id;
    },
    true
  );

  document.addEventListener('yt-navigate-start', () => {
    if (request) request.started = true;
  });

  document.addEventListener('yt-navigate-finish', () => {
    run++;
    loading = false;
    trimmed = false;
    stalled = false;
    const { dataset } = document.documentElement;
    delete dataset.ylsStay;
    delete dataset.ylsShort;
    const id = listId();
    const asked = request?.id === id; // istek sürerken başka listeye geçilmiş olabilir
    const ours = asked && request.started; // değilse YouTube'un kendi açılışı bizden önce bitti
    const same = id !== '' && id === openId; // aynı liste yeniden açıldı: seçimler dursun
    openId = id;
    const result = ours ? readResult(dataset.ylsResult) : null;
    const want = wish();
    const matches = ours && request.full === Boolean(want);
    served = matches && result && JSON.stringify(result.want) === want ? result : null;
    const ready = served || (matches && !want && !result);
    const again = asked && !ready && (request.again || !ours); // seçim değişti ya da istek yutuldu
    slowOnly = ours && !ready && !again;
    if (served) learn(served);
    if (!asked && !same) {
      delete dataset.ylsWant; // bizim listemizdeyken kalır: aşağı inince gelecek satırlar için gerekli
      mode = savedMode();
      gone = '';
      query = '';
    }
    if (!asked && same) gone = '';
    fullLoaded = ours && request.full;
    setStatus('');
    request = null;
    clearSort();
    list = null;
    if (!asked && !same) {
      typing = false;
      bar?.remove();
    }
    if (again) requestList();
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
    const cells = new Set();
    let needed = !bar?.isConnected;
    for (const { target, addedNodes, removedNodes } of records) {
      if (bar?.contains(target)) continue;
      if (target === list) {
        needed = true;
      } else if (list.contains(target)) {
        if ([...addedNodes, ...removedNodes].every(isOurs)) continue;
        let cell = target;
        while (cell.parentElement !== list) cell = cell.parentElement;
        cells.add(cell);
      } else if (mode && !target.contains(list) && bar?.parentElement?.contains(target)) {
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
      if (['href', 'duration', 'views', 'title', 'channel', 'gone', 'secret'].some((k) => after[k] !== before[k])) {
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
