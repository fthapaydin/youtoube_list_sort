// Sayfanın kendi ortamında çalışır. Uzun listelerde binlerce satırı YouTube'a çizdirmek dakikalar
// alıyor; bunun yerine listenin devamını burada arka arkaya ister, sıralar ve YouTube'a yalnızca
// ilk satırları verir. Aşağı inildikçe gerisi bellekten gelir. content.js bir şey istemedikçe
// YouTube'a karışmaz.
//
// content.js ile <html> üzerinden konuşur:
//   data-yls-want     istenen görünüm: { id, mode, gone, query }
//   data-yls-stay     sürüyorsa liste kendi üstüne yenileniyor
//   data-yls-scanned  şimdiye kadar taranan video sayısı
//   data-yls-result   hazır görünümün özeti: { want, …tally(), kinds, hiddenIds, play, complete }
(() => {
  'use strict';

  const { parseDuration, parseViews, parseBareViews, complete, arrange, identify, markHidden, tally } = globalThis.ylsShared;
  delete globalThis.ylsShared;

  const FIRST = 20; // önce ekranı dolduracak kadar satır: YouTube bunları hızlı çizer
  const STEP = 50; // aşağı inildikçe her seferinde verilen satır
  const PLAY_MAX = 50;
  const KEEP_MS = 10 * 60 * 1000;
  const KEEP_LISTS = 2;
  const TOKEN = 'yls-';

  const root = document.documentElement;
  const original = window.fetch;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- YouTube'un verisini okuma ----

  const textOf = (t) =>
    (typeof t === 'string' ? t : t?.simpleText ?? t?.content ?? t?.runs?.map((r) => r.text).join('') ?? '').trim();

  const isVideo = (item) => Boolean(item?.playlistVideoRenderer || item?.lockupViewModel);

  const TOKEN_PATTERN = /("continuationCommand":\{[^{}]*?"token":")([^"]+)(")/;
  const tokenOf = (item) => JSON.stringify(item ?? '').match(TOKEN_PATTERN)?.[2] ?? null;
  const isMore = (item) => Boolean(item && !isVideo(item) && tokenOf(item));

  // Yanıtın içinde bu listenin videolarını taşıyan diziyi bulur.
  function findItems(node, id) {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      const video = node.find(isVideo);
      if (video && JSON.stringify(video).includes(`"playlistId":"${id}"`)) return node;
    }
    for (const key of Object.keys(node)) {
      const found = findItems(node[key], id);
      if (found) return found;
    }
    return null;
  }

  function readOld(video) {
    const about = textOf(video.videoInfo);
    return {
      id: video.videoId,
      duration: Number(video.lengthSeconds) || parseDuration(textOf(video.lengthText)),
      views: about.split('•').map(parseViews).find((v) => v !== null) ?? parseBareViews(about),
      title: textOf(video.title),
      channel: textOf(video.shortBylineText),
    };
  }

  function readNew(video) {
    const badge = JSON.stringify(video.contentImage ?? '').match(/"text":"((?:\d+:)?\d{1,2}:\d{2})"/)?.[1];
    const about = video.metadata?.lockupMetadataViewModel;
    const parts = (about?.metadata?.contentMetadataViewModel?.metadataRows ?? []).flatMap((r) => r.metadataParts ?? []);
    let views = null;
    for (const part of parts) {
      views = parseViews(part.accessibilityLabel ?? '') ?? parseViews(textOf(part.text));
      if (views !== null) break;
    }
    const owner = parts.find((p) => JSON.stringify(p.text?.commandRuns ?? '').includes('"browseId":"UC'));
    return {
      id: video.contentId,
      duration: badge ? parseDuration(badge) : null,
      views: views ?? parseBareViews(parts.map((p) => textOf(p.text)).join(' • ')),
      title: textOf(about?.title),
      channel: textOf(owner?.text),
    };
  }

  const toRow = (item) => ({
    item,
    info: complete(item.playlistVideoRenderer ? readOld(item.playlistVideoRenderer) : readNew(item.lockupViewModel)),
  });

  async function readBody(request) {
    const { body } = request.clone();
    const gzip = request.headers.get('content-encoding') === 'gzip';
    return new Response(gzip ? body.pipeThrough(new DecompressionStream('gzip')) : body).json();
  }

  // ---- Listeyi tarama ----

  const want = () => {
    try {
      return JSON.parse(root.dataset.ylsWant);
    } catch {
      return null;
    }
  };

  const scans = new Map(); // "liste|params" → tarama; sıralama değişince liste yeniden istenmez
  let view = null; // ekrandaki görünüm: taramasının anahtarı ve YouTube'a henüz verilmemiş satırları

  const keyOf = (body) => `${body.browseId}|${body.params ?? ''}`;

  const signature = (items) =>
    items.filter(isVideo).map((i) => i.playlistVideoRenderer?.setVideoId ?? i.lockupViewModel?.contentId).join();

  // Bağlantı kopunca YouTube yinelemiyor; biz yineleyelim.
  async function insist(send, signal) {
    for (let left = 3; ; left--) {
      try {
        const response = await send();
        if (response.status < 500 || !left) return response;
      } catch (error) {
        if (!left || signal?.aborted) throw error;
      }
      await sleep(2000);
    }
  }

  function scan(items, request, body, id, key) {
    const mark = signature(items);
    const known = scans.get(key);
    if (known && known.mark === mark && Date.now() - known.at < KEEP_MS) {
      root.dataset.ylsScanned = String(known.rows.length);
      return known;
    }
    const entry = { mark, at: Date.now(), rows: items.filter(isVideo).map(toRow), complete: false };
    scans.delete(key);
    scans.set(key, entry);
    while (scans.size > KEEP_LISTS) scans.delete(scans.keys().next().value);

    entry.done = (async () => {
      root.dataset.ylsScanned = String(entry.rows.length);
      await follow(items, request, body, id, (next, data, more) => {
        entry.rows.push(...next.filter(isVideo).map(toRow));
        // Satırları bellekten verirken kullanılacak yanıt kalıbı
        entry.template ??= { data, items: next, more: structuredClone(more ?? items.find(isMore)) };
        root.dataset.ylsScanned = String(entry.rows.length);
      });
      entry.complete = true;
    })().catch(() => {
      if (scans.get(key) === entry) scans.delete(key); // eldekini göster ama saklama
    });
    return entry;
  }

  async function post(request, body) {
    const headers = new Headers(request.headers);
    headers.delete('content-encoding');
    const send = () =>
      original(request.url, { method: 'POST', headers, body: JSON.stringify(body), credentials: 'include' });
    const response = await insist(send);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  // Listenin devamını sonuna kadar ister; her parçayı onPage'e verir.
  async function follow(items, request, { browseId, params, ...rest }, id, onPage) {
    let more = items.find(isMore);
    while (more) {
      if (want()?.id !== id) throw new Error('vazgeçildi');
      const data = await post(request, { ...rest, continuation: tokenOf(more) });
      const next = findItems(data, id);
      if (!next) throw new Error('beklenmedik yanıt');
      more = next.find(isMore);
      onPage(next, data, more);
    }
  }

  // YouTube bazı videoları (ör. bu ülkede kapalı olanları) listede saklar ve satırda bunu söylemez.
  // Olağan listeyi de tarayıp orada bulunmayanları işaretle.
  function findHidden(entry, request, { params, ...plain }, id) {
    entry.hidden ??= (async () => {
      const seen = new Set();
      const note = (items) => {
        for (const item of items.filter(isVideo)) seen.add(toRow(item).info.id);
        if (entry.complete) root.dataset.ylsScanned = String(seen.size);
      };
      const items = findItems(await post(request, plain), id);
      if (!items) throw new Error('beklenmedik yanıt');
      note(items);
      await follow(items, request, plain, id, note);
      await entry.done;
      for (const { info } of entry.rows) if (!info.gone && !seen.has(info.id)) markHidden(info.id);
    })().catch(() => {
      entry.hidden = null; // bir dahaki seçimde yeniden dene
    });
    return entry.hidden;
  }

  const explain = (entry, request, body, id) =>
    Promise.all([findHidden(entry, request, body, id), entry.done.then(() => identify(entry.rows.map((r) => r.info)))]);

  // ---- YouTube'a verme ----

  const moreItem = (template, token) =>
    JSON.parse(JSON.stringify(template.more).replace(TOKEN_PATTERN, (_, a, __, c) => a + token + c));

  // Sıradaki satırlar; arkası varsa sonuna "devamı" satırı eklenir.
  function nextItems(count) {
    const items = view.rows.splice(0, view.template ? count : view.rows.length).map((r) => r.item);
    if (view.rows.length) items.push(moreItem(view.template, (view.token = `${TOKEN}${Date.now()}-${view.rows.length}`)));
    return items;
  }

  async function arrangeFirst(text, request, body, wanted) {
    const data = JSON.parse(text);
    const items = findItems(data, wanted.id);
    if (!items) return text;
    const key = keyOf(body);
    const entry = scan(items, request, body, wanted.id, key);
    entry.page = { data, items };
    if (wanted.gone) findHidden(entry, request, body, wanted.id); // taramayla aynı anda yürüsün
    await entry.done;
    if (want()?.gone) await explain(entry, request, body, wanted.id);
    const latest = want(); // tarama sürerken seçim değişmiş olabilir
    if (latest?.id !== wanted.id || (latest.gone && !body.params)) return text;
    return fill(entry, key, latest);
  }

  // Taranmış listeyi istenen görünüme göre dizer ve YouTube'un beklediği yanıtı üretir.
  function fill(entry, key, wanted) {
    const { data, items } = entry.page;
    const rows = arrange(entry.rows, wanted);
    const alive = rows.filter((r) => !r.info.gone);
    root.dataset.ylsResult = JSON.stringify({
      want: wanted,
      ...tally(rows),
      kinds: Object.fromEntries(
        rows.filter((r) => r.info.gone && r.info.secret !== null).map((r) => [r.info.id, r.info.secret])
      ),
      hiddenIds: rows.filter((r) => r.info.hidden).map((r) => r.info.id),
      play: [...new Set(alive.map((r) => r.info.id))].slice(0, PLAY_MAX),
      complete: entry.complete,
    });
    view = { key, rows: [...rows], template: entry.template };
    // Hiç satır yoksa biri kalır: content.js listeyi onun yardımıyla bulur ve onu gizler.
    items.splice(0, items.length, ...(rows.length ? nextItems(FIRST) : [entry.rows[0].item]));
    return JSON.stringify(data);
  }

  const reply = (text) => new Response(text, { headers: { 'content-type': 'application/json; charset=UTF-8' } });

  function serveNext() {
    const { data, items } = view.template;
    items.splice(0, items.length, ...nextItems(STEP));
    return reply(JSON.stringify(data));
  }

  // Liste ekrandayken yalnızca sırası değişiyorsa YouTube'a hiç sorma.
  async function serveAgain(request, body, wanted) {
    const key = keyOf(body);
    const entry = view?.key === key ? scans.get(key) : null;
    if (wanted.gone && !body.params) return null;
    if (body.browseId !== `VL${wanted.id}` || !entry?.complete || Date.now() - entry.at > KEEP_MS) return null;
    if (wanted.gone) await explain(entry, request, body, wanted.id);
    const latest = want(); // bu arada seçim değişmiş olabilir
    return reply(fill(entry, key, latest?.id === wanted.id ? latest : wanted));
  }

  // Sıralama değişince liste kendi üstüne açılır; bu, "Geri" tuşu için yeni bir adım sayılmasın.
  const listOf = (url) => (url.pathname === '/playlist' ? url.searchParams.get('list') : null);
  window.navigation?.addEventListener('navigate', (e) => {
    const next = root.dataset.ylsStay && e.navigationType === 'push' ? listOf(new URL(e.destination.url)) : null;
    if (next && next === listOf(new URL(location.href)) && e.cancelable) e.preventDefault();
  });

  async function ourFetch(...args) {
    const request = args[0];
    const url = request instanceof Request ? request.url : '';
    if (url.includes('/youtubei/v1/browse/edit_playlist')) scans.clear(); // liste değişiyor
    const wanted = url.includes('/youtubei/v1/browse?') || url.endsWith('/youtubei/v1/browse') ? want() : null;
    if (!wanted) {
      if (url.includes('/youtubei/v1/browse')) view = null;
      return url.includes('/youtubei/v1/browse') && document.querySelector('.yls-loading')
        ? insist(() => original(request.clone()), request.signal)
        : original.apply(window, args);
    }
    const copy = request.clone();
    const body = await readBody(request).catch(() => ({}));
    if (view && body.continuation && body.continuation === view.token) return serveNext();
    const again = await serveAgain(copy, body, wanted);
    if (again) return again;
    const response = await insist(() => original(request.clone()), request.signal);
    if (body.browseId !== `VL${wanted.id}`) {
      if (body.browseId) view = null; // başka sayfaya geçiliyor
      return response;
    }
    const read = response.text.bind(response);
    let result = null;
    const text = () =>
      (result ??= read().then((t) => arrangeFirst(t, copy, body, wanted).catch(() => t))); // beklenmedik yanıt: olduğu gibi ver
    Object.defineProperties(response, {
      text: { value: text },
      json: { value: async () => JSON.parse(await text()) },
    });
    return response;
  }

  // Başka eklentiler (ör. AdBlock) bunun üstüne kendi sarmalını koyabilir; sakın geri alma,
  // yoksa iki sarmal birbirini sonsuza kadar çağırır.
  window.fetch = ourFetch;
})();
