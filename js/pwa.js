'use strict';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('[pwa]', err));
  });
}

// Botón "Instalar" (Android y escritorio; en iOS se usa Compartir > Agregar a inicio)
let installPrompt = null;
const installBtn = document.getElementById('btn-install-app');

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  installBtn?.classList.remove('hidden');
});

installBtn?.addEventListener('click', async () => {
  if (!installPrompt) return;
  await installPrompt.prompt();
  installPrompt = null;
  installBtn.classList.add('hidden');
});
