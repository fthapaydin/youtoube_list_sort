// content.js (satırları okur) ve page.js (YouTube'un verisini okur) aynı kurallarla sıralasın diye ortak.
(() => {
  'use strict';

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

  // { duration, views, title, channel } bilgisine sıralama ve arama için gerekenleri ekler.
  function complete(info) {
    // Silinen veya gizliye alınan videoların süresi, adı ve kanalı gelmez
    info.gone = info.duration === null && (!info.title || /^\[.*(video|vidéo).*\]$/i.test(info.title));
    if (info.gone) info.views = null;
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

  // rows: [{ info, … }]; seçeneklere uyanları istenen sırayla döndürür.
  function arrange(rows, { mode, gone, query }) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const [key, direction] = mode.split('-');
    const dir = direction === 'asc' ? 1 : -1;
    return rows
      .filter(
        ({ info }) =>
          (gone !== 'only' || info.gone) && (gone || !info.gone) && words.every((w) => info.search.includes(w))
      )
      .sort((a, b) => compare(a.info, b.info, key, dir));
  }

  globalThis.ylsShared = { parseDuration, parseViews, parseBareViews, complete, arrange };
})();
