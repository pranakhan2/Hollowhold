// Entry point. The game needs WebGL2 from its first line, so check for it before loading anything else. The check
// uses a throwaway canvas, so that three.js gets to create the real one's context with its own settings.
const busyMessage = document.getElementById('busy');

function showFailure(message) {
  busyMessage.style.display = 'block';
  busyMessage.textContent = message;
}

if (!document.createElement('canvas').getContext('webgl2')) {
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
