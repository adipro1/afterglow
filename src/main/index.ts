import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import {
  IpcChannels,
  LyricsExportSchema,
  StoredLyricsSchema,
  TrackKeySchema,
  WindowCommandSchema,
  type WindowState,
} from '@shared/ipc';
import { declareAppProtocol, serveApp } from './app-protocol';
import { LyricsLibrary } from './lyrics-library';
import { SettingsStore } from './settings-store';
import { createMainWindow, getWindowState } from './window';

// Tests isolate app data so they never touch the owner's real settings.
// Environment switches only exist while developing: an installed app ignores them.
const userDataOverride = app.isPackaged ? undefined : process.env['AFTERGLOW_USER_DATA'];
if (userDataOverride) app.setPath('userData', userDataOverride);

// Never let Windows/Chromium demote the renderer to a low-priority "background" process when
// the window loses focus — the visualisation keeps playing and must stay smooth.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

declareAppProtocol();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let mainWindow: BrowserWindow | null = null;

  /** Only the app's own page may talk to the main process. */
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) =>
    !!mainWindow && event.senderFrame === mainWindow.webContents.mainFrame;
  const handle = (channel: string, fn: (event: IpcMainInvokeEvent, raw: unknown) => unknown) =>
    ipcMain.handle(channel, (event, raw: unknown) => {
      if (!trusted(event)) throw new Error('Not allowed.');
      return fn(event, raw);
    });

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    app.setAppUserModelId('com.afterglow.app');
    serveApp(join(__dirname, '../renderer'));
    // Electron's hidden default menu would reload the page on Ctrl+R (losing the opened music) or
    // zoom it. Only development needs it.
    if (app.isPackaged || !process.env['ELECTRON_RENDERER_URL']) Menu.setApplicationMenu(null);
    const settings = new SettingsStore();
    // The page never needs the camera, microphone, location or notifications.
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    ipcMain.on(IpcChannels.windowCommand, (event, raw: unknown) => {
      const cmd = WindowCommandSchema.safeParse(raw);
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!cmd.success || !win || !trusted(event)) return;
      switch (cmd.data) {
        case 'minimize':
          win.minimize();
          break;
        case 'toggle-maximize':
          if (win.isMaximized()) win.unmaximize();
          else win.maximize();
          break;
        case 'toggle-fullscreen':
          win.setFullScreen(!win.isFullScreen());
          break;
        case 'close':
          win.close();
          break;
      }
    });

    handle(IpcChannels.windowStateRequest, (event): WindowState | null => {
      const win = BrowserWindow.fromWebContents(event.sender);
      return win ? getWindowState(win) : null;
    });

    const library = new LyricsLibrary();
    handle(IpcChannels.lyricsList, () => library.list());
    handle(IpcChannels.lyricsSave, (_e, raw) => {
      const entry = StoredLyricsSchema.safeParse(raw);
      if (!entry.success) throw new Error('Those lyrics could not be saved (invalid data).');
      return library.save(entry.data);
    });
    handle(IpcChannels.lyricsRemove, (_e, raw) => {
      const key = TrackKeySchema.safeParse(raw);
      if (key.success) return library.remove(key.data);
    });
    handle(IpcChannels.lyricsExport, async (event, raw) => {
      const file = LyricsExportSchema.safeParse(raw);
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!file.success || !win) throw new Error('Those lyrics could not be exported.');
      // Only a name is suggested; the user picks the folder in the system dialog.
      const name = [...file.data.fileName]
        .map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? '_' : ch))
        .join('')
        .slice(0, 200);
      const result = await dialog.showSaveDialog(win, {
        title: 'Export lyrics',
        defaultPath: name.endsWith('.lrc') ? name : `${name}.lrc`,
        filters: [{ name: 'LRC lyrics', extensions: ['lrc'] }],
      });
      if (result.canceled || !result.filePath) return false;
      await fs.writeFile(result.filePath, file.data.text, 'utf8');
      return true;
    });

    mainWindow = createMainWindow(settings);
    mainWindow.on('closed', () => (mainWindow = null));

    // Wait for the last settings write (the window position) before really quitting.
    let flushed = false;
    app.on('before-quit', (event) => {
      if (flushed) return;
      event.preventDefault();
      void settings.flush().finally(() => {
        flushed = true;
        app.quit();
      });
    });
  });

  app.on('window-all-closed', () => app.quit());
}
