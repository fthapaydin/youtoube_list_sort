// Sayfanın kendi ortamında çalışır. Uzun listelerde binlerce satırı YouTube'a çizdirmek dakikalar
// alıyor; bunun yerine listenin devamını burada arka arkaya ister, sıralar ve YouTube'a yalnızca
// ilk satırları verir. Aşağı inildikçe gerisi bellekten gelir. content.js bir şey istemedikçe
// YouTube'a karışmaz.
//
// content.js ile <html> üzerinden konuşur:
//   data-yls-want     istenen görünüm: { id, mode, gone, query }
//   data-yls-short    açılan listenin sıralaması kayıtlı: ilk satırların çoğu çizilmesin
//   data-yls-stay     sürüyorsa liste kendi üstüne yenileniyor
//   data-yls-scanned  şimdiye kadar taranan video sayısı
//   data-yls-result   hazır görünümün özeti: { want, …tally(), kinds, hiddenIds, play, complete }
(() => {
  'use strict';

  const { parseDuration, parseViews, parseBareViews, complete, arrange, identify, markHidden, tally, isWant } = globalThis.ylsShared;
  delete globalThis.ylsShared;

  const FIRST = 20; // önce ekranı dolduracak kadar satır: YouTube bunları hızlı çizer
  const STEP = 50; // aşağı inildikçe her seferinde verilen satır
  const PLAY_MAX = 50;
  const AT_ONCE = 4; // taramada aynı anda istenen sayfa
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

  // ---- Devam anahtarı ----
  // Anahtarın içinde listenin kaçıncı videosundan başlanacağı yazar (protobuf). Bu sayı
  // değiştirilerek sayfalar sırayla beklenmeden, aynı anda istenebilir.

  const decode = (text) => atob(decodeURIComponent(text).replace(/-/g, '+').replace(/_/g, '/'));
  const encode = (bytes) => btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_');

  function readFields(bytes) {
    let at = 0;
    const number = () => {
      let value = 0;
      for (let shift = 0; ; shift += 7) {
        const c = bytes.charCodeAt(at++);
        if (!(c >= 0) || shift > 28) throw new Error('beklenmedik anahtar');
        value += (c & 127) * 2 ** shift;
        if (c < 128) return value;
      }
    };
    const fields = [];
    while (at < bytes.length) {
      const tag = number();
      if ((tag & 7) === 0) fields.push([tag >>> 3, number()]);
      else if ((tag & 7) === 2) {
        const size = number();
        fields.push([tag >>> 3, bytes.slice(at, (at += size))]);
      } else throw new Error('beklenmedik anahtar');
    }
    return fields;
  }

  function writeFields(fields) {
    const number = (n) => (n > 127 ? String.fromCharCode((n & 127) | 128) + number(Math.floor(n / 128)) : String.fromCharCode(n));
    return fields
      .map(([id, v]) => (typeof v === 'number' ? number(id * 8) + number(v) : number(id * 8 + 2) + number(v.length) + v))
      .join('');
  }

  // { offset, at(n) }: anahtarın başladığı video ve n. videodan başlayanını üreten işlev.
  // Anahtar tanıdık değilse null; o zaman sayfalar eskisi gibi sırayla istenir.
  function openToken(token) {
    try {
      const outer = readFields(decode(token));
      const inner = readFields(outer[0][1]);
      const field = (fields, id) => fields.find((f) => f[0] === id);
      const params = readFields(decode(field(inner, 3)[1]));
      const place = readFields(decode(field(params, 15)[1].replace(/^PT:/, '')));
      const offset = field(place, 1)[1];
      const size = offset / field(params, 1)[1]; // bir sayfadaki video sayısı
      const write = (n, spot) => {
        const put = (fields, id, value) => fields.map((f) => (f[0] === id ? [id, value] : f));
        const text = `PT:${encode(writeFields(put(spot, 1, n))).replace(/=+$/, '')}`;
        const page = put(put(params, 1, Math.floor(n / size)), 15, text);
        const body = writeFields(put(inner, 3, encodeURIComponent(encode(writeFields(page)))));
        return encodeURIComponent(encode(writeFields([[outer[0][0], body], ...outer.slice(1)])));
      };
      if (!(offset > 0) || write(offset, place) !== token) return null;
      // 4: önceki sayfanın son videosu; atlanan sayfalarda bilinmez, YouTube onsuz da kabul ediyor
      const spot = place.filter((f) => f[0] !== 4);
      return { offset, at: (n) => write(n, spot) };
    } catch {
      return null;
    }
  }

  // ---- Listeyi tarama ----

  const want = () => {
    try {
      const wanted = JSON.parse(root.dataset.ylsWant);
      return isWant(wanted) ? wanted : null;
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

  // Listenin devamını sonuna kadar ister; parçaları sırasıyla onPage'e verir. Sonraki sayfalar
  // beklenmeden istenir; gelen sayfa yerini tutmuyorsa atılır ve kalanı sırayla istenir.
  async function follow(items, request, body, id, onPage) {
    const rest = { ...body };
    delete rest.browseId;
    delete rest.params;
    const load = (continuation) => post(request, { ...rest, continuation });
    let more = items.find(isMore);
    let token = more && openToken(tokenOf(more));
    const ahead = [];
    for (let page = 1; more; page++) {
      if (want()?.id !== id) throw new Error('vazgeçildi');
      while (token && ahead.length < AT_ONCE) {
        const number = page + ahead.length;
        const coming = load(number === 1 ? tokenOf(more) : token.at(token.offset * number));
        ahead.push(coming.catch(() => null)); // listenin sonundan ötesi de istenmiş olabilir
      }
      let data = await ahead.shift();
      let next = findItems(data, id);
      const after = next?.find(isMore);
      // Her sayfanın sonunda bir sonrakinin başlangıcı yazar
      if (!next || (after && token && openOffset(after) !== token.offset * (page + 1))) {
        token = null;
        ahead.length = 0;
        data = await load(tokenOf(more));
        next = findItems(data, id);
        if (!next) throw new Error('beklenmedik yanıt');
      }
      more = next.find(isMore);
      onPage(next, data, more);
    }
  }

  const openOffset = (more) => openToken(tokenOf(more))?.offset;

  // YouTube bazı videoları (ör. bu ülkede kapalı olanları) listede saklar ve satırda bunu söylemez.
  // Olağan listeyi de tarayıp orada bulunmayanları işaretle.
  function findHidden(entry, request, body, id) {
    const plain = { ...body };
    delete plain.params;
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

  const moreItem = (more, token) =>
    JSON.parse(JSON.stringify(more).replace(TOKEN_PATTERN, (_, a, __, c) => a + token + c));

  // Sıradaki satırlar; arkası varsa sonuna "devamı" satırı eklenir.
  function nextItems(count) {
    const items = view.rows.splice(0, view.template ? count : view.rows.length).map((r) => r.item);
    if (view.rows.length) items.push(moreItem(view.template.more, (view.token = `${TOKEN}${Date.now()}-${view.rows.length}`)));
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

  // Sıralaması kayıtlı listede ilk 100 satır birazdan değişecek; YouTube'a yalnızca ekranı dolduracak
  // kadarını çizdir. Kalanı kaybolmaz: "devamı" satırı oradan başlatılır.
  function shorten(data) {
    const id = root.dataset.ylsShort;
    const items = id && findItems(data, id);
    const more = items?.find(isMore);
    const token = more && openToken(tokenOf(more));
    const videos = items?.findIndex((i) => !isVideo(i));
    if (!token || videos !== token.offset || videos <= FIRST) return data;
    items.splice(FIRST, items.length, moreItem(more, token.at(FIRST)));
    return data;
  }

  // Sayfa ilk açılırken liste HTML'in içinde, bu değişkenle gelir.
  function shortenFirst() {
    const settle = (value) =>
      Object.defineProperty(window, 'ytInitialData', { value, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(window, 'ytInitialData', {
      configurable: true,
      enumerable: true,
      get: () => undefined,
      set(value) {
        settle(value);
        try {
          shorten(value);
        } catch {
          // beklenmedik veri: olduğu gibi kalsın
        }
      },
    });
  }
  if (location.pathname === '/playlist' && !('ytInitialData' in window)) shortenFirst();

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
    const url = request instanceof Request ? new URL(request.url) : null;
    const path = url?.origin === location.origin ? url.pathname : ''; // başka adreslere karışma
    if (path === '/youtubei/v1/browse/edit_playlist') scans.clear(); // liste değişiyor
    const browse = path === '/youtubei/v1/browse';
    const wanted = browse ? want() : null;
    const short = browse && root.dataset.ylsShort;
    if (!wanted && !short) {
      if (browse) view = null;
      return browse && document.querySelector('.yls-loading')
        ? insist(() => original(request.clone()), request.signal)
        : original.apply(window, args);
    }
    const copy = request.clone();
    const body = await readBody(request).catch(() => ({}));
    if (view && body.continuation && body.continuation === view.token) return serveNext();
    const again = wanted && (await serveAgain(copy, body, wanted).catch(() => null));
    if (again) return again;
    const response = await insist(() => original(request.clone()), request.signal);
    const ours = wanted && body.browseId === `VL${wanted.id}`;
    if (!ours) {
      if (body.browseId) view = null; // başka sayfaya geçiliyor
      if (!short || body.browseId !== `VL${short}`) return response;
    }
    const change = (t) => (ours ? arrangeFirst(t, copy, body, wanted) : JSON.stringify(shorten(JSON.parse(t))));
    const read = response.text.bind(response);
    let result = null;
    const text = () =>
      (result ??= read().then(async (t) => {
        try {
          return await change(t);
        } catch {
          return t;
        }
      })); // beklenmedik yanıt: olduğu gibi ver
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
