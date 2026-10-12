// Classic script: if the module entry point never started (a failed import, a broken
// fixture, or the page opened as a file instead of through `npm run ui`), replace the
// loading state with a visible error. It cannot import ui/copy.js, so its strings live here.
(function boot() {
  window.addEventListener('load', function onLoad() {
    if (document.documentElement.dataset.boot === 'started') return;
    var box = document.getElementById('load-error');
    box.textContent = 'The screen could not load. From market-xray/, run npm run ui and open http://127.0.0.1:4174/ui/ — browsers do not load these modules from a file. The browser console names any other error.';
    box.hidden = false;
    document.getElementById('feed-status').textContent = 'Not loaded';
    document.getElementById('page').setAttribute('aria-busy', 'false');
  });
}());
