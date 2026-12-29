(function () {
  try {
    var s = JSON.parse(localStorage.getItem('arena.settings') || '{}'), th = s.theme || 'auto';
    var dark = th === 'dark' || (th === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch (e) {}
})();
