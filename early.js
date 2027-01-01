// Sıralaması kayıtlı bir liste açılırken YouTube'un verisi gelmeden page.js'e haber verir (bkz. shorten).
(async () => {
  'use strict';
  const id = location.pathname === '/playlist' && new URLSearchParams(location.search).get('list');
  if (!id || !/^[\w-]{2,64}$/.test(id)) return;
  if ((await chrome.storage.local.get(id))[id]) document.documentElement.dataset.ylsShort = id;
})();
