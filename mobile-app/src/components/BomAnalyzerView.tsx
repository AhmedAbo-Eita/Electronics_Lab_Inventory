import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AstraPalette, MONO_FONT } from '../theme/astraTheme';
import { BomAnalysisRow } from '../types/models';
import { MetricSummaryStrip } from './AnimatedMetricCard';
import {
  CloseIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  ListIcon,
  MinusIcon,
  MoreIcon,
  PackageIcon,
  PlusIcon,
  SaveIcon,
  TableIcon,
  TrashIcon,
  UploadIcon,
} from './AstraIcons';

export type BomSortCol =
  | 'mpn'
  | 'type'
  | 'value'
  | 'footprint'
  | 'customerCode'
  | 'qtyPerBoard'
  | 'totalRequired'
  | 'availableInLab'
  | 'shortage'
  | 'labLocation'
  | 'statusText'
  | null;

interface BomAnalyzerViewProps {
  palette: AstraPalette;
  boardName: string;
  onBoardNameChange: (val: string) => void;
  boardsCount: number;
  onBoardsCountChange: (count: number) => void;
  analysis: BomAnalysisRow[];
  readyLines: number;
  shortageLines: number;
  maxBuildableBoards: number;
  canModify: boolean;
  onImportBom: () => void;
  onSaveBom: () => void;
  onOpenSavedBoms: () => void;
  onExportAssemblyList: () => void;
  onExportBomReport: () => void;
  onDeductStock: () => void;
  onClearBom: () => void;
  onScrollStateChange: (scrolling: boolean) => void;
}

