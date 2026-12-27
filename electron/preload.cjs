const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('innovaDesktop', {
  isDesktop: true,
  platform: process.platform,
  appName: 'Innova Group',
  // H5 — Signaler au processus principal qu'une vente est en cours (bloque les mises à jour)
  setSaleInProgress: (inProgress) => ipcRenderer.send('innova:sale-in-progress', Boolean(inProgress)),
  // H2 — Mettre en file le résumé WhatsApp quotidien automatique
  queueWhatsappSummary: (payload) => ipcRenderer.invoke('innova:queue-whatsapp', payload),
  // H5 — Vérifier les mises à jour disponibles (si electron-updater installé)
  checkForUpdates: () => ipcRenderer.invoke('innova:check-updates'),
  downloadUpdate: () => ipcRenderer.invoke('innova:download-update'),
  installUpdate: () => ipcRenderer.invoke('innova:install-update'),
  // Alertes système persistantes (notification native Windows + clignotement barre des tâches)
  showUrgentAlert: (payload) => ipcRenderer.invoke('innova:show-urgent-alert', payload),
  clearUrgentAlert: () => ipcRenderer.send('innova:clear-urgent-alert'),
});
