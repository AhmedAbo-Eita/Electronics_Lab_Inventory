import React, { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AstraPalette,
  COMPONENT_TYPES,
  FOOTPRINT_SUGGESTIONS,
  MONO_FONT,
  SUPPLIER_OPTIONS,
} from '../theme/astraTheme';
import { InventoryComponent, ScanTransactionMode } from '../types/models';
import { createComponent } from '../utils/componentHelpers';
import { SegmentedControl } from './SegmentedControl';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  CloudIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  ScanIcon,
  TrashIcon,
  UploadIcon,
} from './AstraIcons';

interface SheetContainerProps {
  visible: boolean;
  palette: AstraPalette;
  onClose: () => void;
  children: React.ReactNode;
  maxHeightPct?: number;
}

const SheetContainer: React.FC<SheetContainerProps> = ({
  visible,
  palette,
  onClose,
  children,
  maxHeightPct = 0.88,
}) => {
  const insets = useSafeAreaInsets();
  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalBackdrop}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.sheetCard,
            {
              maxHeight: `${Math.round(maxHeightPct * 100)}%`,
              paddingBottom: Math.max(insets.bottom, 16),
              backgroundColor: palette.modalSurface,
              borderColor: palette.borderMedium,
            },
          ]}
        >
          <View style={[styles.dragHandle, { backgroundColor: palette.borderStrong }]} />
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

/* ============================================================================
 * 1. PartDetailSheet (Overview + Quick Stock Adjust + Edit)
 * ============================================================================ */
interface PartDetailSheetProps {
  visible: boolean;
  palette: AstraPalette;
  component: InventoryComponent | null;
  canModify: boolean;
  onClose: () => void;
  onApplyEdit: (originalMpn: string, updated: InventoryComponent) => void;
  onDeleteComponent: (comp: InventoryComponent) => void;
  onQuickStepStock: (comp: InventoryComponent, delta: number) => void;
}

