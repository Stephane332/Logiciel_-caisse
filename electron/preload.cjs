const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('innovaDesktop', {
  isDesktop: true,
  platform: process.platform,
  appName: 'Innova Group',
});
