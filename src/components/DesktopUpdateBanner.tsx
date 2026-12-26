import React, { useEffect, useState } from 'react';

type UpdateState = {
  status: 'idle' | 'current' | 'available' | 'downloading' | 'ready' | 'error' | 'unavailable';
  version?: string;
  percent?: number;
};

type DesktopUpdates = {
  isDesktop?: boolean;
  checkForUpdates?: () => Promise<UpdateState>;
  downloadUpdate?: () => Promise<UpdateState>;
  installUpdate?: () => Promise<boolean>;
};

export function DesktopUpdateBanner({ onBeforeInstall }: { onBeforeInstall: () => void }) {
  const desktop = (window as unknown as { innovaDesktop?: DesktopUpdates }).innovaDesktop;
  const [state, setState] = useState<UpdateState>({ status: 'idle' });
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!desktop?.isDesktop || !desktop.checkForUpdates) return;
    let active = true;
    const check = () => {
      if (!navigator.onLine) return;
      void desktop.checkForUpdates!().then(result => {
        if (active) setState(result);
      }).catch(() => {});
    };
    check();
    const timer = window.setInterval(check, 30 * 60_000);
    window.addEventListener('online', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('online', check);
    };
  }, [desktop]);

  const download = async () => {
    if (!desktop?.downloadUpdate) return;
    setState({ status: 'downloading' });
    try { setState(await desktop.downloadUpdate()); }
    catch { setState({ status: 'error' }); }
  };

  const install = async () => {
    try {
      onBeforeInstall();
      if (!(await desktop?.installUpdate?.())) {
        setMessage('Terminez la vente en cours avant de mettre a jour.');
      }
    } catch {
      setMessage('Installation impossible pour le moment.');
    }
  };

  if (!desktop?.isDesktop || !['available', 'downloading', 'ready'].includes(state.status)) return null;
  return (
    <div role="status" className="fixed bottom-4 right-4 z-[90] max-w-sm rounded-xl bg-slate-900 p-4 text-white shadow-xl">
      <p>{state.status === 'ready' ? 'Mise a jour prete' : state.status === 'downloading' ? 'Telechargement en cours' : 'Nouvelle version disponible'} {state.version}</p>
      {state.status === 'available' && <button className="mt-2 underline" onClick={() => void download()}>Telecharger</button>}
      {state.status === 'ready' && <button className="mt-2 underline" onClick={() => void install()}>Installer et redemarrer</button>}
      {message && <p className="mt-2">{message}</p>}
    </div>
  );
}
