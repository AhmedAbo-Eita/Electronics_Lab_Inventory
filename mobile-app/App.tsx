import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ASTRA_DARK, ASTRA_LIGHT } from './src/theme/astraTheme';
import {
  AppPreferences,
  AuditLogEntry,
  BomItem,
  InventoryComponent,
  MySqlSyncConfig,
  SavedBomProject,
  ScanTransactionMode,
  UserAccount,
} from './src/types/models';
import * as sqliteService from './src/database/sqliteService';
import * as authService from './src/services/authService';
import * as syncService from './src/services/syncService';
import * as spreadsheetService from './src/services/spreadsheetService';
import {
  computeBomAnalysis,
  diffComponent,
  normalizeString,
  searchComponentByMPN,
} from './src/utils/componentHelpers';
import { AstraStarfield } from './src/components/AstraStarfield';
import { SplashOverlay } from './src/components/SplashOverlay';
import { SegmentedControl } from './src/components/SegmentedControl';
import { MetricSummaryStrip } from './src/components/AnimatedMetricCard';
import { ToastBanner } from './src/components/ToastBanner';
import { AppDialogModal, DialogRequest } from './src/components/AppDialogModal';
import { AuthGateModal } from './src/components/AuthGateModal';
import { InventoryExplorer } from './src/components/InventoryExplorer';
import { BomAnalyzerView } from './src/components/BomAnalyzerView';
import {
  AddComponentSheet,
  PartDetailSheet,
  ToolsSheet,
} from './src/components/BottomSlideSheet';
import { CameraScannerModal } from './src/components/CameraScannerModal';
import { SettingsModal } from './src/components/SettingsModal';
import { AuditHistoryModal } from './src/components/AuditHistoryModal';
import { SavedBomsModal } from './src/components/SavedBomsModal';
import {
  HistoryIcon,
  MoreIcon,
  PlusIcon,
  ScanIcon,
  SettingsIcon,
} from './src/components/AstraIcons';

