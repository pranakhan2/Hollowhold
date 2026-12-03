// Entry point. The game needs WebGL2 from its first line, so check for it before loading anything else.
const canvas = document.getElementById('c');
const busyMessage = document.getElementById('busy');

function showFailure(message) {
  busyMessage.style.display = 'block';
  busyMessage.textContent = message;
}

if (!canvas.getContext('webgl2', { antialias: true })) {
  showFailure('This browser has no WebGL2 support.');
} else {
  import('./start.js').catch((error) => {
    console.error(error);
    showFailure('Hollowhold could not start: ' + error.message);
  });
}

// Offline support and "install as an app". Only over http(s); localhost counts as secure.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((error) => console.warn('No offline support:', error.message));
}
