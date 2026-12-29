/* SOFIA login page script (served at /login.js, public). Kept as an external
   file because the server CSP does not allow inline scripts. */
(function () {
  'use strict';
  var form = document.getElementById('login-form');
  var errorBox = document.getElementById('login-error');
  var submit = document.getElementById('login-submit');

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    errorBox.hidden = true;
    submit.disabled = true;
    var label = submit.textContent;
    submit.textContent = 'Ingresando…';
    fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user: document.getElementById('user').value,
        password: document.getElementById('password').value
      })
    })
      .then(function (res) {
        if (res.ok) { window.location.assign('/'); return; }
        if (res.status === 503) showError('El acceso no está configurado en el servidor.');
        else if (res.status === 401) showError('Usuario o contraseña incorrectos.');
        else showError('No se pudo iniciar sesión. Intenta de nuevo.');
      })
      .catch(function () { showError('No se pudo conectar con el servidor.'); })
      .then(function () { submit.disabled = false; submit.textContent = label; });
  });
})();