export const PartDetailSheet: React.FC<PartDetailSheetProps> = ({
  visible,
  palette,
  component,
  canModify,
  onClose,
  onApplyEdit,
  onDeleteComponent,
  onQuickStepStock,
}) => {
  const [tab, setTab] = useState<'overview' | 'edit'>('overview');
  const [deltaQty, setDeltaQty] = useState('1');

  const [editMpn, setEditMpn] = useState('');
  const [editQty, setEditQty] = useState('0');
  const [editType, setEditType] = useState('IC');
  const [editVal, setEditVal] = useState('');
  const [editFootprint, setEditFootprint] = useState('');
  const [editLoc, setEditLoc] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editMinStock, setEditMinStock] = useState('10');
  const [editPrice, setEditPrice] = useState('0.00');
  const [editDatasheet, setEditDatasheet] = useState('');
  const [editSpn, setEditSpn] = useState('');
  const [editSupplier, setEditSupplier] = useState('');

  useEffect(() => {
    if (visible && component) {
      setTab('overview');
      setDeltaQty('1');
      setEditMpn(component.mpn);
      setEditQty(String(component.quantity));
      setEditType(component.type || 'IC');
      setEditVal(component.value || '');
      setEditFootprint(component.footprint || '');
      setEditLoc(component.location || '');
      setEditCode(component.customerCode || '');
      setEditMinStock(String(component.minStock ?? 10));
      setEditPrice(String(component.unitPrice ?? 0));
      setEditDatasheet(component.datasheetUrl || '');
      setEditSpn(component.supplierPartNo || '');
      setEditSupplier(component.supplier || '');
    }
  }, [visible, component]);

  if (!component) return null;

  const badge =
    component.quantity <= 0
      ? { bg: palette.errBg, fg: palette.errText, border: palette.errBorder, label: 'Out' }
      : component.quantity <= (component.minStock ?? 10)
      ? { bg: palette.warnBg, fg: palette.warnText, border: palette.warnBorder, label: 'Low' }
      : { bg: palette.okBg, fg: palette.okText, border: palette.okBorder, label: 'In Stock' };

  const parsedDelta = Math.max(1, parseInt(deltaQty, 10) || 1);

  const handleSaveEdit = () => {
    if (!editMpn.trim()) return;
    onApplyEdit(
      component.mpn,
      createComponent({
        mpn: editMpn,
        quantity: parseInt(editQty, 10) || 0,
        type: editType,
        value: editVal,
        footprint: editFootprint,
        location: editLoc,
        customerCode: editCode,
        minStock: parseInt(editMinStock, 10) || 10,
        unitPrice: parseFloat(editPrice) || 0,
        datasheetUrl: editDatasheet,
        supplierPartNo: editSpn,
        supplier: editSupplier,
      })
    );
    setTab('overview');
  };

  return (
    <SheetContainer visible={visible} palette={palette} onClose={onClose}>
      {/* Header */}
      <View style={[styles.sheetHeader, { borderBottomColor: palette.borderSubtle }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={styles.titleRow}>
            <Text style={[styles.sheetTitle, { color: palette.textPrimary }]} numberOfLines={1}>
              {component.mpn}
            </Text>
          </View>
          <View style={styles.badgeRow}>
            <View style={[styles.metaChip, { backgroundColor: palette.bgContainerHigh }]}>
              <Text style={[styles.metaChipText, { color: palette.textSecondary }]}>
                {component.type || 'Part'}
              </Text>
            </View>
            <View style={[styles.stockPill, { backgroundColor: badge.bg, borderColor: badge.border }]}>
              <Text style={[styles.stockPillText, { color: badge.fg }]}>
                {component.quantity} pcs · {badge.label}
              </Text>
            </View>
          </View>
        </View>
        <TouchableOpacity
          onPress={onClose}
          style={[styles.closeCircle, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
        >
          <CloseIcon size={15} color={palette.textPrimary} />
        </TouchableOpacity>
      </View>

      {/* Quick Stock Adjust */}
      {canModify && (
        <View style={[styles.adjustCard, { backgroundColor: palette.modalSubsurface, borderColor: palette.borderSubtle }]}>
          <View style={styles.stepChipRow}>
            {[-10, -5, -1].map((s) => (
              <TouchableOpacity
                key={s}
                onPress={() => onQuickStepStock(component, s)}
                style={[styles.stepChip, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
              >
                <Text style={[styles.stepChipText, { color: palette.textPrimary }]}>{s}</Text>
              </TouchableOpacity>
            ))}
            <TextInput
              value={deltaQty}
              onChangeText={setDeltaQty}
              keyboardType="number-pad"
              style={[
                styles.deltaInput,
                { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg },
              ]}
            />
            {[1, 5, 10].map((s) => (
              <TouchableOpacity
                key={s}
                onPress={() => onQuickStepStock(component, s)}
                style={[styles.stepChip, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
              >
                <Text style={[styles.stepChipText, { color: palette.textPrimary }]}>+{s}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.twoCol}>
            <TouchableOpacity
              onPress={() => onQuickStepStock(component, -parsedDelta)}
              style={[styles.ioBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
            >
              <MinusIcon size={13} color={palette.textPrimary} />
              <Text style={[styles.ioBtnText, { color: palette.textPrimary }]}>Stock OUT (−{parsedDelta})</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => onQuickStepStock(component, parsedDelta)}
              style={[styles.ioBtn, { backgroundColor: palette.primary, borderColor: palette.primary }]}
            >
              <PlusIcon size={13} color={palette.onPrimary} />
              <Text style={[styles.ioBtnText, { color: palette.onPrimary }]}>Stock IN (+{parsedDelta})</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* 2-Tab Switch */}
      <View style={styles.segmentWrap}>
        <SegmentedControl
          compact
          options={[
            { key: 'overview', label: 'Overview' },
            { key: 'edit', label: 'Edit Details' },
          ]}
          selectedKey={tab}
          onSelect={(k) => setTab(k as 'overview' | 'edit')}
          palette={palette}
        />
      </View>

      <ScrollView style={styles.scrollBody} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {tab === 'overview' ? (
          <View style={styles.sectionStack}>
            <View style={styles.tilesGrid}>
              {[
                ['Value', component.value || '—'],
                ['Footprint', component.footprint || '—'],
                ['Lab Location', component.location || '—'],
                ['Min Stock', String(component.minStock ?? 10)],
                ['Unit Price', `$${Number(component.unitPrice || 0).toFixed(3)}`],
                ['Customer Code', component.customerCode || '—'],
                ['Supplier', component.supplier || '—'],
                ['Supplier PN', component.supplierPartNo || '—'],
              ].map(([label, val]) => (
                <View
                  key={label}
                  style={[styles.tile, { backgroundColor: palette.modalSubsurface, borderColor: palette.borderSubtle }]}
                >
                  <Text style={[styles.tileLabel, { color: palette.textMuted }]}>{label}</Text>
                  <Text style={[styles.tileVal, { color: palette.textPrimary }]} numberOfLines={1}>
                    {val}
                  </Text>
                </View>
              ))}
            </View>

            {component.datasheetUrl?.trim().length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  // Security: only open validated http(s) URLs; block intent://, file://, tel:, sms:, etc.
                  const raw = component.datasheetUrl.trim();
                  try {
                    const parsed = new URL(raw);
                    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                      Linking.openURL(parsed.toString()).catch(() => {});
                    }
                  } catch {
                    // Invalid URL format — ignore safely
                  }
                }}
                style={[styles.outlineActionBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
              >
                <ExternalLinkIcon size={14} color={palette.textPrimary} />
                <Text style={{ color: palette.textPrimary, fontSize: 13, fontWeight: '600' }}>Open Datasheet</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={styles.sectionStack}>
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>MPN</Text>
            <TextInput
              value={editMpn}
              onChangeText={setEditMpn}
              editable={canModify}
              style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
            />

            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Quantity</Text>
                <TextInput
                  value={editQty}
                  onChangeText={setEditQty}
                  editable={canModify}
                  keyboardType="number-pad"
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Min Stock</Text>
                <TextInput
                  value={editMinStock}
                  onChangeText={setEditMinStock}
                  editable={canModify}
                  keyboardType="number-pad"
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
              </View>
            </View>

            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Type</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {COMPONENT_TYPES.map((t) => (
                <TouchableOpacity
                  key={t}
                  disabled={!canModify}
                  onPress={() => setEditType(t)}
                  style={[
                    styles.chip,
                    { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                    editType === t && { backgroundColor: palette.primary, borderColor: palette.primary },
                  ]}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '600', color: editType === t ? palette.onPrimary : palette.textPrimary }}>
                    {t}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Value</Text>
                <TextInput
                  value={editVal}
                  onChangeText={setEditVal}
                  editable={canModify}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Footprint</Text>
                <TextInput
                  value={editFootprint}
                  onChangeText={setEditFootprint}
                  editable={canModify}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
              </View>
            </View>

            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Lab Location</Text>
                <TextInput
                  value={editLoc}
                  onChangeText={setEditLoc}
                  editable={canModify}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Customer Code</Text>
                <TextInput
                  value={editCode}
                  onChangeText={setEditCode}
                  editable={canModify}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
              </View>
            </View>

            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Supplier PN</Text>
                <TextInput
                  value={editSpn}
                  onChangeText={setEditSpn}
                  editable={canModify}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Unit Price ($)</Text>
                <TextInput
                  value={editPrice}
                  onChangeText={setEditPrice}
                  editable={canModify}
                  keyboardType="decimal-pad"
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
              </View>
            </View>

            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Datasheet URL</Text>
            <TextInput
              value={editDatasheet}
              onChangeText={setEditDatasheet}
              editable={canModify}
              style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
            />

            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Supplier</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {SUPPLIER_OPTIONS.map((s) => (
                <TouchableOpacity
                  key={s || 'none'}
                  disabled={!canModify}
                  onPress={() => setEditSupplier(s)}
                  style={[
                    styles.chip,
                    { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                    editSupplier === s && { backgroundColor: palette.primary, borderColor: palette.primary },
                  ]}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '600', color: editSupplier === s ? palette.onPrimary : palette.textPrimary }}>
                    {s || 'Other / None'}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={[styles.twoCol, { marginTop: 8 }]}>
              <TouchableOpacity
                disabled={!canModify}
                onPress={() => {
                  onClose();
                  onDeleteComponent(component);
                }}
                style={[styles.dangerBtn, { backgroundColor: palette.errBg, borderColor: palette.errBorder, opacity: canModify ? 1 : 0.4 }]}
              >
                <TrashIcon size={14} color={palette.errText} />
                <Text style={{ color: palette.errText, fontWeight: '600', fontSize: 13 }}>Delete</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={!canModify}
                onPress={handleSaveEdit}
                style={[styles.primarySubmit, { flex: 1, backgroundColor: palette.primary, opacity: canModify ? 1 : 0.4 }]}
              >
                <Text style={{ color: palette.onPrimary, fontWeight: '700', fontSize: 13.5 }}>Save Changes</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </ScrollView>
    </SheetContainer>
  );
};

/* ============================================================================
 * 2. AddComponentSheet (Clean core fields + collapsible secondary details)
 * ============================================================================ */
interface AddComponentSheetProps {
  visible: boolean;
  palette: AstraPalette;
  canModify: boolean;
  onClose: () => void;
  onOpenScanner: (mode: ScanTransactionMode) => void;
  onAddComponent: (comp: InventoryComponent) => void;
}

export const AddComponentSheet: React.FC<AddComponentSheetProps> = ({
  visible,
  palette,
  canModify,
  onClose,
  onOpenScanner,
  onAddComponent,
}) => {
  const [addMpn, setAddMpn] = useState('');
  const [addQty, setAddQty] = useState('0');
  const [addType, setAddType] = useState('IC');
  const [addVal, setAddVal] = useState('');
  const [addFootprint, setAddFootprint] = useState('0603');
  const [addLoc, setAddLoc] = useState('');
  const [addMinStock, setAddMinStock] = useState('10');
  const [showMore, setShowMore] = useState(false);
  const [addCode, setAddCode] = useState('');
  const [addPrice, setAddPrice] = useState('0.00');
  const [addDatasheet, setAddDatasheet] = useState('');
  const [addSpn, setAddSpn] = useState('');
  const [addSupplier, setAddSupplier] = useState('');

  const handleSubmit = () => {
    if (!addMpn.trim()) return;
    onAddComponent(
      createComponent({
        mpn: addMpn,
        quantity: parseInt(addQty, 10) || 0,
        type: addType,
        value: addVal,
        footprint: addFootprint,
        location: addLoc,
        customerCode: addCode,
        minStock: parseInt(addMinStock, 10) || 10,
        unitPrice: parseFloat(addPrice) || 0,
        datasheetUrl: addDatasheet,
        supplierPartNo: addSpn,
        supplier: addSupplier,
      })
    );
    setAddMpn('');
    setAddQty('0');
    setAddVal('');
    setAddLoc('');
    setAddCode('');
    setAddDatasheet('');
    setAddSpn('');
    setShowMore(false);
    onClose();
  };

  return (
    <SheetContainer visible={visible} palette={palette} onClose={onClose}>
      <View style={[styles.sheetHeader, { borderBottomColor: palette.borderSubtle }]}>
        <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>Add Component</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            disabled={!canModify}
            onPress={() => {
              onClose();
              onOpenScanner('in');
            }}
            style={[styles.headerPillBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
          >
            <ScanIcon size={13} color={palette.textPrimary} />
            <Text style={{ color: palette.textPrimary, fontSize: 12, fontWeight: '600' }}>Scan Label</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onClose}
            style={[styles.closeCircle, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
          >
            <CloseIcon size={15} color={palette.textPrimary} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={styles.scrollBody} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.sectionStack}>
          <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>MPN *</Text>
          <TextInput
            value={addMpn}
            onChangeText={setAddMpn}
            placeholder="e.g. STM32F103C8T6"
            placeholderTextColor={palette.textMuted}
            style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
          />

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Quantity</Text>
              <TextInput
                value={addQty}
                onChangeText={setAddQty}
                keyboardType="number-pad"
                style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Min Stock</Text>
              <TextInput
                value={addMinStock}
                onChangeText={setAddMinStock}
                keyboardType="number-pad"
                style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
              />
            </View>
          </View>

          <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Type</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {COMPONENT_TYPES.map((t) => (
              <TouchableOpacity
                key={t}
                onPress={() => setAddType(t)}
                style={[
                  styles.chip,
                  { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                  addType === t && { backgroundColor: palette.primary, borderColor: palette.primary },
                ]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '600', color: addType === t ? palette.onPrimary : palette.textPrimary }}>
                  {t}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Value / Rating</Text>
              <TextInput
                value={addVal}
                onChangeText={setAddVal}
                placeholder="10k, 100nF"
                placeholderTextColor={palette.textMuted}
                style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Footprint</Text>
              <TextInput
                value={addFootprint}
                onChangeText={setAddFootprint}
                placeholder="0603"
                placeholderTextColor={palette.textMuted}
                style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
              />
            </View>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {FOOTPRINT_SUGGESTIONS.map((fp) => (
              <TouchableOpacity
                key={fp}
                onPress={() => setAddFootprint(fp)}
                style={[styles.chip, { borderColor: palette.borderSubtle, backgroundColor: palette.modalSubsurface }]}
              >
                <Text style={{ fontSize: 10.5, color: palette.textSecondary }}>{fp}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Lab Location</Text>
          <TextInput
            value={addLoc}
            onChangeText={setAddLoc}
            placeholder="Cabinet A - Bin 01"
            placeholderTextColor={palette.textMuted}
            style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
          />

          {/* Collapsible More Details */}
          <TouchableOpacity
            onPress={() => setShowMore((v) => !v)}
            style={[styles.moreToggle, { borderColor: palette.borderSubtle, backgroundColor: palette.modalSubsurface }]}
          >
            <Text style={{ color: palette.textSecondary, fontSize: 12.5, fontWeight: '600' }}>
              More details (Code, Supplier, Price, Datasheet)
            </Text>
            {showMore ? (
              <ChevronUpIcon size={15} color={palette.textSecondary} />
            ) : (
              <ChevronDownIcon size={15} color={palette.textSecondary} />
            )}
          </TouchableOpacity>

          {showMore && (
            <View style={styles.sectionStack}>
              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Customer Code</Text>
                  <TextInput
                    value={addCode}
                    onChangeText={setAddCode}
                    placeholder="MCU-001"
                    placeholderTextColor={palette.textMuted}
                    style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Unit Price ($)</Text>
                  <TextInput
                    value={addPrice}
                    onChangeText={setAddPrice}
                    keyboardType="decimal-pad"
                    style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                  />
                </View>
              </View>

              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Supplier PN</Text>
              <TextInput
                value={addSpn}
                onChangeText={setAddSpn}
                placeholder="LCSC / DigiKey PN"
                placeholderTextColor={palette.textMuted}
                style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
              />

              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Datasheet URL</Text>
              <TextInput
                value={addDatasheet}
                onChangeText={setAddDatasheet}
                placeholder="https://..."
                placeholderTextColor={palette.textMuted}
                style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
              />

              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Supplier</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {SUPPLIER_OPTIONS.map((s) => (
                  <TouchableOpacity
                    key={s || 'none'}
                    onPress={() => setAddSupplier(s)}
                    style={[
                      styles.chip,
                      { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                      addSupplier === s && { backgroundColor: palette.primary, borderColor: palette.primary },
                    ]}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '600', color: addSupplier === s ? palette.onPrimary : palette.textPrimary }}>
                      {s || 'Other / None'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          <TouchableOpacity
            disabled={!canModify || !addMpn.trim()}
            onPress={handleSubmit}
            style={[
              styles.primarySubmit,
              {
                backgroundColor: palette.primary,
                opacity: canModify && addMpn.trim() ? 1 : 0.4,
                marginTop: 10,
              },
            ]}
          >
            <Text style={{ color: palette.onPrimary, fontWeight: '700', fontSize: 13.5 }}>Add Component</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SheetContainer>
  );
};

/* ============================================================================
 * 3. ToolsSheet (Clean vertical action list for Sync & Spreadsheet Tools)
 * ============================================================================ */
interface ToolsSheetProps {
  visible: boolean;
  palette: AstraPalette;
  canModify: boolean;
  canDeleteAll: boolean;
  isDirty: boolean;
  mysqlEnabled: boolean;
  onClose: () => void;
  onQuickSync: () => void;
  onImportSheet: () => void;
  onExportSheet: () => void;
  onExportTemplate: () => void;
  onSaveDb: () => void;
  onRevertDb: () => void;
  onClearAll: () => void;
}

export const ToolsSheet: React.FC<ToolsSheetProps> = ({
  visible,
  palette,
  canModify,
  canDeleteAll,
  isDirty,
  mysqlEnabled,
  onClose,
  onQuickSync,
  onImportSheet,
  onExportSheet,
  onExportTemplate,
  onSaveDb,
  onRevertDb,
  onClearAll,
}) => {
  const rows: Array<{
    key: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    disabled?: boolean;
    danger?: boolean;
    onPress: () => void;
  }> = [
    {
      key: 'sync',
      title: 'Sync Database',
      subtitle: mysqlEnabled
        ? isDirty
          ? 'Unsaved changes · Merge with Cloud MySQL'
          : 'Cloud Sync enabled · Merge with shared database'
        : 'Local only · Configure shared MySQL sync',
      icon: <CloudIcon size={17} color={palette.textPrimary} />,
      onPress: () => {
        onClose();
        onQuickSync();
      },
    },
    {
      key: 'import',
      title: 'Import Spreadsheet',
      subtitle: 'Merge parts from CSV or Excel (.xlsx)',
      icon: <UploadIcon size={17} color={palette.textPrimary} />,
      disabled: !canModify,
      onPress: () => {
        onClose();
        onImportSheet();
      },
    },
    {
      key: 'export',
      title: 'Export Inventory',
      subtitle: 'Download current inventory as Excel workbook',
      icon: <DownloadIcon size={17} color={palette.textPrimary} />,
      onPress: () => {
        onClose();
        onExportSheet();
      },
    },
    {
      key: 'template',
      title: 'Export Template',
      subtitle: 'Download blank spreadsheet column template',
      icon: <FileIcon size={17} color={palette.textPrimary} />,
      onPress: () => {
        onClose();
        onExportTemplate();
      },
    },
    {
      key: 'save',
      title: 'Save Local Database',
      subtitle: 'Persist current inventory snapshot to SQLite',
      icon: <SaveIcon size={17} color={palette.textPrimary} />,
      disabled: !canModify,
      onPress: () => {
        onClose();
        onSaveDb();
      },
    },
    {
      key: 'revert',
      title: 'Revert Unsaved Changes',
      subtitle: 'Restore last saved local SQLite snapshot',
      icon: <RotateCcwIcon size={17} color={palette.textPrimary} />,
      onPress: () => {
        onClose();
        onRevertDb();
      },
    },
    {
      key: 'clear',
      title: 'Clear All Inventory',
      subtitle: 'Remove all components from local database',
      icon: <TrashIcon size={17} color={palette.errText} />,
      disabled: !canModify || !canDeleteAll,
      danger: true,
      onPress: () => {
        onClose();
        onClearAll();
      },
    },
  ];

  return (
    <SheetContainer visible={visible} palette={palette} onClose={onClose} maxHeightPct={0.82}>
      <View style={[styles.sheetHeader, { borderBottomColor: palette.borderSubtle }]}>
        <Text style={[styles.sheetTitle, { color: palette.textPrimary }]}>Database & Tools</Text>
        <TouchableOpacity
          onPress={onClose}
          style={[styles.closeCircle, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
        >
          <CloseIcon size={15} color={palette.textPrimary} />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.scrollBody} contentContainerStyle={styles.toolsContent}>
        {rows.map((r) => (
          <TouchableOpacity
            key={r.key}
            activeOpacity={0.78}
            disabled={r.disabled}
            onPress={r.onPress}
            style={[
              styles.toolRow,
              {
                backgroundColor: r.danger ? palette.errBg : palette.modalSubsurface,
                borderColor: r.danger ? palette.errBorder : palette.borderSubtle,
                opacity: r.disabled ? 0.4 : 1,
              },
            ]}
          >
            <View
              style={[
                styles.toolIconBox,
                {
                  backgroundColor: r.danger ? 'transparent' : palette.bgContainerHigh,
                  borderColor: r.danger ? palette.errBorder : palette.borderSubtle,
                },
              ]}
            >
              {r.icon}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.toolTitle, { color: r.danger ? palette.errText : palette.textPrimary }]}>
                {r.title}
              </Text>
              <Text style={[styles.toolSub, { color: palette.textSecondary }]} numberOfLines={1}>
                {r.subtitle}
              </Text>
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </SheetContainer>
  );
};

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  dragHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 8,
    marginBottom: 4,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sheetTitle: { fontSize: 17, fontWeight: '700', letterSpacing: -0.2 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaChip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  metaChipText: { fontSize: 11, fontWeight: '600' },
  stockPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  stockPillText: { fontFamily: MONO_FONT, fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  closeCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  adjustCard: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 11,
    borderRadius: 12,
    borderWidth: 1,
    gap: 9,
  },
  stepChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 5,
  },
  stepChip: {
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  stepChipText: {
    fontFamily: MONO_FONT,
    fontVariant: ['tabular-nums'],
    fontSize: 11.5,
    fontWeight: '600',
  },
  deltaInput: {
    minWidth: 50,
    textAlign: 'center',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 6,
    fontFamily: MONO_FONT,
    fontSize: 13.5,
    fontWeight: '700',
  },
  ioBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  ioBtnText: { fontSize: 12.5, fontWeight: '600' },
  segmentWrap: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  scrollBody: { maxHeight: 460 },
  scrollContent: { padding: 16, paddingBottom: 24 },
  sectionStack: { gap: 8 },
  twoCol: { flexDirection: 'row', gap: 8 },
  tilesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '48.5%', padding: 10, borderRadius: 10, borderWidth: 1, gap: 2 },
  tileLabel: { fontSize: 10.5, fontWeight: '600' },
  tileVal: { fontSize: 13, fontWeight: '600' },
  outlineActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 4,
  },
  fieldLabel: { fontSize: 11.5, fontWeight: '600', marginTop: 2 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    marginRight: 6,
  },
  moreToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 4,
  },
  primarySubmit: {
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  toolsContent: { padding: 16, gap: 8, paddingBottom: 20 },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  toolIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolTitle: { fontSize: 14, fontWeight: '600' },
  toolSub: { fontSize: 11.5, marginTop: 1 },
});
