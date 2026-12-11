// Google returns here with the token in the URL fragment. Hand it to the PikaSite tab on the same origin,
// clear it from the address bar, and close the popup. Nothing is stored.
(function () {
  var params = new URLSearchParams(location.hash.slice(1) || location.search.slice(1))
  history.replaceState(null, '', location.pathname)
  var message = { state: params.get('state'), token: params.get('access_token'), expiresIn: params.get('expires_in'), scope: params.get('scope'), error: params.get('error') }
  try { var channel = new BroadcastChannel('pika-google-oauth'); channel.postMessage(message); channel.close() } catch { /* Older browsers: the tab shows that sign-in did not finish. */ }
  document.getElementById('message').textContent = message.token
    ? 'サインインしました。この画面は閉じてかまいません。 / Signed in. You can close this window.'
    : 'サインインできませんでした。この画面を閉じて、もう一度お試しください。 / Sign-in did not finish. Close this window and try again.'
  setTimeout(function () { window.close() }, 300)
})()
