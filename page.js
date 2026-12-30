// Sayfanın kendi ortamında çalışır. "Yalnızca silinenler" seçilince listenin devamını YouTube'a
// çizdirmeden arka arkaya ister ve ona yalnızca silinen videoları verir; böylece binlerce
// videoluk listelerde silinenler çok daha hızlı bulunur. Ayrıca liste sıralanırken bağlantı
// koparsa isteği yineler, çünkü YouTube yinelemiyor. Bunların dışında hiçbir şeye dokunmaz.
// content.js ile <html> üzerindeki data-yls-only (liste kimliği) ve data-yls-scanned ile konuşur.
(() => {
  'use strict';

  const root = document.documentElement;
  const original = window.fetch;

  const textOf = (t) =>
    (typeof t === 'string' ? t : t?.simpleText ?? t?.content ?? t?.runs?.map((r) => r.text).join('') ?? '').trim();

  const isVideo = (item) => Boolean(item?.playlistVideoRenderer || item?.lockupViewModel);

  // content.js içindeki "gone" ölçütüyle aynı: süresi yok, adı da yok ya da "[Silinmiş video]" gibi.
  function isGone(item) {
    const old = item.playlistVideoRenderer;
    const hasLength = old
      ? Boolean(old.lengthText || old.lengthSeconds)
      : /"text":"(\d+:)?\d{1,2}:\d{2}"/.test(JSON.stringify(item.lockupViewModel.contentImage ?? ''));
    if (hasLength) return false;
    const title = textOf(old ? old.title : item.lockupViewModel.metadata?.lockupMetadataViewModel?.title);
    return !title || /^\[.*(video|vidéo).*\]$/i.test(title);
  }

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

  const isMore = (item) => Boolean(item && !isVideo(item) && tokenOf(item));
  const tokenOf = (item) =>
    JSON.stringify(item ?? '').match(/"continuationCommand":\{[^{}]*?"token":"([^"]+)"/)?.[1] ?? null;

  async function readBody(request) {
    const body = request.clone().body;
    const gzip = request.headers.get('content-encoding') === 'gzip';
    return new Response(gzip ? body.pipeThrough(new DecompressionStream('gzip')) : body).json();
  }

  async function collect(text, request, id) {
    const { browseId, params, ...body } = await readBody(request);
    if (browseId !== `VL${id}` || !params) return text; // yalnızca silinenleri isteyen ilk istek
    const data = JSON.parse(text);
    const items = findItems(data, id);
    if (!items) return text;
    const active = () => root.dataset.ylsOnly === id && !request.signal.aborted;

    const videos = items.filter(isVideo);
    let scanned = videos.length;
    let more = items.find(isMore);
    // İlk satır her zaman kalır: content.js listeyi onun yardımıyla bulur ve onu gizler.
    const kept = videos.filter((item, i) => isGone(item) || i === 0);
    root.dataset.ylsScanned = String(scanned);

    try {
      const headers = new Headers(request.headers);
      headers.delete('content-encoding');
      while (more && active()) {
        const response = await original(request.url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...body, continuation: tokenOf(more) }),
          credentials: 'include',
          signal: request.signal,
        });
        if (!response.ok) break;
        const next = findItems(await response.json(), id);
        if (!next) break;
        const found = next.filter(isVideo);
        kept.push(...found.filter(isGone));
        scanned += found.length;
        more = next.find(isMore);
        root.dataset.ylsScanned = String(scanned);
      }
    } catch {
      // Yarıda kalırsa "devamı" satırı listede durur ve YouTube kaldığı yerden sürdürür.
    }
    items.splice(0, items.length, ...kept, ...(more ? [more] : []));
    return JSON.stringify(data);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function retry(request) {
    for (let left = 3; ; left--) {
      try {
        return await original(request.clone());
      } catch (error) {
        if (!left || request.signal.aborted) throw error;
        await sleep(2000);
      }
    }
  }

  window.fetch = async function (...args) {
    const request = args[0];
    if (!(request instanceof Request) || !request.url.includes('/youtubei/v1/browse')) {
      return original.apply(this, args);
    }
    const id = root.dataset.ylsOnly;
    if (!id) return document.querySelector('.yls-loading') ? retry(request) : original.apply(this, args);
    const copy = request.clone();
    const response = await original.apply(this, args);
    const read = response.text.bind(response);
    let result = null;
    const text = () =>
      (result ??= read().then((t) => collect(t, copy, id).catch(() => t))); // beklenmedik yanıt: olduğu gibi ver
    Object.defineProperties(response, {
      text: { value: text },
      json: { value: async () => JSON.parse(await text()) },
    });
    return response;
  };
})();
