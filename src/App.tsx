import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type GameTDBMeta,
  type HashResult,
  type LocalGameEntry,
  type OperationHistoryEntry,
  type RedumpMeta,
  type SDGameEntry,
} from './types/domain.ts';
import {detectBrowserCapabilities, translateFsError} from './core/fs/sdAdapter.ts';
import {conversionEngine, type ConversionCapabilities} from './core/conversion/engine.ts';
import {parseGameTdbXmlOrTxt} from './core/naming/paths.ts';
import {parseRedumpDat} from './core/verification/redumpDat.ts';
import {
  fetchBundledDataManifest,
  fetchBundledText,
  type BundledDataManifest,
} from './core/data/remoteSync.ts';
import {
  addHistoryEntry,
  clearGameTdbDictionary,
  clearHistoryEntries,
  clearRedumpEntries,
  loadGameTdbDictionary,
  loadHistoryEntries,
  loadRedumpMeta,
  loadSettings,
  saveGameTdbDictionary,
  saveRedumpEntries,
  saveSettings,
} from './db/indexedDb.ts';
import {useTheme} from './hooks/useTheme.ts';
import {useOnlineStatus} from './hooks/useOnlineStatus.ts';
import {useLocalLibrary} from './hooks/useLocalLibrary.ts';
import {useSDLibrary} from './hooks/useSDLibrary.ts';
import {useTransferQueue} from './hooks/useTransferQueue.ts';
import {Header} from './components/Header.tsx';
import {CompatibilityBanner} from './components/CompatibilityBanner.tsx';
import {KpiSummaryStrip, type KpiFilterTarget} from './components/KpiSummaryStrip.tsx';
import {LocalPane} from './components/LocalPane.tsx';
import {SdPane} from './components/SdPane.tsx';
import {TransferDrawer} from './components/TransferDrawer.tsx';
import {InspectorModal, type InspectedItem} from './components/InspectorModal.tsx';
import {ConfirmTransferModal} from './components/ConfirmTransferModal.tsx';
import {ConfirmDeleteModal} from './components/ConfirmDeleteModal.tsx';
import {ChromeOsHelpModal} from './components/ChromeOsHelpModal.tsx';
import {SettingsModal} from './components/SettingsModal.tsx';
import {Footer} from './components/Footer.tsx';

