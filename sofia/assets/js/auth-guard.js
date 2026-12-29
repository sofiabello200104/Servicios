/* Central 401 handling: every same-origin /api/* call goes through fetch, so a
   single wrapper sends the user back to the login page when the session has
   expired (or was never created). Also wires the sidebar "Cerrar sesión" button.
   Loaded before every other script so all later fetch calls are covered. */
(function () {
  'use strict';
  var nativeFetch = window.fetch.bind(window);
  var redirecting = false;

  function toLogin() {
    if (redirecting) return;
    redirecting = true;
    window.location.assign('/login');
  }

  function isApiUrl(input) {
    var raw = typeof input === 'string' ? input : (input && input.url) || '';
    try {
      var u = new URL(raw, window.location.href);
      return u.origin === window.location.origin && u.pathname.indexOf('/api/') === 0 &&
        u.pathname !== '/api/login' && u.pathname !== '/api/logout';
    } catch (e) { return false; }
  }

  window.fetch = function (input, init) {
    return nativeFetch(input, init).then(function (res) {
      if (res.status === 401 && isApiUrl(input)) toLogin();
      return res;
    });
  };

  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('logout-btn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      btn.disabled = true;
      nativeFetch('/api/logout', { method: 'POST' })
        .catch(function () { /* fall through: the login page re-checks the session */ })
        .then(toLogin);
    });
  });
})();
