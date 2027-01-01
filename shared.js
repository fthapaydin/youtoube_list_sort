// content.js (satırları okur) ve page.js (YouTube'un verisini okur) aynı kurallarla sıralasın diye ortak.
(() => {
  'use strict';

  // Sayfadan gelen hiçbir kimliğe ve ayara güvenme: biçimi tutmayan kullanılmaz.
  const isVideoId = (id) => typeof id === 'string' && /^[\w-]{11}$/.test(id);
  const isListId = (id) => typeof id === 'string' && /^[\w-]{2,64}$/.test(id);
  const isWant = (w) =>
    isListId(w?.id) &&
    typeof w.mode === 'string' &&
    /^((duration|views|titleKey|channelKey)-(asc|desc))?$/.test(w.mode) &&
    Object.hasOwn(SHOWN, w.gone) &&
    typeof w.query === 'string';

  const isTurkish = () => document.documentElement.lang.toLowerCase().startsWith('tr');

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

  // ---- Silinmiş mi, gizli mi? ----
  // Kendi listelerinde YouTube adın yerine "[Gizli video]" ya da "[Silinen video]" yazar.
  // Başkalarının listelerinde sebep gelmez; videonun bilgi adresi gizliye 403, silinene 404 verir.

  const send = globalThis.fetch.bind(globalThis);
  const ASK_AT_ONCE = 8;
  const kinds = new Map(); // video → true: gizli, false: silinmiş, null: anlaşılamadı
  const asking = new Map();
  const hidden = new Set(); // adı ve süresi gelen ama YouTube'un listede sakladığı videolar (ör. ülkede kapalı)
  const line = [];
  let free = ASK_AT_ONCE;

  function kindFromTitle(title) {
    if (/gizli|private/i.test(title)) return true;
    return /silin|deleted/i.test(title) ? false : null;
  }

  async function ask(id) {
    if (free) free--;
    else await new Promise((r) => line.push(r));
    let kind = null;
    try {
      const url = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
      const { status } = await send(`https://www.youtube.com/oembed?format=json&url=${url}`, {
        credentials: 'omit',
        signal: AbortSignal.timeout(8000),
      });
      if (status === 401 || status === 403) kind = true;
      else if (status === 400 || status === 404) kind = false;
    } catch {
      // bağlantı koptu: "silinmiş veya gizli" olarak kalır
    }
    kinds.set(id, kind);
    if (line.length) line.shift()();
    else free++;
  }

  // Sebebi bilinmeyen kayıp videoları sorar; yeni bir şey öğrenildiyse true döner.
  async function identify(infos) {
    const open = infos.filter((i) => i.gone && i.secret === null && isVideoId(i.id) && kinds.get(i.id) !== null);
    await Promise.all(
      open.map(({ id }) => {
        if (!kinds.has(id) && !asking.has(id)) asking.set(id, ask(id));
        return asking.get(id);
      })
    );
    for (const info of open) info.secret = kinds.get(info.id) ?? null;
    return open.some((i) => i.secret !== null);
  }

  // page.js'in öğrendiklerini content.js'e taşır.
  function learn({ kinds: found, hiddenIds }) {
    for (const [id, kind] of Object.entries(found)) if (isVideoId(id)) kinds.set(id, kind === true);
    hiddenIds.filter(isVideoId).forEach(markHidden);
  }
  const markHidden = (id) => hidden.add(id);

  const TEXT_MAX = 300; // YouTube'da başlık en çok 100 karakter; aşırı uzun metin sayfayı kilitlemesin

  // { id, duration, views, title, channel } bilgisine sıralama ve arama için gerekenleri ekler.
  function complete(info) {
    info.title = info.title.slice(0, TEXT_MAX);
    info.channel = info.channel.slice(0, TEXT_MAX);
    // Silinen veya gizliye alınan videoların süresi, adı ve kanalı gelmez
    info.gone = info.duration === null && (!info.title || /^\[.*(video|vidéo).*\]$/i.test(info.title));
    if (info.gone) info.views = null;
    info.secret = info.gone ? kindFromTitle(info.title) ?? kinds.get(info.id) ?? null : false;
    // Sonradan öğrenilir; o yüzden her seferinde kayda bak
    Object.defineProperty(info, 'hidden', { get: () => !info.gone && hidden.has(info.id) });
    info.titleKey = sortKey(info.title);
    info.channelKey = sortKey(info.channel);
    info.search = fold(`${info.title} ${info.channel}`);
    return info;
  }

  function compare(a, b, key, dir) {
    if (!key) return 0; // YouTube sırası
    if (a.gone !== b.gone) return a.gone - b.gone; // silinenler sonda
    const x = a[key];
    const y = b[key];
    const noX = x === null || x === '';
    const noY = y === null || y === '';
    if (noX || noY) return noX - noY; // bilgisi olmayanlar hep sonda
    return dir * (typeof x === 'string' ? collator.compare(x, y) : x - y);
  }

  // Kayıp videolar seçimi: '' gösterme, 'show' hepsiyle birlikte, 'deleted' / 'private' yalnızca onlar.
  // YouTube'un sakladıkları da gizlilerle birlikte çıkar.
  const SHOWN = {
    '': (i) => !i.gone,
    show: () => true,
    deleted: (i) => i.gone && i.secret !== true,
    private: (i) => i.hidden || (i.gone && i.secret === true),
  };

  // rows: [{ info, … }]; seçeneklere uyanları istenen sırayla döndürür.
  function arrange(rows, { mode, gone, query }) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const [key, direction] = mode.split('-');
    const dir = direction === 'asc' ? 1 : -1;
    return rows
      .filter(({ info }) => SHOWN[gone](info) && words.every((w) => info.search.includes(w)))
      .sort((a, b) => compare(a.info, b.info, key, dir));
  }

  // Durum yazısı için sayılar
  function tally(rows) {
    const lost = rows.filter((r) => r.info.gone);
    return {
      count: rows.length - lost.length,
      seconds: rows.reduce((s, r) => s + (r.info.duration || 0), 0),
      lost: lost.length,
      deleted: lost.filter((r) => r.info.secret === false).length,
      secret: lost.filter((r) => r.info.secret === true).length,
      hidden: rows.filter((r) => r.info.hidden).length,
    };
  }

  globalThis.ylsShared = {
    parseDuration, parseViews, parseBareViews, complete, arrange, identify, learn, markHidden, tally,
    isVideoId, isListId, isWant,
  };
})();