export default function App() {
  const systemScheme = useColorScheme();
  const [preferences, setPreferences] = useState<AppPreferences>(authService.DEFAULT_APP_PREFERENCES);
  const [mysqlConfig, setMysqlConfig] = useState<MySqlSyncConfig>(syncService.DEFAULT_MYSQL_CONFIG);

  const effectiveDark =
    preferences.theme === 'dark' || (preferences.theme === 'system' && systemScheme !== 'light');
  const palette = effectiveDark ? ASTRA_DARK : ASTRA_LIGHT;

  // Startup & Session State
  const [splashVisible, setSplashVisible] = useState(true);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [authVisible, setAuthVisible] = useState(false);

  // Main Mode Selector: Inventory vs BOM Analyzer
  const [mainTab, setMainTab] = useState<'inventory' | 'bom'>('inventory');
  const [, setIsScrolling] = useState(false);

  // Inventory State
  const [components, setComponents] = useState<InventoryComponent[]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState<InventoryComponent[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [selectedMPN, setSelectedMPN] = useState('');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('All Types');
  const [stockFilter, setStockFilter] = useState('All Stock');
  const [supplierFilter, setSupplierFilter] = useState('All Suppliers');

  // BOM State
  const [boardName, setBoardName] = useState('');
  const [boardsCount, setBoardsCount] = useState(1);
  const [bomItems, setBomItems] = useState<BomItem[]>([]);
  const [savedBoms, setSavedBoms] = useState<SavedBomProject[]>([]);

  // Focused Slide-Up Action Sheets
  const [partSheetVisible, setPartSheetVisible] = useState(false);
  const [addSheetVisible, setAddSheetVisible] = useState(false);
  const [toolsSheetVisible, setToolsSheetVisible] = useState(false);

  // Modals
  const [scannerVisible, setScannerVisible] = useState(false);
  const [scannerMode, setScannerMode] = useState<ScanTransactionMode>('in');
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'account' | 'preferences' | 'database' | 'permissions' | 'about'>('account');
  const [auditVisible, setAuditVisible] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [savedBomsVisible, setSavedBomsVisible] = useState(false);

  // Toast & Dialog
  const [toast, setToast] = useState<{ msg: string; type: 'info' | 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dialog, setDialog] = useState<DialogRequest | null>(null);

  const showToast = useCallback((msg: string, type: 'info' | 'success' | 'error' = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ msg, type });
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const isAdmin = Boolean(
    currentUser && (currentUser.role === 'admin' || currentUser.username.toLowerCase() === 'admin')
  );
  const canModify = Boolean(currentUser && (isAdmin || currentUser.canModifyInventory));
  const canDeleteAll = Boolean(currentUser && (isAdmin || currentUser.canDeleteAll));

  const recordAudit = useCallback(
    async (actionType: string, mpn: string, changeDetails: string) => {
      try {
        await sqliteService.insertAuditLog({
          username: currentUser?.username || 'Admin',
          actionType,
          mpn,
          changeDetails,
        });
      } catch {}
    },
    [currentUser]
  );

  // Initialize database, preferences, and auto-login
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await authService.ensureAdminUser();
        const [loadedPrefs, loadedMysql, loadedComponents, loadedBoms] = await Promise.all([
          authService.loadAppPreferences(),
          syncService.loadMySqlConfig(),
          sqliteService.getAllComponents(),
          sqliteService.getAllSavedBomsWithItems(),
        ]);
        if (!mounted) return;
        setPreferences(loadedPrefs);
        setMysqlConfig(loadedMysql);
        setComponents(loadedComponents);
        setSavedSnapshot(loadedComponents.map((c) => ({ ...c })));
        setSavedBoms(loadedBoms);

        const autoUser = await authService.restoreAutoLogin();
        if (!mounted) return;
        if (autoUser) {
          setCurrentUser(autoUser);
          setAuthVisible(false);
        } else {
          setAuthVisible(true);
        }
      } catch (err: any) {
        if (mounted) showToast(err?.message || 'Init notice', 'error');
      } finally {
        setTimeout(() => {
          if (mounted) setSplashVisible(false);
        }, 700);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [showToast]);

  const persistList = useCallback(async (nextList: InventoryComponent[]) => {
    setComponents(nextList);
    setSavedSnapshot(nextList.map((c) => ({ ...c })));
    setIsDirty(false);
    try {
      await sqliteService.saveAllComponents(nextList);
    } catch {}
  }, []);

  const selectedComponent = useMemo(() => {
    if (!selectedMPN) return null;
    const idx = searchComponentByMPN(components, selectedMPN);
    return idx !== -1 ? components[idx] : null;
  }, [components, selectedMPN]);

  // Inventory KPIs
  const kpis = useMemo(() => {
    let totalUnits = 0;
    let lowOutCount = 0;
    let totalValue = 0;
    for (const c of components) {
      totalUnits += c.quantity || 0;
      const threshold = c.minStock !== undefined ? c.minStock : 10;
      if ((c.quantity || 0) <= threshold) lowOutCount++;
      totalValue += (c.quantity || 0) * (c.unitPrice || 0);
    }
    return {
      uniqueParts: components.length,
      totalUnits,
      lowOutCount,
      totalValue,
    };
  }, [components]);

  // BOM Analysis
  const bomStats = useMemo(() => {
    return computeBomAnalysis(bomItems, components, boardsCount);
  }, [bomItems, components, boardsCount]);

  // Handlers
  const handleSelectComponent = (comp: InventoryComponent, openEditor = true) => {
    setSelectedMPN(comp.mpn);
    if (openEditor) {
      setPartSheetVisible(true);
    }
  };

  const handleQuickStepStock = async (comp: InventoryComponent, delta: number) => {
    if (!canModify) {
      showToast('Read-only account cannot modify inventory.', 'error');
      return;
    }
    const nextQty = Math.max(0, (comp.quantity || 0) + delta);
    const updatedList = components.map((c) =>
      normalizeString(c.mpn) === normalizeString(comp.mpn) && c.location === comp.location
        ? { ...c, quantity: nextQty }
        : c
    );
    await persistList(updatedList);
    await recordAudit('STOCK_STEP', comp.mpn, `Adjusted stock ${comp.quantity} -> ${nextQty} (${delta > 0 ? '+' : ''}${delta})`);
    showToast(`${comp.mpn}: ${comp.quantity} → ${nextQty}`, 'success');
  };

  const handleAddComponent = async (comp: InventoryComponent) => {
    if (!canModify) {
      showToast('Read-only account cannot add components.', 'error');
      return;
    }
    const existingIdx = searchComponentByMPN(components, comp.mpn);
    if (existingIdx !== -1) {
      const existing = components[existingIdx];
      setDialog({
        title: 'Duplicate MPN Detected',
        message: `'${comp.mpn}' already exists (Qty: ${existing.quantity}, Location: ${existing.location || 'N/A'}). How would you like to proceed?`,
        buttons: [
          {
            label: `Add Qty (+${comp.quantity})`,
            variant: 'primary',
            onPress: async () => {
              const updated = [...components];
              updated[existingIdx] = {
                ...existing,
                quantity: existing.quantity + comp.quantity,
                location: existing.location || comp.location,
                value: existing.value || comp.value,
                footprint: existing.footprint || comp.footprint,
              };
              await persistList(updated);
              await recordAudit('ADD', comp.mpn, `Merged +${comp.quantity} into existing row (New Qty: ${updated[existingIdx].quantity})`);
              showToast(`Merged +${comp.quantity} into ${comp.mpn}`, 'success');
            },
          },
          {
            label: 'New Location Row',
            variant: 'secondary',
            onPress: async () => {
              const updated = [...components, comp];
              await persistList(updated);
              await recordAudit('ADD', comp.mpn, diffComponent(null, comp));
              showToast(`Added ${comp.mpn} at new location`, 'success');
            },
          },
          { label: 'Cancel', variant: 'secondary', onPress: () => {} },
        ],
      });
      return;
    }

    const updated = [...components, comp];
    await persistList(updated);
    setSelectedMPN(comp.mpn);
    await recordAudit('ADD', comp.mpn, diffComponent(null, comp));
    showToast(`Added ${comp.mpn} (${comp.quantity} pcs)`, 'success');
  };

  const handleApplyEdit = async (originalMpn: string, updatedComp: InventoryComponent) => {
    if (!canModify) return;
    const idx = searchComponentByMPN(components, originalMpn);
    if (idx === -1) return;
    const oldComp = components[idx];
    const nextList = [...components];
    nextList[idx] = updatedComp;
    await persistList(nextList);
    setSelectedMPN(updatedComp.mpn);
    await recordAudit('EDIT', updatedComp.mpn, diffComponent(oldComp, updatedComp));
    showToast(`Updated ${updatedComp.mpn}`, 'success');
  };

  const handleDeleteComponent = (comp: InventoryComponent) => {
    if (!canModify) return;
    setDialog({
      title: 'Delete Component',
      message: `Remove '${comp.mpn}' (${comp.quantity} pcs) from local inventory?`,
      buttons: [
        { label: 'Cancel', variant: 'secondary', onPress: () => {} },
        {
          label: 'Delete',
          variant: 'danger',
          onPress: async () => {
            const nextList = components.filter(
              (c) => !(normalizeString(c.mpn) === normalizeString(comp.mpn) && c.location === comp.location)
            );
            await persistList(nextList);
            if (normalizeString(selectedMPN) === normalizeString(comp.mpn)) setSelectedMPN('');
            await recordAudit('DELETE', comp.mpn, `Deleted component (${comp.quantity} pcs, Loc: ${comp.location || 'N/A'})`);
            showToast(`Deleted ${comp.mpn}`, 'info');
          },
        },
      ],
    });
  };

  const handleApplyScanTransaction = async (payload: {
    mode: ScanTransactionMode;
    component: InventoryComponent;
    deltaQty: number;
    addAsNewLocation: boolean;
    sourceEngine: string;
  }) => {
    if (!canModify) {
      showToast('Read-only account cannot modify stock.', 'error');
      return;
    }
    const { mode, component, deltaQty, addAsNewLocation, sourceEngine } = payload;
    const idx = searchComponentByMPN(components, component.mpn);

    if (mode === 'in') {
      if (idx !== -1 && !addAsNewLocation) {
        const existing = components[idx];
        const nextList = [...components];
        nextList[idx] = {
          ...component,
          quantity: existing.quantity + deltaQty,
        };
        await persistList(nextList);
        setSelectedMPN(component.mpn);
        await recordAudit(
          'SCAN_IN',
          component.mpn,
          `Camera IN (${sourceEngine}): ${existing.quantity} -> ${existing.quantity + deltaQty} (+${deltaQty})`
        );
        showToast(`Stock IN: ${component.mpn} (+${deltaQty} → ${existing.quantity + deltaQty})`, 'success');
      } else {
        const newItem = { ...component, quantity: deltaQty };
        await persistList([...components, newItem]);
        setSelectedMPN(newItem.mpn);
        await recordAudit(
          'SCAN_IN',
          newItem.mpn,
          `Camera IN new part (${sourceEngine}): Qty ${deltaQty}, Loc: ${newItem.location || 'N/A'}`
        );
        showToast(`Added ${newItem.mpn} (+${deltaQty})`, 'success');
      }
    } else {
      if (idx === -1) {
        showToast(`Part '${component.mpn}' not found in inventory.`, 'error');
        return;
      }
      const existing = components[idx];
      const nextQty = Math.max(0, existing.quantity - deltaQty);
      const nextList = [...components];
      nextList[idx] = { ...existing, quantity: nextQty };
      await persistList(nextList);
      setSelectedMPN(existing.mpn);
      await recordAudit(
        'SCAN_OUT',
        existing.mpn,
        `Camera OUT (${sourceEngine}): ${existing.quantity} -> ${nextQty} (-${deltaQty})`
      );
      showToast(`Stock OUT: ${existing.mpn} (-${deltaQty} → ${nextQty})`, 'success');
    }
    setScannerVisible(false);
  };

  const handleImportSheet = async () => {
    if (!canModify) return;
    const res = await spreadsheetService.importInventoryFromPicker();
    if (res.canceled) return;
    if (!res.ok || !res.list) {
      showToast(res.error || 'Import failed.', 'error');
      return;
    }
    const merged = [...components];
    let added = 0;
    let updated = 0;
    for (const incoming of res.list) {
      const idx = searchComponentByMPN(merged, incoming.mpn);
      if (idx !== -1) {
        merged[idx] = {
          ...merged[idx],
          quantity: merged[idx].quantity + incoming.quantity,
          location: merged[idx].location || incoming.location,
          value: merged[idx].value || incoming.value,
          footprint: merged[idx].footprint || incoming.footprint,
        };
        updated++;
      } else {
        merged.push(incoming);
        added++;
      }
    }
    await persistList(merged);
    await recordAudit('IMPORT', res.baseName || 'Spreadsheet', `Imported ${res.list.length} rows (${added} new, ${updated} merged)`);
    showToast(`Imported ${res.list.length} parts (${added} new, ${updated} merged)`, 'success');
  };

  const handleImportBom = async () => {
    const res = await spreadsheetService.importBomFromPicker();
    if (res.canceled) return;
    if (!res.ok || !res.list) {
      showToast(res.error || 'BOM import failed.', 'error');
      return;
    }
    setBomItems(res.list);
    if (!boardName.trim() && res.baseName) setBoardName(res.baseName);
    showToast(`Loaded BOM: ${res.list.length} unique parts`, 'success');
  };

  const handleSaveBom = async () => {
    if (bomItems.length === 0) return;
    const targetName = boardName.trim() || `Board_${new Date().toISOString().slice(0, 10)}`;
    setBoardName(targetName);
    const saved = await sqliteService.saveBomProject({
      name: targetName,
      boardsCount,
      items: bomItems,
      username: currentUser?.username || 'Admin',
    });
    const list = await sqliteService.getAllSavedBomsWithItems();
    setSavedBoms(list);
    await recordAudit('BOM_SAVE', targetName, `Saved BOM '${targetName}' (${saved.itemsCount} parts, ${boardsCount}x boards)`);
    showToast(`Saved BOM '${targetName}'`, 'success');
  };

  const handleDeductBomStock = () => {
    if (!canModify || bomStats.analysis.length === 0) return;
    setDialog({
      title: 'Deduct BOM Stock from Inventory',
      message: `Deduct required quantities for ${boardsCount} board(s) of '${boardName || 'Current BOM'}'?`,
      buttons: [
        { label: 'Cancel', variant: 'secondary', onPress: () => {} },
        {
          label: 'Deduct Stock',
          variant: 'primary',
          onPress: async () => {
            const nextList = [...components];
            let touched = 0;
            for (const row of bomStats.analysis) {
              const idx = searchComponentByMPN(nextList, row.bomComponent.mpn);
              if (idx !== -1) {
                nextList[idx] = {
                  ...nextList[idx],
                  quantity: Math.max(0, nextList[idx].quantity - row.totalRequired),
                };
                touched++;
              }
            }
            await persistList(nextList);
            await recordAudit('BOM_DEDUCT', boardName || 'BOM', `Deducted ${touched} parts for ${boardsCount}x boards`);
            showToast(`Deducted stock for ${touched} BOM parts`, 'success');
          },
        },
      ],
    });
  };

  const handleClearAll = () => {
    if (!canModify || !canDeleteAll) return;
    setDialog({
      title: 'Clear All Inventory',
      message: 'Are you sure you want to remove all components from the local database? You can restore from Cloud MySQL if synced.',
      buttons: [
        { label: 'Cancel', variant: 'secondary', onPress: () => {} },
        {
          label: 'Clear All',
          variant: 'danger',
          onPress: async () => {
            await persistList([]);
            setSelectedMPN('');
            await recordAudit('CLEAR_ALL', 'ALL', 'Cleared all inventory components');
            showToast('Inventory cleared', 'info');
          },
        },
      ],
    });
  };

  const handleQuickSync = async () => {
    if (!mysqlConfig.enabled) {
      setSettingsInitialTab(currentUser?.canManageDatabase || isAdmin ? 'database' : 'account');
      setSettingsVisible(true);
      return;
    }
    showToast('Syncing with shared database...', 'info');
    const res = await syncService.syncWithRemote(components, 'merge');
    if (res.ok && res.mergedComponents) {
      setComponents(res.mergedComponents);
      setSavedSnapshot(res.mergedComponents.map((c) => ({ ...c })));
      if (res.boms) setSavedBoms(res.boms);
      setMysqlConfig(await syncService.loadMySqlConfig());
      showToast(res.message, 'success');
    } else {
      showToast(res.message, 'error');
    }
  };

  const openAuditModal = async () => {
    const logs = await sqliteService.getAuditLogs({ limit: 250 });
    setAuditLogs(logs);
    setAuditVisible(true);
  };

  const headerLogoSource =
    palette.mode === 'dark'
      ? require('./assets/appLogo_dark.png')
      : require('./assets/appLogo.png');

  return (
    <SafeAreaProvider>
      <StatusBar style={palette.mode === 'dark' ? 'light' : 'dark'} />
      <View style={[styles.root, { backgroundColor: palette.bgSurface }]}>
        <AstraStarfield palette={palette} />

        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
          {/* Top Header Bar */}
          <View style={styles.headerBar}>
            <Image source={headerLogoSource} style={styles.headerLogo} resizeMode="contain" />

            {/* Unified Astra Pill Dock (History · Profile · Settings) */}
            <View
              style={[
                styles.headerDock,
                { backgroundColor: palette.navTrackBg, borderColor: palette.borderMedium },
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={openAuditModal}
                style={styles.dockIconBtn}
              >
                <HistoryIcon size={15} color={palette.textSecondary} />
              </TouchableOpacity>

              <View style={[styles.dockDivider, { backgroundColor: palette.borderSubtle }]} />

              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => {
                  setSettingsInitialTab('account');
                  setSettingsVisible(true);
                }}
                style={[styles.userChip, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
              >
                <View
                  style={[
                    styles.onlineDot,
                    { backgroundColor: mysqlConfig.enabled ? palette.okSolid : palette.textMuted },
                  ]}
                />
                <Text style={[styles.userChipText, { color: palette.textPrimary }]} numberOfLines={1}>
                  {currentUser?.username || 'Guest'}
                </Text>
              </TouchableOpacity>

              <View style={[styles.dockDivider, { backgroundColor: palette.borderSubtle }]} />

              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => {
                  setSettingsInitialTab('preferences');
                  setSettingsVisible(true);
                }}
                style={styles.dockIconBtn}
              >
                <SettingsIcon size={15} color={palette.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Main Selector: Inventory <-> BOM Analyzer */}
          <View style={styles.selectorWrap}>
            <SegmentedControl
              options={[
                { key: 'inventory', label: 'Inventory', badge: String(components.length) },
                { key: 'bom', label: 'BOM Analyzer', badge: String(bomItems.length) },
              ]}
              selectedKey={mainTab}
              onSelect={(k) => setMainTab(k as 'inventory' | 'bom')}
              palette={palette}
            />
          </View>

          {/* Unified KPI Strip (Inventory Tab) */}
          {mainTab === 'inventory' && (
            <View style={styles.kpiWrap}>
              <MetricSummaryStrip
                palette={palette}
                items={[
                  {
                    key: 'parts',
                    label: 'Parts',
                    value: kpis.uniqueParts,
                    active: stockFilter === 'All Stock',
                    onPress: () => setStockFilter('All Stock'),
                  },
                  {
                    key: 'units',
                    label: 'Units',
                    value: kpis.totalUnits,
                    active: stockFilter === 'In Stock (> 0)',
                    onPress: () => setStockFilter('In Stock (> 0)'),
                  },
                  {
                    key: 'low',
                    label: 'Low',
                    value: kpis.lowOutCount,
                    valueColor: kpis.lowOutCount > 0 ? palette.warnText : palette.textPrimary,
                    active: stockFilter === 'Low Stock (1 - 10)',
                    onPress: () => setStockFilter('Low Stock (1 - 10)'),
                  },
                  {
                    key: 'value',
                    label: 'Value',
                    value: kpis.totalValue,
                    isCurrency: true,
                  },
                ]}
              />
            </View>
          )}

          {/* Main Workspace Area */}
          <View style={styles.workspace}>
            {mainTab === 'inventory' ? (
              <InventoryExplorer
                palette={palette}
                components={components}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                typeFilter={typeFilter}
                onTypeFilterChange={setTypeFilter}
                stockFilter={stockFilter}
                onStockFilterChange={setStockFilter}
                supplierFilter={supplierFilter}
                onSupplierFilterChange={setSupplierFilter}
                selectedMPN={selectedMPN}
                canModify={canModify}
                onSelectComponent={handleSelectComponent}
                onQuickStepStock={handleQuickStepStock}
                onOpenScanner={(mode) => {
                  setScannerMode(mode);
                  setScannerVisible(true);
                }}
                onScrollStateChange={setIsScrolling}
              />
            ) : (
              <BomAnalyzerView
                palette={palette}
                boardName={boardName}
                onBoardNameChange={setBoardName}
                boardsCount={boardsCount}
                onBoardsCountChange={setBoardsCount}
                analysis={bomStats.analysis}
                readyLines={bomStats.readyLines}
                shortageLines={bomStats.shortageLines}
                maxBuildableBoards={bomStats.maxBuildableBoards}
                canModify={canModify}
                onImportBom={handleImportBom}
                onSaveBom={handleSaveBom}
                onOpenSavedBoms={async () => {
                  setSavedBoms(await sqliteService.getAllSavedBomsWithItems());
                  setSavedBomsVisible(true);
                }}
                onExportAssemblyList={async () => {
                  const r = await spreadsheetService.exportAssemblyPickListWorkbook(boardName, boardsCount, bomStats.analysis);
                  showToast(r.ok ? 'Assembly pick list ready!' : r.error || 'Export error', r.ok ? 'success' : 'error');
                }}
                onExportBomReport={async () => {
                  const r = await spreadsheetService.exportBomReportWorkbook(boardName, boardsCount, bomStats.analysis);
                  showToast(r.ok ? 'BOM report exported!' : r.error || 'Export error', r.ok ? 'success' : 'error');
                }}
                onDeductStock={handleDeductBomStock}
                onClearBom={() => {
                  setBomItems([]);
                  setBoardName('');
                }}
                onScrollStateChange={setIsScrolling}
              />
            )}
          </View>

          {/* Clean Fixed Bottom Action Dock (Inventory Mode) */}
          {mainTab === 'inventory' && (
            <View
              style={[
                styles.bottomDock,
                { backgroundColor: palette.bgSurface, borderTopColor: palette.borderSubtle },
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => {
                  setScannerMode('in');
                  setScannerVisible(true);
                }}
                style={[styles.dockPrimaryBtn, { backgroundColor: palette.primary }]}
              >
                <ScanIcon size={15} color={palette.onPrimary} />
                <Text style={[styles.dockBtnText, { color: palette.onPrimary }]}>Scan</Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.82}
                disabled={!canModify}
                onPress={() => setAddSheetVisible(true)}
                style={[
                  styles.dockSecondaryBtn,
                  {
                    backgroundColor: palette.bgContainerHigh,
                    borderColor: palette.borderSubtle,
                    opacity: canModify ? 1 : 0.4,
                  },
                ]}
              >
                <PlusIcon size={15} color={palette.textPrimary} />
                <Text style={[styles.dockBtnText, { color: palette.textPrimary }]}>Add</Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => setToolsSheetVisible(true)}
                style={[
                  styles.dockSecondaryBtn,
                  { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle },
                ]}
              >
                <MoreIcon size={15} color={palette.textPrimary} />
                <Text style={[styles.dockBtnText, { color: palette.textPrimary }]}>Tools</Text>
              </TouchableOpacity>
            </View>
          )}
        </SafeAreaView>

        {/* Focused Slide-Up Sheets */}
        <PartDetailSheet
          visible={partSheetVisible}
          palette={palette}
          component={selectedComponent}
          canModify={canModify}
          onClose={() => setPartSheetVisible(false)}
          onApplyEdit={handleApplyEdit}
          onDeleteComponent={handleDeleteComponent}
          onQuickStepStock={handleQuickStepStock}
        />

        <AddComponentSheet
          visible={addSheetVisible}
          palette={palette}
          canModify={canModify}
          onClose={() => setAddSheetVisible(false)}
          onOpenScanner={(mode) => {
            setScannerMode(mode);
            setScannerVisible(true);
          }}
          onAddComponent={handleAddComponent}
        />

        <ToolsSheet
          visible={toolsSheetVisible}
          palette={palette}
          canModify={canModify}
          canDeleteAll={canDeleteAll}
          isDirty={isDirty}
          mysqlEnabled={mysqlConfig.enabled}
          onClose={() => setToolsSheetVisible(false)}
          onQuickSync={handleQuickSync}
          onImportSheet={handleImportSheet}
          onExportSheet={async () => {
            const r = await spreadsheetService.exportInventoryWorkbook(components);
            showToast(r.ok ? 'Inventory exported!' : r.error || 'Export failed', r.ok ? 'success' : 'error');
          }}
          onExportTemplate={async () => {
            const r = await spreadsheetService.exportTemplateWorkbook();
            showToast(r.ok ? 'Template exported!' : r.error || 'Export failed', r.ok ? 'success' : 'error');
          }}
          onSaveDb={async () => {
            await persistList(components);
            await recordAudit('SAVE', 'ALL', `Saved ${components.length} components to SQLite`);
            showToast('Saved to local SQLite database', 'success');
          }}
          onRevertDb={async () => {
            setComponents(savedSnapshot.map((c) => ({ ...c })));
            setIsDirty(false);
            showToast('Reverted to last saved state', 'info');
          }}
          onClearAll={handleClearAll}
        />

        {/* Camera Scanner Modal (Stock IN / Stock OUT) */}
        <CameraScannerModal
          visible={scannerVisible}
          palette={palette}
          initialMode={scannerMode}
          scannerPreference={preferences.scannerMode}
          geminiApiKey={preferences.geminiApiKey}
          bridgeUrl={mysqlConfig.bridgeUrl}
          inventoryList={components}
          onClose={() => setScannerVisible(false)}
          onApplyScanTransaction={handleApplyScanTransaction}
          onShowToast={showToast}
        />

        {/* Settings Modal */}
        <SettingsModal
          visible={settingsVisible}
          initialTab={settingsInitialTab}
          palette={palette}
          currentUser={currentUser}
          preferences={preferences}
          mysqlConfig={mysqlConfig}
          components={components}
          onClose={() => setSettingsVisible(false)}
          onUserUpdated={(u) => setCurrentUser(u)}
          onSignOut={async () => {
            await authService.logoutUser();
            setSettingsVisible(false);
            setCurrentUser(null);
            setAuthVisible(true);
          }}
          onOpenAuditLog={openAuditModal}
          onPreferencesChange={async (next) => {
            const saved = await authService.saveAppPreferences(next);
            setPreferences(saved);
          }}
          onMysqlConfigChange={(next) => setMysqlConfig(next)}
          onSyncComplete={(res) => {
            if (res.ok && res.mergedComponents) {
              setComponents(res.mergedComponents);
              setSavedSnapshot(res.mergedComponents.map((c) => ({ ...c })));
              sqliteService.getAllSavedBomsWithItems().then(setSavedBoms).catch(() => {});
              showToast(res.message, 'success');
            } else {
              showToast(res.message, 'error');
            }
          }}
          onShowToast={showToast}
        />

        {/* Audit History Modal */}
        <AuditHistoryModal
          visible={auditVisible}
          palette={palette}
          logs={auditLogs}
          onRefresh={async () => setAuditLogs(await sqliteService.getAuditLogs({ limit: 250 }))}
          onClose={() => setAuditVisible(false)}
        />

        {/* Saved BOMs Modal */}
        <SavedBomsModal
          visible={savedBomsVisible}
          palette={palette}
          projects={savedBoms}
          canModify={canModify}
          onRefresh={async () => setSavedBoms(await sqliteService.getAllSavedBomsWithItems())}
          onLoadProject={(proj) => {
            setBoardName(proj.name);
            setBoardsCount(proj.boardsCount || 1);
            setBomItems(proj.items || []);
            setMainTab('bom');
            setSavedBomsVisible(false);
            showToast(`Loaded BOM '${proj.name}'`, 'success');
          }}
          onDeleteProject={async (proj) => {
            await sqliteService.deleteSavedBom(proj.name);
            await syncService.deleteRemoteBom(proj.name);
            setSavedBoms(await sqliteService.getAllSavedBomsWithItems());
            await recordAudit('BOM_DELETE', proj.name, `Deleted BOM '${proj.name}'`);
            showToast(`Deleted BOM '${proj.name}'`, 'info');
          }}
          onClose={() => setSavedBomsVisible(false)}
        />

        {/* Auth Gate Modal */}
        <AuthGateModal
          visible={authVisible}
          palette={palette}
          onAuthenticated={(user) => {
            setCurrentUser(user);
            setAuthVisible(false);
            showToast(`Welcome, ${user.username}`, 'success');
          }}
        />

        <AppDialogModal dialog={dialog} palette={palette} onDismiss={() => setDialog(null)} />
        <ToastBanner message={toast?.msg || null} type={toast?.type || 'info'} palette={palette} />
        <SplashOverlay visible={splashVisible} palette={palette} />
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safeArea: { flex: 1 },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  headerLogo: { width: 118, height: 32 },
  headerDock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 4,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
  },
  dockIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockDivider: {
    width: 1,
    height: 15,
  },
  userChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    maxWidth: 108,
  },
  onlineDot: { width: 6, height: 6, borderRadius: 3 },
  userChipText: { fontSize: 12, fontWeight: '600' },
  selectorWrap: { paddingHorizontal: 14, marginTop: 4, marginBottom: 8 },
  kpiWrap: { paddingHorizontal: 14, marginBottom: 8 },
  workspace: { flex: 1, paddingHorizontal: 14 },
  bottomDock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  dockPrimaryBtn: {
    flex: 1.15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 42,
    borderRadius: 999,
  },
  dockSecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 42,
    borderRadius: 999,
    borderWidth: 1,
  },
  dockBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
