// Apply language and colour mode before the first paint.
(function () {
  var l = localStorage.getItem('lang') || 'ar', m = localStorage.getItem('mode') || 'auto';
  var d = document.documentElement; d.lang = l; d.dir = l === 'ar' ? 'rtl' : 'ltr';
  d.dataset.mode = m === 'dark' || (m === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
})();
