// Classic script: if the lookup's module entry point never started (a failed import, or
// the page opened as a file or from another server instead of `npm run live`), replace
// the loading state with a visible error. It cannot import ui/live-copy.js, so its
// strings live here.
(function boot() {
  window.addEventListener('load', function onLoad() {
    if (document.documentElement.dataset.boot === 'started') return;
    var box = document.getElementById('load-error');
    box.textContent = 'The lookup could not load. From market-xray/, run npm run live and open http://127.0.0.1:4175/ui/live.html. The browser console names any other error.';
    box.hidden = false;
    document.getElementById('feed-status').textContent = 'Not loaded';
    document.getElementById('page').setAttribute('aria-busy', 'false');
  });
}());
