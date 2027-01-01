import React, { useMemo, useState } from 'react';
import {
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { AstraPalette, COMPONENT_TYPES, MONO_FONT } from '../theme/astraTheme';
import { InventoryComponent, ScanTransactionMode } from '../types/models';
import { matchesComponentFilter, normalizeString } from '../utils/componentHelpers';
import {
  CloseIcon,
  ListIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
  SlidersIcon,
  TableIcon,
} from './AstraIcons';

export type InvSortCol =
  | 'mpn'
  | 'quantity'
  | 'type'
  | 'value'
  | 'footprint'
  | 'location'
  | 'customerCode'
  | 'minStock'
  | 'unitPrice'
  | 'supplier'
  | null;

interface InventoryExplorerProps {
  palette: AstraPalette;
  components: InventoryComponent[];
  searchQuery: string;
  onSearchChange: (text: string) => void;
  typeFilter: string;
  onTypeFilterChange: (val: string) => void;
  stockFilter: string;
  onStockFilterChange: (val: string) => void;
  supplierFilter: string;
  onSupplierFilterChange: (val: string) => void;
  selectedMPN: string;
  canModify: boolean;
  onSelectComponent: (comp: InventoryComponent, openEditor?: boolean) => void;
  onQuickStepStock: (comp: InventoryComponent, delta: number) => void;
  onOpenScanner?: (mode: ScanTransactionMode) => void;
  onScrollStateChange: (scrolling: boolean) => void;
}

const STOCK_FILTER_OPTIONS = [
  'All Stock',
  'In Stock (> 0)',
  'Healthy Stock (> 10)',
  'Low Stock (1 - 10)',
  'Out of Stock (0)',
];

const SUPPLIER_FILTER_OPTIONS = ['All Suppliers', 'DigiKey', 'Mouser', 'LCSC', 'Other'];

const CARD_SORT_CYCLE: Array<{ col: InvSortCol; label: string }> = [
  { col: null, label: 'Default' },
  { col: 'mpn', label: 'MPN' },
  { col: 'quantity', label: 'Qty' },
  { col: 'location', label: 'Location' },
];

export const InventoryExplorer: React.FC<InventoryExplorerProps> = ({
  palette,
  components,
  searchQuery,
  onSearchChange,
  typeFilter,
  onTypeFilterChange,
  stockFilter,
  onStockFilterChange,
  supplierFilter,
  onSupplierFilterChange,
  selectedMPN,
  canModify,
  onSelectComponent,
  onQuickStepStock,
  onScrollStateChange,
}) => {
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('cards');
  const [sortCol, setSortCol] = useState<InvSortCol>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);

  const activeFilterCount =
    (typeFilter !== 'All Types' ? 1 : 0) +
    (stockFilter !== 'All Stock' ? 1 : 0) +
    (supplierFilter !== 'All Suppliers' ? 1 : 0);

  const filtered = useMemo(() => {
    const list = components.filter((c) =>
      matchesComponentFilter(c, searchQuery, typeFilter, stockFilter, supplierFilter)
    );
    if (!sortCol) return list;
    return [...list].sort((a, b) => {
      let vA: string | number = '';
      let vB: string | number = '';
      if (sortCol === 'quantity' || sortCol === 'minStock' || sortCol === 'unitPrice') {
        vA = Number(a[sortCol] || 0);
        vB = Number(b[sortCol] || 0);
      } else {
        vA = String(a[sortCol] || '').toLowerCase();
        vB = String(b[sortCol] || '').toLowerCase();
      }
      if (vA < vB) return sortAsc ? -1 : 1;
      if (vA > vB) return sortAsc ? 1 : -1;
      return 0;
    });
  }, [components, searchQuery, typeFilter, stockFilter, supplierFilter, sortCol, sortAsc]);

  const toggleSort = (col: InvSortCol) => {
    if (sortCol === col) {
      setSortAsc((prev) => !prev);
    } else {
      setSortCol(col);
      setSortAsc(true);
    }
  };

  const cycleCardSort = () => {
    const idx = CARD_SORT_CYCLE.findIndex((s) => s.col === sortCol);
    const next = CARD_SORT_CYCLE[(idx + 1) % CARD_SORT_CYCLE.length];
    setSortCol(next.col);
    setSortAsc(true);
  };

  const currentSortLabel =
    CARD_SORT_CYCLE.find((s) => s.col === sortCol)?.label || (sortCol ? String(sortCol).toUpperCase() : 'Default');

  const getStockBadgeStyle = (qty: number, minStock: number) => {
    if (qty <= 0) return { bg: palette.errBg, fg: palette.errText, border: palette.errBorder };
    if (qty <= (minStock ?? 10)) return { bg: palette.warnBg, fg: palette.warnText, border: palette.warnBorder };
    return { bg: palette.okBg, fg: palette.okText, border: palette.okBorder };
  };

  const renderSortArrow = (col: InvSortCol) => {
    if (sortCol !== col) return '';
    return sortAsc ? ' ▲' : ' ▼';
  };

  const resetFilters = () => {
    onSearchChange('');
    onTypeFilterChange('All Types');
    onStockFilterChange('All Stock');
    onSupplierFilterChange('All Suppliers');
  };

  const renderChipRow = (
    label: string,
    options: string[],
    currentVal: string,
    onSelect: (val: string) => void
  ) => (
    <View style={styles.filterGroup}>
      <Text style={[styles.filterGroupLabel, { color: palette.textSecondary }]}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterChipsRow}>
        {options.map((opt) => {
          const active = currentVal === opt;
          return (
            <TouchableOpacity
              key={opt}
              activeOpacity={0.8}
              onPress={() => onSelect(opt)}
              style={[
                styles.filterOptionChip,
                {
                  borderColor: active ? palette.primary : palette.borderSubtle,
                  backgroundColor: active ? palette.primary : palette.bgContainerHigh,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: '600',
                  color: active ? palette.onPrimary : palette.textPrimary,
                }}
              >
                {opt}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={styles.container}>
      {/* Search Pill + Filter Toggle + View Mode Toggle */}
      <View style={styles.searchRow}>
        <View
          style={[
            styles.searchPill,
            {
              backgroundColor: palette.bgContainer,
              borderColor: searchFocused ? palette.borderStrong : palette.borderMedium,
            },
          ]}
        >
          <SearchIcon size={15} color={palette.textSecondary} />
          <TextInput
            value={searchQuery}
            onChangeText={onSearchChange}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            placeholder="Search MPN, value, footprint, location..."
            placeholderTextColor={palette.textMuted}
            style={[styles.searchInput, { color: palette.textPrimary }]}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => onSearchChange('')} style={styles.clearBtn} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
              <CloseIcon size={13} color={palette.textSecondary} />
            </TouchableOpacity>
          )}
        </View>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => setFilterOpen((v) => !v)}
          style={[
            styles.iconSquareBtn,
            {
              backgroundColor: filterOpen || activeFilterCount > 0 ? palette.primary : palette.bgContainer,
              borderColor: filterOpen || activeFilterCount > 0 ? palette.primary : palette.borderSubtle,
            },
          ]}
        >
          <SlidersIcon
            size={15}
            color={filterOpen || activeFilterCount > 0 ? palette.onPrimary : palette.textPrimary}
          />
          {activeFilterCount > 0 && (
            <View
              style={[
                styles.filterBadgeDot,
                {
                  backgroundColor: filterOpen || activeFilterCount > 0 ? palette.onPrimary : palette.primary,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 9,
                  fontWeight: '700',
                  color: filterOpen || activeFilterCount > 0 ? palette.primary : palette.onPrimary,
                }}
              >
                {activeFilterCount}
              </Text>
            </View>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => setViewMode((m) => (m === 'cards' ? 'table' : 'cards'))}
          style={[
            styles.iconSquareBtn,
            { backgroundColor: palette.bgContainer, borderColor: palette.borderSubtle },
          ]}
        >
          {viewMode === 'cards' ? (
            <TableIcon size={15} color={palette.textPrimary} />
          ) : (
            <ListIcon size={15} color={palette.textPrimary} />
          )}
        </TouchableOpacity>
      </View>

      {/* Expandable Grouped Filter Panel */}
      {filterOpen && (
        <View
          style={[
            styles.filterPanel,
            { backgroundColor: palette.bgContainer, borderColor: palette.borderSubtle },
          ]}
        >
          {renderChipRow('Type', ['All Types', ...COMPONENT_TYPES], typeFilter, onTypeFilterChange)}
          {renderChipRow('Stock Level', STOCK_FILTER_OPTIONS, stockFilter, onStockFilterChange)}
          {renderChipRow('Supplier', SUPPLIER_FILTER_OPTIONS, supplierFilter, onSupplierFilterChange)}
          <View style={styles.filterPanelFooter}>
            <TouchableOpacity onPress={resetFilters}>
              <Text style={{ color: palette.textSecondary, fontSize: 11.5, fontWeight: '600' }}>
                Reset All Filters
              </Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setFilterOpen(false)}>
              <Text style={{ color: palette.textPrimary, fontSize: 11.5, fontWeight: '600' }}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Low-profile Meta Row */}
      <View style={styles.metaRow}>
        <Text style={[styles.countText, { color: palette.textSecondary }]}>
          {filtered.length} of {components.length} parts
        </Text>

        <View style={styles.metaRight}>
          {activeFilterCount > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.activePillsRow}>
              {typeFilter !== 'All Types' && (
                <TouchableOpacity
                  onPress={() => onTypeFilterChange('All Types')}
                  style={[styles.activePill, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
                >
                  <Text style={[styles.activePillText, { color: palette.textPrimary }]}>{typeFilter}</Text>
                  <CloseIcon size={10} color={palette.textSecondary} />
                </TouchableOpacity>
              )}
              {stockFilter !== 'All Stock' && (
                <TouchableOpacity
                  onPress={() => onStockFilterChange('All Stock')}
                  style={[styles.activePill, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
                >
                  <Text style={[styles.activePillText, { color: palette.textPrimary }]}>{stockFilter}</Text>
                  <CloseIcon size={10} color={palette.textSecondary} />
                </TouchableOpacity>
              )}
              {supplierFilter !== 'All Suppliers' && (
                <TouchableOpacity
                  onPress={() => onSupplierFilterChange('All Suppliers')}
                  style={[styles.activePill, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
                >
                  <Text style={[styles.activePillText, { color: palette.textPrimary }]}>{supplierFilter}</Text>
                  <CloseIcon size={10} color={palette.textSecondary} />
                </TouchableOpacity>
              )}
            </ScrollView>
          )}

          {viewMode === 'cards' && (
            <TouchableOpacity
              onPress={cycleCardSort}
              style={[styles.sortPill, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
            >
              <Text style={[styles.sortPillText, { color: palette.textSecondary }]}>
                Sort: <Text style={{ color: palette.textPrimary }}>{currentSortLabel}</Text>
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Main Explorer Cards or Table */}
      {viewMode === 'cards' ? (
        <FlatList
          data={filtered}
          keyExtractor={(item, idx) => `${item.mpn}-${item.location}-${idx}`}
          onScrollBeginDrag={() => onScrollStateChange(true)}
          onScrollEndDrag={() => onScrollStateChange(false)}
          onMomentumScrollEnd={() => onScrollStateChange(false)}
          contentContainerStyle={styles.cardsListContent}
          ListEmptyComponent={
            <View style={[styles.emptyBox, { backgroundColor: palette.bgContainer, borderColor: palette.borderSubtle }]}>
              <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>No Matching Components</Text>
              <Text style={[styles.emptyText, { color: palette.textSecondary }]}>
                {components.length === 0
                  ? 'Add a component or scan a reel label to start building your inventory.'
                  : 'Try adjusting your search query or clearing active filters.'}
              </Text>
              {(searchQuery.length > 0 || activeFilterCount > 0) && (
                <TouchableOpacity
                  onPress={resetFilters}
                  style={[styles.resetEmptyBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                >
                  <Text style={{ color: palette.textPrimary, fontSize: 12, fontWeight: '600' }}>Clear Filters</Text>
                </TouchableOpacity>
              )}
            </View>
          }
          renderItem={({ item }) => {
            const isSelected = normalizeString(item.mpn) === normalizeString(selectedMPN);
            const badge = getStockBadgeStyle(item.quantity, item.minStock);
            const metaLine = [item.type, item.value, item.footprint].filter(Boolean).join(' · ');
            const locLine = [item.location || 'Unassigned', item.supplier].filter(Boolean).join(' · ');

            return (
              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => onSelectComponent(item, true)}
                style={[
                  styles.partCard,
                  {
                    backgroundColor: isSelected ? palette.tableRowSelected : palette.bgContainer,
                    borderColor: isSelected ? palette.borderStrong : palette.borderSubtle,
                  },
                ]}
              >
                <View style={styles.partCardTop}>
                  <Text style={[styles.partCardMpn, { color: palette.textPrimary }]} numberOfLines={1}>
                    {item.mpn}
                  </Text>
                  <View style={[styles.stockPill, { backgroundColor: badge.bg, borderColor: badge.border }]}>
                    <Text style={[styles.stockPillText, { color: badge.fg }]}>{item.quantity}</Text>
                  </View>
                </View>

                {metaLine.length > 0 && (
                  <Text style={[styles.partCardSub, { color: palette.textSecondary }]} numberOfLines={1}>
                    {metaLine}
                  </Text>
                )}

                <View style={styles.partCardBottom}>
                  <Text style={[styles.partCardLoc, { color: palette.textMuted }]} numberOfLines={1}>
                    {locLine}
                  </Text>
                  {canModify && (
                    <View style={styles.stepperGroup}>
                      <TouchableOpacity
                        activeOpacity={0.75}
                        onPress={() => onQuickStepStock(item, -1)}
                        style={[
                          styles.miniStepBtn,
                          { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium },
                        ]}
                      >
                        <MinusIcon size={13} color={palette.textPrimary} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        activeOpacity={0.75}
                        onPress={() => onQuickStepStock(item, 1)}
                        style={[
                          styles.miniStepBtn,
                          { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium },
                        ]}
                      >
                        <PlusIcon size={13} color={palette.textPrimary} />
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              </TouchableOpacity>
            );
          }}
        />
      ) : (
        <View style={[styles.tableCard, { backgroundColor: palette.bgContainer, borderColor: palette.borderSubtle }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator>
            <View>
              {/* Table Header */}
              <View style={[styles.tableHeaderRow, { backgroundColor: palette.tableHeaderBg, borderBottomColor: palette.borderMedium }]}>
                <TouchableOpacity onPress={() => toggleSort('mpn')} style={[styles.thCell, { width: 158 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>MPN{renderSortArrow('mpn')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('quantity')} style={[styles.thCell, { width: 78, alignItems: 'center' }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Qty{renderSortArrow('quantity')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('type')} style={[styles.thCell, { width: 92 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Type{renderSortArrow('type')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('value')} style={[styles.thCell, { width: 130 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Value{renderSortArrow('value')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('footprint')} style={[styles.thCell, { width: 88 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Footprint{renderSortArrow('footprint')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('location')} style={[styles.thCell, { width: 140 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Location{renderSortArrow('location')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('customerCode')} style={[styles.thCell, { width: 96 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Code{renderSortArrow('customerCode')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('unitPrice')} style={[styles.thCell, { width: 78, alignItems: 'flex-end' }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Price{renderSortArrow('unitPrice')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => toggleSort('supplier')} style={[styles.thCell, { width: 90 }]}>
                  <Text style={[styles.thText, { color: palette.textSecondary }]}>Supplier{renderSortArrow('supplier')}</Text>
                </TouchableOpacity>
                {canModify && (
                  <View style={[styles.thCell, { width: 82, alignItems: 'center' }]}>
                    <Text style={[styles.thText, { color: palette.textSecondary }]}>Adjust</Text>
                  </View>
                )}
              </View>

              {/* Table Rows */}
              <FlatList
                data={filtered}
                keyExtractor={(item, idx) => `${item.mpn}-${item.location}-${idx}`}
                onScrollBeginDrag={() => onScrollStateChange(true)}
                onScrollEndDrag={() => onScrollStateChange(false)}
                onMomentumScrollEnd={() => onScrollStateChange(false)}
                contentContainerStyle={{ paddingBottom: 16 }}
                ListEmptyComponent={
                  <View style={styles.tableEmptyBox}>
                    <Text style={[styles.emptyText, { color: palette.textSecondary }]}>
                      No components match the current filter.
                    </Text>
                  </View>
                }
                renderItem={({ item, index }) => {
                  const isSelected = normalizeString(item.mpn) === normalizeString(selectedMPN);
                  const badge = getStockBadgeStyle(item.quantity, item.minStock);
                  return (
                    <TouchableOpacity
                      activeOpacity={0.78}
                      onPress={() => onSelectComponent(item, true)}
                      style={[
                        styles.tableRow,
                        {
                          backgroundColor: isSelected
                            ? palette.tableRowSelected
                            : index % 2 === 1
                            ? palette.tableRowAlt
                            : 'transparent',
                          borderBottomColor: palette.borderSubtle,
                        },
                      ]}
                    >
                      <View style={[styles.tdCell, { width: 158 }]}>
                        <Text style={[styles.mpnText, { color: palette.textPrimary }]} numberOfLines={1}>
                          {item.mpn}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 78, alignItems: 'center' }]}>
                        <View style={[styles.stockPill, { backgroundColor: badge.bg, borderColor: badge.border }]}>
                          <Text style={[styles.stockPillText, { color: badge.fg }]}>{item.quantity}</Text>
                        </View>
                      </View>
                      <View style={[styles.tdCell, { width: 92 }]}>
                        <View style={[styles.typeChip, { backgroundColor: palette.bgContainerHigh }]}>
                          <Text style={[styles.typeChipText, { color: palette.textPrimary }]} numberOfLines={1}>
                            {item.type || '—'}
                          </Text>
                        </View>
                      </View>
                      <View style={[styles.tdCell, { width: 130 }]}>
                        <Text style={[styles.tdText, { color: palette.textSecondary }]} numberOfLines={1}>
                          {item.value || '—'}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 88 }]}>
                        <Text style={[styles.tdText, { color: palette.textSecondary }]} numberOfLines={1}>
                          {item.footprint || '—'}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 140 }]}>
                        <Text style={[styles.tdText, { color: palette.textPrimary }]} numberOfLines={1}>
                          {item.location || '—'}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 96 }]}>
                        <Text style={[styles.tdText, { color: palette.textSecondary }]} numberOfLines={1}>
                          {item.customerCode || '—'}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 78, alignItems: 'flex-end' }]}>
                        <Text style={[styles.tdText, { color: palette.textPrimary, fontFamily: MONO_FONT, fontVariant: ['tabular-nums'] }]}>
                          ${Number(item.unitPrice || 0).toFixed(3)}
                        </Text>
                      </View>
                      <View style={[styles.tdCell, { width: 90 }]}>
                        <Text style={[styles.tdText, { color: palette.textSecondary }]} numberOfLines={1}>
                          {item.supplier || '—'}
                        </Text>
                      </View>
                      {canModify && (
                        <View style={[styles.tdCell, { width: 82, flexDirection: 'row', justifyContent: 'center', gap: 6 }]}>
                          <TouchableOpacity
                            onPress={() => onQuickStepStock(item, -1)}
                            style={[styles.miniStepBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                          >
                            <MinusIcon size={12} color={palette.textPrimary} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => onQuickStepStock(item, 1)}
                            style={[styles.miniStepBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                          >
                            <PlusIcon size={12} color={palette.textPrimary} />
                          </TouchableOpacity>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                }}
              />
            </View>
          </ScrollView>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, gap: 8 },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  searchPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    height: 40,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 13.5, paddingVertical: 0 },
  clearBtn: { padding: 2 },
  iconSquareBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  filterBadgeDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  filterPanel: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  filterGroup: { gap: 5 },
  filterGroupLabel: {
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  filterChipsRow: { gap: 6 },
  filterOptionChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterPanelFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 24,
  },
  countText: {
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    fontSize: 11.5,
    fontWeight: '600',
  },
  metaRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  activePillsRow: { gap: 6, alignItems: 'center' },
  activePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  activePillText: { fontSize: 11, fontWeight: '600' },
  sortPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  sortPillText: { fontSize: 11, fontWeight: '600' },
  cardsListContent: { gap: 8, paddingBottom: 12 },
  partCard: {
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    gap: 5,
  },
  partCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  partCardMpn: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  partCardSub: { fontSize: 12 },
  partCardBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  partCardLoc: { fontSize: 11.5, flex: 1, marginRight: 8 },
  stepperGroup: { flexDirection: 'row', gap: 6 },
  miniStepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stockPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  stockPillText: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  emptyBox: {
    padding: 28,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  emptyTitle: { fontSize: 14.5, fontWeight: '700' },
  emptyText: { fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  resetEmptyBtn: {
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  tableCard: { flex: 1, borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  tableHeaderRow: { flexDirection: 'row', borderBottomWidth: 1, paddingVertical: 9, paddingHorizontal: 8 },
  thCell: { paddingHorizontal: 6, justifyContent: 'center' },
  thText: { fontSize: 10.5, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 9, paddingHorizontal: 8, alignItems: 'center' },
  tdCell: { paddingHorizontal: 6, justifyContent: 'center' },
  mpnText: { fontSize: 12.5, fontWeight: '600' },
  tdText: { fontSize: 12 },
  typeChip: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, alignSelf: 'flex-start' },
  typeChipText: { fontSize: 11, fontWeight: '600' },
  tableEmptyBox: { padding: 34, alignItems: 'center', width: 320 },
});