export const BomAnalyzerView: React.FC<BomAnalyzerViewProps> = ({
  palette,
  boardName,
  onBoardNameChange,
  boardsCount,
  onBoardsCountChange,
  analysis,
  readyLines,
  shortageLines,
  maxBuildableBoards,
  canModify,
  onImportBom,
  onSaveBom,
  onOpenSavedBoms,
  onExportAssemblyList,
  onExportBomReport,
  onDeductStock,
  onClearBom,
  onScrollStateChange,
}) => {
  const insets = useSafeAreaInsets();
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [sortCol, setSortCol] = useState<BomSortCol>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [moreMenuVisible, setMoreMenuVisible] = useState(false);

  const sortedAnalysis = useMemo(() => {
    if (!sortCol) return analysis;
    return [...analysis].sort((a, b) => {
      let vA: string | number = '';
      let vB: string | number = '';
      switch (sortCol) {
        case 'mpn': vA = a.bomComponent.mpn.toLowerCase(); vB = b.bomComponent.mpn.toLowerCase(); break;
        case 'type': vA = a.bomComponent.type.toLowerCase(); vB = b.bomComponent.type.toLowerCase(); break;
        case 'value': vA = a.bomComponent.value.toLowerCase(); vB = b.bomComponent.value.toLowerCase(); break;
        case 'footprint': vA = a.bomComponent.footprint.toLowerCase(); vB = b.bomComponent.footprint.toLowerCase(); break;
        case 'customerCode': vA = a.bomComponent.customerCode.toLowerCase(); vB = b.bomComponent.customerCode.toLowerCase(); break;
        case 'qtyPerBoard': vA = a.bomComponent.quantity; vB = b.bomComponent.quantity; break;
        case 'totalRequired': vA = a.totalRequired; vB = b.totalRequired; break;
        case 'availableInLab': vA = a.availableInLab; vB = b.availableInLab; break;
        case 'shortage': vA = a.shortage; vB = b.shortage; break;
        case 'labLocation': vA = a.labLocation.toLowerCase(); vB = b.labLocation.toLowerCase(); break;
        case 'statusText': vA = a.statusText.toLowerCase(); vB = b.statusText.toLowerCase(); break;
      }
      if (vA < vB) return sortAsc ? -1 : 1;
      if (vA > vB) return sortAsc ? 1 : -1;
      return 0;
    });
  }, [analysis, sortCol, sortAsc]);

  const toggleSort = (col: BomSortCol) => {
    if (sortCol === col) setSortAsc((v) => !v);
    else {
      setSortCol(col);
      setSortAsc(true);
    }
  };

  const hasBom = analysis.length > 0;

  const getStatusColors = (status: BomAnalysisRow['statusText']) => {
    if (status === 'READY') return { bg: palette.okBg, fg: palette.okText, border: palette.okBorder };
    if (status === 'SHORTAGE') return { bg: palette.warnBg, fg: palette.warnText, border: palette.warnBorder };
    return { bg: palette.errBg, fg: palette.errText, border: palette.errBorder };
  };

  const arrow = (col: BomSortCol) => (sortCol === col ? (sortAsc ? ' ▲' : ' ▼') : '');

  if (!hasBom) {
    return (
      <View style={styles.emptyWrap}>
        <View style={[styles.emptyCard, { backgroundColor: palette.bgContainer, borderColor: palette.borderSubtle }]}>
          <View style={[styles.emptyIconCircle, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}>
            <PackageIcon size={24} color={palette.textPrimary} />
          </View>
          <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>No BOM Loaded</Text>
          <Text style={[styles.emptySub, { color: palette.textSecondary }]}>
            Import an Excel or CSV bill of materials to check part readiness, shortages, and pick locations, or load a saved board project.
          </Text>
          <View style={styles.emptyActions}>
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={onImportBom}
              style={[styles.emptyPrimaryBtn, { backgroundColor: palette.primary }]}
            >
              <UploadIcon size={15} color={palette.onPrimary} />
              <Text style={[styles.emptyBtnText, { color: palette.onPrimary }]}>Import BOM</Text>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={onOpenSavedBoms}
              style={[styles.emptySecondaryBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
            >
              <FolderIcon size={15} color={palette.textPrimary} />
              <Text style={[styles.emptyBtnText, { color: palette.textPrimary }]}>Saved BOMs</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Compact Project Controls Card */}
      <View style={[styles.controlsCard, { backgroundColor: palette.bgContainer, borderColor: palette.borderSubtle }]}>
        <View style={styles.topFields}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: palette.textSecondary }]}>Board / Project</Text>
            <TextInput
              value={boardName}
              onChangeText={onBoardNameChange}
              placeholder="e.g. STM32_Controller"
              placeholderTextColor={palette.textMuted}
              style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
            />
          </View>
          <View style={{ width: 112 }}>
            <Text style={[styles.label, { color: palette.textSecondary }]}>Boards</Text>
            <View style={styles.boardStepper}>
              <TouchableOpacity
                onPress={() => onBoardsCountChange(Math.max(1, boardsCount - 1))}
                style={[styles.stepBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
              >
                <MinusIcon size={13} color={palette.textPrimary} />
              </TouchableOpacity>
              <Text style={[styles.boardCountVal, { color: palette.textPrimary }]}>{boardsCount}</Text>
              <TouchableOpacity
                onPress={() => onBoardsCountChange(boardsCount + 1)}
                style={[styles.stepBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
              >
                <PlusIcon size={13} color={palette.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity
            onPress={onSaveBom}
            disabled={!canModify}
            style={[
              styles.actionBtn,
              { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium, opacity: canModify ? 1 : 0.4 },
            ]}
          >
            <SaveIcon size={14} color={palette.textPrimary} />
            <Text style={[styles.actionBtnText, { color: palette.textPrimary }]}>Save</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onDeductStock}
            disabled={!canModify}
            style={[
              styles.actionBtnPrimary,
              { backgroundColor: palette.primary, opacity: canModify ? 1 : 0.4 },
            ]}
          >
            <Text style={[styles.actionBtnText, { color: palette.onPrimary }]}>Deduct Stock</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setMoreMenuVisible(true)}
            style={[styles.iconActionBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
          >
            <MoreIcon size={16} color={palette.textPrimary} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setViewMode((m) => (m === 'cards' ? 'table' : 'cards'))}
            style={[styles.iconActionBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
          >
            {viewMode === 'cards' ? (
              <TableIcon size={15} color={palette.textPrimary} />
            ) : (
              <ListIcon size={15} color={palette.textPrimary} />
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* Unified Monochrome 4-Column Readiness Strip */}
      <MetricSummaryStrip
        palette={palette}
        items={[
          { key: 'parts', label: 'Parts', value: analysis.length },
          {
            key: 'ready',
            label: 'Ready',
            value: readyLines,
            valueColor: readyLines > 0 ? palette.okText : palette.textPrimary,
          },
          {
            key: 'short',
            label: 'Short',
            value: shortageLines,
            valueColor: shortageLines > 0 ? palette.errText : palette.textPrimary,
          },
          { key: 'max', label: 'Max', value: maxBuildableBoards },
        ]}
      />

      {/* BOM Cards or Table */}
      {viewMode === 'cards' ? (
        <FlatList
          data={sortedAnalysis}
          keyExtractor={(item, idx) => `${item.bomComponent.mpn}-${idx}`}
          onScrollBeginDrag={() => onScrollStateChange(true)}
          onScrollEndDrag={() => onScrollStateChange(false)}
          onMomentumScrollEnd={() => onScrollStateChange(false)}
          contentContainerStyle={styles.cardsContent}
          renderItem={({ item }) => {
            const st = getStatusColors(item.statusText);
            const subLine = [item.bomComponent.value, item.bomComponent.footprint, item.bomComponent.customerCode]
              .filter(Boolean)
              .join(' · ');

            return (
              <View style={[styles.bomCard, { backgroundColor: palette.bgContainer, borderColor: palette.borderSubtle }]}>
                <View style={styles.bomCardTop}>
                  <Text style={[styles.bomCardMpn, { color: palette.textPrimary }]} numberOfLines={1}>
                    {item.bomComponent.mpn}
                  </Text>
                  <View style={[styles.pill, { backgroundColor: st.bg, borderColor: st.border }]}>
                    <Text style={[styles.pillText, { color: st.fg }]}>{item.statusText}</Text>
                  </View>
                </View>

                {subLine.length > 0 && (
                  <Text style={[styles.bomCardSub, { color: palette.textSecondary }]} numberOfLines={1}>
                    {subLine}
                  </Text>
                )}

                <View style={styles.bomMetricsRow}>
                  <Text style={[styles.bomMetricText, { color: palette.textSecondary }]}>
                    Req <Text style={{ color: palette.textPrimary }}>{item.totalRequired}</Text>
                  </Text>
                  <Text style={[styles.bomMetricText, { color: palette.textSecondary }]}>
                    Stock <Text style={{ color: palette.textPrimary }}>{item.availableInLab}</Text>
                  </Text>
                  <Text style={[styles.bomMetricText, { color: palette.textSecondary }]}>
                    Short{' '}
                    <Text style={{ color: item.shortage > 0 ? palette.errText : palette.okText }}>
                      {item.shortage}
                    </Text>
                  </Text>
                  <Text style={[styles.bomLocText, { color: palette.textMuted }]} numberOfLines={1}>
                    {item.labLocation || '—'}
                  </Text>
                </View>
              </View>
            );
          }}
        />
      ) : (
        <View style={[styles.tableCard, { backgroundColor: palette.bgContainer, borderColor: palette.borderSubtle }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator>
            <View>
              <View style={[styles.tableHeaderRow, { backgroundColor: palette.tableHeaderBg, borderBottomColor: palette.borderMedium }]}>
                <TouchableOpacity onPress={() => toggleSort('mpn')} style={[styles.thCell, { width: 150 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>MPN{arrow('mpn')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('qtyPerBoard')} style={[styles.thCell, { width: 68, alignItems: 'center' }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>/Brd{arrow('qtyPerBoard')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('totalRequired')} style={[styles.thCell, { width: 72, alignItems: 'center' }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Req{arrow('totalRequired')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('availableInLab')} style={[styles.thCell, { width: 72, alignItems: 'center' }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Stock{arrow('availableInLab')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('shortage')} style={[styles.thCell, { width: 72, alignItems: 'center' }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Short{arrow('shortage')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('statusText')} style={[styles.thCell, { width: 118, alignItems: 'center' }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Status{arrow('statusText')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('labLocation')} style={[styles.thCell, { width: 135 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Location{arrow('labLocation')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('value')} style={[styles.thCell, { width: 110 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Value{arrow('value')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('footprint')} style={[styles.thCell, { width: 88 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Footprint{arrow('footprint')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('customerCode')} style={[styles.thCell, { width: 110 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Designator{arrow('customerCode')}</Text>
                </TouchableOpacity>
              </View>

              <FlatList
                data={sortedAnalysis}
                keyExtractor={(item, idx) => `${item.bomComponent.mpn}-${idx}`}
                onScrollBeginDrag={() => onScrollStateChange(true)}
                onScrollEndDrag={() => onScrollStateChange(false)}
                onMomentumScrollEnd={() => onScrollStateChange(false)}
                contentContainerStyle={{ paddingBottom: 20 }}
                renderItem={({ item, index }) => {
                  const st = getStatusColors(item.statusText);
                  return (
                    <View
                      style={[
                        styles.tableRow,
                        {
                          backgroundColor: index % 2 === 1 ? palette.tableRowAlt : 'transparent',
                          borderBottomColor: palette.borderSubtle,
                        },
                      ]}
                    >
                      <View style={[styles.tdCell, { width: 150 }]}>
                        <Text style={[styles.mpnText, { color: palette.textPrimary }]} numberOfLines={1}>
                          {item.bomComponent.mpn}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 68, alignItems: 'center' }]}>
                        <Text style={[styles.tdNum, { color: palette.textSecondary }]}>{item.bomComponent.quantity}</Text>
                      </View>
                      <View style={[styles.tdCell, { width: 72, alignItems: 'center' }]}>
                        <Text style={[styles.tdNum, { color: palette.textPrimary, fontWeight: '700' }]}>{item.totalRequired}</Text>
                      </View>
                      <View style={[styles.tdCell, { width: 72, alignItems: 'center' }]}>
                        <Text style={[styles.tdNum, { color: palette.textPrimary }]}>{item.availableInLab}</Text>
                      </View>
                      <View style={[styles.tdCell, { width: 72, alignItems: 'center' }]}>
                        <View style={[styles.pill, { backgroundColor: st.bg, borderColor: st.border }]}>
                          <Text style={[styles.pillText, { color: st.fg }]}>{item.shortage}</Text>
                        </View>
                      </View>
                      <View style={[styles.tdCell, { width: 118, alignItems: 'center' }]}>
                        <View style={[styles.pill, { backgroundColor: st.bg, borderColor: st.border }]}>
                          <Text style={[styles.pillText, { color: st.fg }]}>{item.statusText}</Text>
                        </View>
                      </View>
                      <View style={[styles.tdCell, { width: 135 }]}>
                        <Text style={[styles.tdText, { color: palette.textPrimary }]} numberOfLines={1}>
                          {item.labLocation}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 110 }]}>
                        <Text style={[styles.tdText, { color: palette.textSecondary }]} numberOfLines={1}>
                          {item.bomComponent.value || '—'}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 88 }]}>
                        <Text style={[styles.tdText, { color: palette.textSecondary }]} numberOfLines={1}>
                          {item.bomComponent.footprint || '—'}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 110 }]}>
                        <Text style={[styles.tdText, { color: palette.textSecondary }]} numberOfLines={1}>
                          {item.bomComponent.customerCode || '—'}
                        </Text>
                      </View>
                    </View>
                  );
                }}
              />
            </View>
          </ScrollView>
        </View>
      )}

      {/* BOM More Actions Sheet */}
      <Modal visible={moreMenuVisible} transparent animationType="slide" onRequestClose={() => setMoreMenuVisible(false)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setMoreMenuVisible(false)} />
          <View
            style={[
              styles.actionSheet,
              {
                paddingBottom: Math.max(insets.bottom, 16),
                backgroundColor: palette.modalSurface,
                borderColor: palette.borderMedium,
              },
            ]}
          >
            <View style={[styles.dragHandle, { backgroundColor: palette.borderStrong }]} />
            <View style={[styles.sheetHeader, { borderBottomColor: palette.borderSubtle }]}>
              <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>BOM Actions</Text>
              <TouchableOpacity
                onPress={() => setMoreMenuVisible(false)}
                style={[styles.closeCircle, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
              >
                <CloseIcon size={15} color={palette.textPrimary} />
              </TouchableOpacity>
            </View>
            <View style={styles.sheetList}>
              {[
                {
                  key: 'import',
                  label: 'Import New BOM',
                  sub: 'Load Excel or CSV bill of materials',
                  icon: <UploadIcon size={16} color={palette.textPrimary} />,
                  onPress: () => { setMoreMenuVisible(false); onImportBom(); },
                },
                {
                  key: 'saved',
                  label: 'Saved BOMs',
                  sub: 'Open a saved project from database',
                  icon: <FolderIcon size={16} color={palette.textPrimary} />,
                  onPress: () => { setMoreMenuVisible(false); onOpenSavedBoms(); },
                },
                {
                  key: 'kit',
                  label: 'Export Assembly Kit',
                  sub: 'Generate pick-list spreadsheet for assembly',
                  icon: <PackageIcon size={16} color={palette.textPrimary} />,
                  onPress: () => { setMoreMenuVisible(false); onExportAssemblyList(); },
                },
                {
                  key: 'report',
                  label: 'Export BOM Report',
                  sub: 'Download full shortage & readiness report',
                  icon: <DownloadIcon size={16} color={palette.textPrimary} />,
                  onPress: () => { setMoreMenuVisible(false); onExportBomReport(); },
                },
                {
                  key: 'clear',
                  label: 'Clear Current BOM',
                  sub: 'Unload active BOM from analyzer',
                  icon: <TrashIcon size={16} color={palette.errText} />,
                  danger: true,
                  onPress: () => { setMoreMenuVisible(false); onClearBom(); },
                },
              ].map((item) => (
                <TouchableOpacity
                  key={item.key}
                  activeOpacity={0.8}
                  onPress={item.onPress}
                  style={[
                    styles.sheetRow,
                    {
                      backgroundColor: item.danger ? palette.errBg : palette.modalSubsurface,
                      borderColor: item.danger ? palette.errBorder : palette.borderSubtle,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.sheetRowIcon,
                      {
                        backgroundColor: item.danger ? 'transparent' : palette.bgContainerHigh,
                        borderColor: item.danger ? palette.errBorder : palette.borderSubtle,
                      },
                    ]}
                  >
                    {item.icon}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: item.danger ? palette.errText : palette.textPrimary, fontSize: 13.5, fontWeight: '600' }}>
                      {item.label}
                    </Text>
                    <Text style={{ color: palette.textSecondary, fontSize: 11.5 }}>{item.sub}</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  emptyWrap: { flex: 1, justifyContent: 'center', paddingBottom: 32 },
  emptyCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: { fontSize: 16.5, fontWeight: '700', letterSpacing: -0.2 },
  emptySub: { fontSize: 13, textAlign: 'center', lineHeight: 19 },
  emptyActions: { flexDirection: 'row', gap: 10, marginTop: 8, width: '100%' },
  emptyPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    borderRadius: 999,
  },
  emptySecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  emptyBtnText: { fontSize: 13, fontWeight: '600' },
  container: { flex: 1, gap: 8 },
  controlsCard: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 10 },
  topFields: { flexDirection: 'row', gap: 10, alignItems: 'flex-end' },
  label: { fontSize: 11, fontWeight: '600', marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
  boardStepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  stepBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  boardCountVal: { fontFamily: MONO_FONT, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  actionsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 36,
    borderRadius: 999,
    borderWidth: 1,
  },
  actionBtnPrimary: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: 36,
    borderRadius: 999,
  },
  actionBtnText: { fontSize: 12.5, fontWeight: '600' },
  iconActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardsContent: { gap: 8, paddingBottom: 18 },
  bomCard: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 5,
  },
  bomCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  bomCardMpn: { flex: 1, fontSize: 14.5, fontWeight: '700', letterSpacing: -0.2 },
  bomCardSub: { fontSize: 12 },
  bomMetricsRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 2 },
  bomMetricText: { fontFamily: MONO_FONT, fontVariant: ['tabular-nums'], fontSize: 12, fontWeight: '600' },
  bomLocText: { flex: 1, fontSize: 11.5, textAlign: 'right' },
  tableCard: { flex: 1, borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  tableHeaderRow: { flexDirection: 'row', borderBottomWidth: 1, paddingVertical: 9, paddingHorizontal: 8 },
  thCell: { paddingHorizontal: 6, justifyContent: 'center' },
  thText: { fontSize: 10.5, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 9, paddingHorizontal: 8, alignItems: 'center' },
  tdCell: { paddingHorizontal: 6, justifyContent: 'center' },
  mpnText: { fontSize: 12.5, fontWeight: '600' },
  tdText: { fontSize: 12 },
  tdNum: { fontFamily: MONO_FONT, fontVariant: ['tabular-nums'], fontSize: 12 },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  pillText: { fontFamily: MONO_FONT, fontVariant: ['tabular-nums'], fontSize: 10.5, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'flex-end' },
  actionSheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1 },
  dragHandle: { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 8, marginBottom: 4 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  sheetTitle: { fontSize: 16.5, fontWeight: '700' },
  closeCircle: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  sheetList: { padding: 16, gap: 8 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, borderWidth: 1 },
  sheetRowIcon: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