export default function App() {
  const {isDark, toggleTheme} = useTheme();
  const isOnline = useOnlineStatus();
  const browserCaps = useMemo(() => detectBrowserCapabilities(), []);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [gameTdbMap, setGameTdbMap] = useState<Map<string, string>>(() => new Map());
  const [gameTdbMeta, setGameTdbMeta] = useState<GameTDBMeta | null>(null);
  const [redumpMeta, setRedumpMeta] = useState<RedumpMeta | null>(null);
  const [history, setHistory] = useState<OperationHistoryEntry[]>([]);
  const [wasmCaps, setWasmCaps] = useState<ConversionCapabilities | null>(null);
  const [dataManifest, setDataManifest] = useState<BundledDataManifest | null>(null);

  const [mobileTab, setMobileTab] = useState<'local' | 'sd'>('local');
  const [consoleFilter, setConsoleFilter] = useState<KpiFilterTarget>('all');

  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspected, setInspected] = useState<{item: InspectedItem; autoHash: boolean} | null>(null);
  const [pendingCopy, setPendingCopy] = useState<LocalGameEntry[]>([]);
  const [pendingDelete, setPendingDelete] = useState<SDGameEntry[]>([]);

  const handleHistoryAdded = useCallback((entry: OperationHistoryEntry) => {
    setHistory((prev) => [entry, ...prev].slice(0, 50));
  }, []);

  // Load persisted IndexedDB state, probe WASM capability & auto-seed bundled CI data on mount
  useEffect(() => {
    let active = true;
    void (async () => {
      const [loadedSettings, loadedTdb, loadedRedump, loadedHistory, caps, manifest] =
        await Promise.all([
          loadSettings(),
          loadGameTdbDictionary(),
          loadRedumpMeta(),
          loadHistoryEntries(50),
          conversionEngine.probeCapabilities(),
          fetchBundledDataManifest(),
        ]);
      if (!active) return;
      setSettings(loadedSettings);
      setGameTdbMap(loadedTdb.map);
      setGameTdbMeta(loadedTdb.meta);
      setRedumpMeta(loadedRedump);
      setHistory(loadedHistory);
      setWasmCaps(caps);
      setDataManifest(manifest);

      if (!manifest) return;

      if (!loadedTdb.meta && manifest.gametdbTitles.available && manifest.gametdbTitles.file) {
        try {
          const text = await fetchBundledText(manifest.gametdbTitles.file);
          if (!active) return;
          const parsed = parseGameTdbXmlOrTxt(text);
          if (parsed.size > 0) {
            const meta = await saveGameTdbDictionary(parsed, 'GameTDB (auto · web)');
            if (!active) return;
            setGameTdbMap(parsed);
            setGameTdbMeta(meta);
            const h: OperationHistoryEntry = {
              id: `hist-tdb-${Date.now()}`,
              timestamp: Date.now(),
              action: 'import-tdb',
              title: 'Diccionario GameTDB',
              detail: `${meta.count.toLocaleString('es-ES')} títulos (auto-carga web)`,
              status: 'completed',
            };
            void addHistoryEntry(h);
            handleHistoryAdded(h);
          }
        } catch {
          // Silently skip auto-seed failure; user can still import or retry in Ajustes
        }
      }

      if (!loadedRedump && (manifest.redumpWii.available || manifest.redumpGc.available)) {
        try {
          const mergedEntries = [];
          const loadedLabels: string[] = [];
          if (manifest.redumpWii.available && manifest.redumpWii.file) {
            const wiiTxt = await fetchBundledText(manifest.redumpWii.file);
            if (!active) return;
            mergedEntries.push(...parseRedumpDat(wiiTxt));
            loadedLabels.push('Wii');
          }
          if (manifest.redumpGc.available && manifest.redumpGc.file) {
            const gcTxt = await fetchBundledText(manifest.redumpGc.file);
            if (!active) return;
            mergedEntries.push(...parseRedumpDat(gcTxt));
            loadedLabels.push('GC');
          }
          if (mergedEntries.length > 0) {
            const sourceName = `Redump ${loadedLabels.join(' + ')} (auto · web)`;
            const meta = await saveRedumpEntries(mergedEntries, sourceName);
            if (!active) return;
            setRedumpMeta(meta);
            const h: OperationHistoryEntry = {
              id: `hist-redump-${Date.now()}`,
              timestamp: Date.now(),
              action: 'import-redump',
              title: 'Índice Redump',
              detail: `${meta.count.toLocaleString('es-ES')} firmas (auto-carga web)`,
              status: 'completed',
            };
            void addHistoryEntry(h);
            handleHistoryAdded(h);
          }
        } catch {
          // Silently skip auto-seed failure; user can retry or import manually
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [handleHistoryAdded]);

  const localLib = useLocalLibrary({gameTdbMap, settings});
  const sdLib = useSDLibrary({
    gameTdbMap,
    settings,
    onHistoryAdded: handleHistoryAdded,
  });

  const transferQueue = useTransferQueue({
    settings,
    onSdMutated: () => {
      void sdLib.rescan();
    },
    onHistoryAdded: handleHistoryAdded,
  });

  const sdSummary = useMemo(() => {
    let wiiCount = 0;
    let gcCount = 0;
    let alertCount = 0;
    let totalBytes = 0;
    for (const e of sdLib.entries) {
      totalBytes += e.totalSize;
      if (e.consoleType === 'wii') wiiCount++;
      else if (e.consoleType === 'gamecube') gcCount++;
      if (
        !e.isStandardPath ||
        e.isDuplicate ||
        e.missingPartIndices.length > 0 ||
        e.parsed.hasIdMismatch ||
        !e.parsed.valid
      ) {
        alertCount++;
      }
    }
    return {
      total: sdLib.entries.length,
      wiiCount,
      gcCount,
      alertCount,
      totalBytes,
    };
  }, [sdLib.entries]);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    void saveSettings(next);
  }, []);

  const handleImportGameTdb = useCallback(
    async (content: string, sourceName: string) => {
      const parsed = parseGameTdbXmlOrTxt(content);
      const meta = await saveGameTdbDictionary(parsed, sourceName);
      setGameTdbMap(parsed);
      setGameTdbMeta(meta);
      const h: OperationHistoryEntry = {
        id: `hist-${Date.now()}`,
        timestamp: Date.now(),
        action: 'import-tdb',
        title: 'Diccionario GameTDB',
        detail: `${meta.count.toLocaleString('es-ES')} títulos (${sourceName})`,
        status: 'completed',
      };
      void addHistoryEntry(h);
      handleHistoryAdded(h);
    },
    [handleHistoryAdded],
  );

  const handleClearGameTdb = useCallback(async () => {
    await clearGameTdbDictionary();
    setGameTdbMap(new Map());
    setGameTdbMeta(null);
  }, []);

  const handleImportRedump = useCallback(
    async (content: string, sourceName: string) => {
      const entries = parseRedumpDat(content);
      const meta = await saveRedumpEntries(entries, sourceName);
      setRedumpMeta(meta);
      const h: OperationHistoryEntry = {
        id: `hist-${Date.now()}`,
        timestamp: Date.now(),
        action: 'import-redump',
        title: 'Índice Redump',
        detail: `${meta.count.toLocaleString('es-ES')} firmas (${sourceName})`,
        status: 'completed',
      };
      void addHistoryEntry(h);
      handleHistoryAdded(h);
    },
    [handleHistoryAdded],
  );

  const handleClearRedump = useCallback(async () => {
    await clearRedumpEntries();
    setRedumpMeta(null);
  }, []);

  const handleSyncGameTdbFromWeb = useCallback(async () => {
    const manifest = (await fetchBundledDataManifest()) ?? dataManifest;
    if (manifest) setDataManifest(manifest);
    if (!manifest?.gametdbTitles.available || !manifest.gametdbTitles.file) {
      throw new Error('Aún no hay un diccionario GameTDB sincronizado en /wii/data/.');
    }
    const text = await fetchBundledText(manifest.gametdbTitles.file);
    await handleImportGameTdb(text, 'GameTDB (web · ES/EN)');
  }, [dataManifest, handleImportGameTdb]);

  const handleSyncRedumpFromWeb = useCallback(async () => {
    const manifest = (await fetchBundledDataManifest()) ?? dataManifest;
    if (manifest) setDataManifest(manifest);
    const hasWii = Boolean(manifest?.redumpWii.available && manifest.redumpWii.file);
    const hasGc = Boolean(manifest?.redumpGc.available && manifest.redumpGc.file);
    if (!hasWii && !hasGc) {
      throw new Error(
        'No hay archivos Redump disponibles en /wii/data/. Puedes importar un .dat manualmente.',
      );
    }
    const mergedEntries = [];
    const labels: string[] = [];
    if (hasWii && manifest?.redumpWii.file) {
      const wiiTxt = await fetchBundledText(manifest.redumpWii.file);
      mergedEntries.push(...parseRedumpDat(wiiTxt));
      labels.push('Wii');
    }
    if (hasGc && manifest?.redumpGc.file) {
      const gcTxt = await fetchBundledText(manifest.redumpGc.file);
      mergedEntries.push(...parseRedumpDat(gcTxt));
      labels.push('GC');
    }
    if (mergedEntries.length === 0) {
      throw new Error('Los archivos Redump descargados no contienen firmas válidas.');
    }
    const sourceName = `Redump ${labels.join(' + ')} (web)`;
    const meta = await saveRedumpEntries(mergedEntries, sourceName);
    setRedumpMeta(meta);
    const h: OperationHistoryEntry = {
      id: `hist-${Date.now()}`,
      timestamp: Date.now(),
      action: 'import-redump',
      title: 'Índice Redump',
      detail: `${meta.count.toLocaleString('es-ES')} firmas (${sourceName})`,
      status: 'completed',
    };
    void addHistoryEntry(h);
    handleHistoryAdded(h);
  }, [dataManifest, handleHistoryAdded]);

  const handleClearHistory = useCallback(async () => {
    await clearHistoryEntries();
    setHistory([]);
  }, []);

  const handleHashComputed = useCallback(
    (item: InspectedItem, result: HashResult) => {
      if (item.source === 'local') {
        localLib.attachHash(item.entry.id, result);
      } else {
        sdLib.attachHash(item.entry.id, result);
      }
      const h: OperationHistoryEntry = {
        id: `hist-${Date.now()}`,
        timestamp: Date.now(),
        action: 'hash',
        gameId: item.entry.parsed.gameId,
        title: item.entry.displayName,
        detail: `CRC32 ${result.crc32}`,
        bytes: result.bytesHashed,
        status: 'completed',
      };
      void addHistoryEntry(h);
      handleHistoryAdded(h);
    },
    [localLib, sdLib, handleHistoryAdded],
  );

  const handleRequestExtract = useCallback(
    async (targets: SDGameEntry[]) => {
      if (typeof window.showDirectoryPicker !== 'function') {
        sdLib.setErrorMessage('Tu navegador no permite elegir una carpeta de destino para extraer.');
        return;
      }
      try {
        const destHandle = await window.showDirectoryPicker({mode: 'readwrite'});
        transferQueue.enqueueExtractToLocal(destHandle, targets, settings.joinOnExtract);
      } catch (err) {
        const e = err as {name?: string};
        if (e.name !== 'AbortError') {
          sdLib.setErrorMessage(translateFsError(err));
        }
      }
    },
    [sdLib, transferQueue, settings.joinOnExtract],
  );

  const handleConfirmCopy = useCallback(() => {
    const root = sdLib.rootHandle;
    const toCopy = pendingCopy;
    setPendingCopy([]);
    if (!root || toCopy.length === 0) return;
    void transferQueue.enqueueCopyToSd(root, toCopy).catch((err) => {
      sdLib.setErrorMessage(translateFsError(err));
    });
  }, [sdLib, pendingCopy, transferQueue]);

  const handleConfirmDelete = useCallback(
    (mode: 'full-folder' | 'parts-only') => {
      const toDelete = pendingDelete;
      setPendingDelete([]);
      if (toDelete.length === 0) return;
      void sdLib.deleteEntries(toDelete, mode);
    },
    [pendingDelete, sdLib],
  );

  return (
    <div className="flex min-h-dvh flex-col bg-neutral-100 text-neutral-950 dark:bg-[#0f0f0f] dark:text-neutral-50">
      <Header
        isDark={isDark}
        onToggleTheme={toggleTheme}
        onOpenHelp={() => setHelpOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main
        className={`mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-4 py-5 sm:px-6 ${
          transferQueue.jobs.length > 0 ? 'pb-44' : ''
        }`}
      >
        <CompatibilityBanner
          browserCaps={browserCaps}
          isOnline={isOnline}
        />

        <KpiSummaryStrip
          totalSd={sdSummary.total}
          wiiCount={sdSummary.wiiCount}
          gcCount={sdSummary.gcCount}
          alertCount={sdSummary.alertCount}
          totalBytesSd={sdSummary.totalBytes}
          activeFilter={consoleFilter}
          sdConnected={Boolean(sdLib.rootHandle)}
          onSelectFilter={(filter) => {
            setConsoleFilter(filter);
            setMobileTab('sd');
          }}
        />

        {/* Mobile / Tablet pane switcher (<1024px) */}
        <div
          role="group"
          aria-label="Cambiar panel"
          className="grid grid-cols-2 gap-1 rounded-xl border border-neutral-200 bg-white p-1 lg:hidden dark:border-neutral-800 dark:bg-[#171717]"
        >
          <button
            type="button"
            aria-pressed={mobileTab === 'local'}
            onClick={() => setMobileTab('local')}
            className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
              mobileTab === 'local'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            Locales ({localLib.entries.length})
          </button>
          <button
            type="button"
            aria-pressed={mobileTab === 'sd'}
            onClick={() => setMobileTab('sd')}
            className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
              mobileTab === 'sd'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                : 'text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            Tarjeta SD ({sdLib.entries.length})
          </button>
        </div>

        {/* Dual-Pane Workspace */}
        <div className="grid flex-1 grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
          <div className={mobileTab === 'local' ? 'flex flex-col min-w-0' : 'hidden lg:flex lg:flex-col min-w-0'}>
            <LocalPane
              entries={localLib.entries}
              isParsing={localLib.isParsing}
              sdConnected={Boolean(sdLib.rootHandle)}
              wasmLoaded={Boolean(wasmCaps?.wasmLoaded)}
              onAddFiles={(files) => void localLib.addFiles(files)}
              onDropDataTransfer={(dt) => void localLib.handleDrop(dt)}
              onRemove={localLib.removeEntry}
              onClearAll={localLib.clearAll}
              onInspect={(entry, autoHash = false) =>
                setInspected({item: {source: 'local', entry}, autoHash})
              }
              onSendToSd={(list) => setPendingCopy(list)}
            />
          </div>

          <div className={mobileTab === 'sd' ? 'flex flex-col min-w-0' : 'hidden lg:flex lg:flex-col min-w-0'}>
            <SdPane
              rootName={sdLib.rootName}
              rootMode={sdLib.rootMode}
              entries={sdLib.entries}
              isScanning={sdLib.isScanning}
              isMutating={sdLib.isMutating}
              scanStatus={sdLib.scanStatus}
              errorMessage={sdLib.errorMessage}
              selectedIds={sdLib.selectedIds}
              hasDirectoryPicker={browserCaps.hasDirectoryPicker}
              consoleFilter={consoleFilter}
              onConsoleFilterChange={setConsoleFilter}
              onConnect={() => void sdLib.connectSd()}
              onDisconnect={sdLib.disconnectSd}
              onRescan={() => void sdLib.rescan()}
              onToggleSelect={sdLib.toggleSelect}
              onSelectAllVisible={sdLib.selectAllVisible}
              onInspect={(entry) =>
                setInspected({item: {source: 'sd', entry}, autoHash: false})
              }
              onRequestStandardize={(list) => void sdLib.standardizeEntries(list)}
              onRequestExtract={(list) => void handleRequestExtract(list)}
              onRequestDelete={(list) => setPendingDelete(list)}
              onPrepareSd={() => void sdLib.prepareSd()}
              onVerifyIntegrity={() => void sdLib.verifyIntegrity()}
              integrityReport={sdLib.integrityReport}
              onClearIntegrityReport={sdLib.clearIntegrityReport}
            />
          </div>
        </div>
      </main>

      <Footer onOpenHelp={() => setHelpOpen(true)} />

      <TransferDrawer
        jobs={transferQueue.jobs}
        isCollapsed={transferQueue.isDrawerCollapsed}
        onToggleCollapse={() => transferQueue.setIsDrawerCollapsed((v) => !v)}
        onCancelJob={transferQueue.cancelJob}
        onClearCompleted={transferQueue.clearCompleted}
      />

      <InspectorModal
        item={inspected?.item ?? null}
        autoStartHash={Boolean(inspected?.autoHash)}
        gameTdbMap={gameTdbMap}
        redumpMeta={redumpMeta}
        sdConnected={Boolean(sdLib.rootHandle)}
        settings={settings}
        onClose={() => setInspected(null)}
        onHashComputed={handleHashComputed}
        onSaveCoverToSd={sdLib.saveCoverToSd}
      />

      <ConfirmTransferModal
        entries={pendingCopy}
        settings={settings}
        sdRootName={sdLib.rootName}
        onCancel={() => setPendingCopy([])}
        onConfirm={handleConfirmCopy}
      />

      <ConfirmDeleteModal
        entries={pendingDelete}
        onCancel={() => setPendingDelete([])}
        onConfirm={handleConfirmDelete}
      />

      <ChromeOsHelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        gameTdbMeta={gameTdbMeta}
        redumpMeta={redumpMeta}
        dataManifest={dataManifest}
        wasmCaps={wasmCaps}
        history={history}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onImportGameTdbText={handleImportGameTdb}
        onSyncGameTdbFromWeb={handleSyncGameTdbFromWeb}
        onClearGameTdb={handleClearGameTdb}
        onImportRedumpText={handleImportRedump}
        onSyncRedumpFromWeb={handleSyncRedumpFromWeb}
        onClearRedump={handleClearRedump}
        onClearHistory={handleClearHistory}
      />
    </div>
  );
}
