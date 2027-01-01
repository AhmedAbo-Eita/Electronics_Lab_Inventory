import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AstraPalette, COMPONENT_TYPES, MONO_FONT, SUPPLIER_OPTIONS } from '../theme/astraTheme';
import {
  InventoryComponent,
  ScanTransactionMode,
  ScannedComponentResult,
  ScannerModePreference,
} from '../types/models';
import { createComponent, searchComponentByMPN } from '../utils/componentHelpers';
import { analyzeComponentImageWithGemini, parseBarcodeOrLabelText } from '../services/labelAnalyzer';
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  FlashIcon,
  ImageIcon,
  RotateCcwIcon,
  TypeIcon,
} from './AstraIcons';

interface CameraScannerModalProps {
  visible: boolean;
  palette: AstraPalette;
  initialMode: ScanTransactionMode;
  scannerPreference: ScannerModePreference;
  geminiApiKey: string;
  bridgeUrl: string;
  inventoryList: InventoryComponent[];
  onClose: () => void;
  onApplyScanTransaction: (payload: {
    mode: ScanTransactionMode;
    component: InventoryComponent;
    deltaQty: number;
    addAsNewLocation: boolean;
    sourceEngine: string;
  }) => void;
  onShowToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const CameraScannerModal: React.FC<CameraScannerModalProps> = ({
  visible,
  palette,
  initialMode,
  scannerPreference,
  geminiApiKey,
  bridgeUrl,
  inventoryList,
  onClose,
  onApplyScanTransaction,
  onShowToast,
}) => {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);

  const [txMode, setTxMode] = useState<ScanTransactionMode>(initialMode);
  const [engineMode, setEngineMode] = useState<ScannerModePreference>(scannerPreference);
  const [torchOn, setTorchOn] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [showTextParser, setShowTextParser] = useState(false);
  const [manualLabelText, setManualLabelText] = useState('');
  const [showMoreFields, setShowMoreFields] = useState(false);

  // Review & Confirm Form State
  const [scannedResult, setScannedResult] = useState<ScannedComponentResult | null>(null);
  const [mpn, setMpn] = useState('');
  const [deltaQty, setDeltaQty] = useState('1');
  const [compType, setCompType] = useState('IC');
  const [value, setValue] = useState('');
  const [footprint, setFootprint] = useState('');
  const [location, setLocation] = useState('');
  const [customerCode, setCustomerCode] = useState('');
  const [supplier, setSupplier] = useState('');
  const [supplierPartNo, setSupplierPartNo] = useState('');
  const [unitPrice, setUnitPrice] = useState('0.00');
  const [minStock, setMinStock] = useState('10');
  const [addAsNewLocation, setAddAsNewLocation] = useState(false);

  const scanLockRef = useRef(false);
  const laserAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    setTxMode(initialMode);
  }, [initialMode, visible]);

  useEffect(() => {
    setEngineMode(scannerPreference);
  }, [scannerPreference, visible]);

  useEffect(() => {
    if (!visible) {
      setScannedResult(null);
      setShowTextParser(false);
      setShowMoreFields(false);
      setTorchOn(false);
      scanLockRef.current = false;
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(laserAnim, { toValue: 1, duration: 1500, useNativeDriver: true }),
        Animated.timing(laserAnim, { toValue: 0, duration: 1500, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [visible, laserAnim]);

  const populateReviewFromResult = (res: ScannedComponentResult) => {
    setScannedResult(res);
    setMpn(res.mpn);
    setDeltaQty(String(Math.max(1, res.quantity || 1)));

    const idx = searchComponentByMPN(inventoryList, res.mpn);
    const existing = idx !== -1 ? inventoryList[idx] : null;

    setCompType(res.componentType || existing?.type || 'IC');
    setValue(res.value || existing?.value || '');
    setFootprint(res.footprint || existing?.footprint || '');
    setLocation(existing?.location || '');
    setCustomerCode(res.customerCode || existing?.customerCode || '');
    setSupplier(res.supplier || existing?.supplier || '');
    setSupplierPartNo(res.supplierPartNo || existing?.supplierPartNo || '');
    setUnitPrice(String(existing?.unitPrice ?? res.unitPrice ?? 0));
    setMinStock(String(existing?.minStock ?? 10));
    setAddAsNewLocation(false);
    setShowMoreFields(false);
  };

  const handleBarcodeScanned = (event: BarcodeScanningResult) => {
    if (scanLockRef.current || scannedResult || isAnalyzing || showTextParser) return;
    if (!event?.data) return;
    scanLockRef.current = true;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    const parsed = parseBarcodeOrLabelText(event.data);
    populateReviewFromResult(parsed);
    onShowToast(`Scanned ${parsed.mpn || 'barcode'}`, 'success');
  };

  const handleSnapAndAnalyzeAI = async () => {
    if (isAnalyzing) return;
    if (!cameraRef.current) {
      onShowToast('Camera is not ready yet.', 'error');
      return;
    }
    setIsAnalyzing(true);
    try {
      const pic = await cameraRef.current.takePictureAsync({ base64: true, quality: 0.72 });
      if (!pic?.base64) {
        onShowToast('Could not capture image data.', 'error');
        return;
      }
      const aiRes = await analyzeComponentImageWithGemini({
        base64Image: pic.base64,
        mimeType: 'image/jpeg',
        apiKey: geminiApiKey,
        bridgeUrl,
      });
      if (aiRes.ok && aiRes.result) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        populateReviewFromResult(aiRes.result);
        onShowToast('AI extracted component details!', 'success');
      } else {
        onShowToast(aiRes.error || 'AI label analysis failed.', 'error');
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Capture failed.', 'error');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handlePickFromGallery = async () => {
    if (isAnalyzing) return;
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        base64: true,
        quality: 0.75,
      });
      if (res.canceled || !res.assets || res.assets.length === 0) return;
      const asset = res.assets[0];
      if (!asset.base64) {
        onShowToast('Could not read image base64 data.', 'error');
        return;
      }
      setIsAnalyzing(true);
      const aiRes = await analyzeComponentImageWithGemini({
        base64Image: asset.base64,
        mimeType: asset.mimeType || 'image/jpeg',
        apiKey: geminiApiKey,
        bridgeUrl,
      });
      if (aiRes.ok && aiRes.result) {
        populateReviewFromResult(aiRes.result);
        onShowToast('Label photo analyzed!', 'success');
      } else {
        onShowToast(aiRes.error || 'Could not analyze photo.', 'error');
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Gallery error.', 'error');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleParseManualText = () => {
    if (!manualLabelText.trim()) {
      onShowToast('Paste or type label text first.', 'error');
      return;
    }
    const parsed = parseBarcodeOrLabelText(manualLabelText);
    setShowTextParser(false);
    populateReviewFromResult(parsed);
  };

  const matchedIdx = searchComponentByMPN(inventoryList, mpn);
  const matchedComp = matchedIdx !== -1 ? inventoryList[matchedIdx] : null;
  const parsedDelta = Math.max(1, parseInt(deltaQty, 10) || 1);
  const currentStock = matchedComp ? matchedComp.quantity : 0;
  const projectedStock =
    txMode === 'in'
      ? addAsNewLocation
        ? parsedDelta
        : currentStock + parsedDelta
      : Math.max(0, currentStock - parsedDelta);

  const adjustDelta = (step: number) => {
    const next = Math.max(1, (parseInt(deltaQty, 10) || 1) + step);
    setDeltaQty(String(next));
  };

  const handleConfirmTransaction = () => {
    const cleanMpn = mpn.trim();
    if (!cleanMpn) {
      onShowToast('MPN cannot be empty.', 'error');
      return;
    }
    if (txMode === 'out' && !matchedComp) {
      onShowToast(`'${cleanMpn}' is not in inventory yet to withdraw.`, 'error');
      return;
    }
    const comp = createComponent({
      mpn: cleanMpn,
      quantity: projectedStock,
      type: compType,
      value,
      footprint,
      location,
      customerCode,
      minStock: parseInt(minStock, 10) || 10,
      unitPrice: parseFloat(unitPrice) || 0,
      supplierPartNo,
      supplier,
    });
    onApplyScanTransaction({
      mode: txMode,
      component: comp,
      deltaQty: parsedDelta,
      addAsNewLocation: txMode === 'in' && addAsNewLocation,
      sourceEngine: scannedResult?.sourceEngine || 'manual-scan',
    });
    setScannedResult(null);
    scanLockRef.current = false;
  };

  const laserTranslateY = laserAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [12, 168],
  });

  if (!visible) return null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: '#000000' }]}>
        {/* Top Bar */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onClose} style={styles.iconPillBtn}>
            <CloseIcon size={15} color="#FFFFFF" />
          </TouchableOpacity>

          <View style={styles.modeSwitchTrack}>
            <TouchableOpacity
              onPress={() => setTxMode('in')}
              style={[
                styles.modeSwitchBtn,
                txMode === 'in' && { backgroundColor: '#FFFFFF' },
              ]}
            >
              <View style={[styles.modeDot, { backgroundColor: palette.okSolid }]} />
              <Text style={[styles.modeSwitchText, txMode === 'in' && { color: '#000000', fontWeight: '700' }]}>
                Stock IN
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setTxMode('out')}
              style={[
                styles.modeSwitchBtn,
                txMode === 'out' && { backgroundColor: '#FFFFFF' },
              ]}
            >
              <View style={[styles.modeDot, { backgroundColor: palette.errSolid }]} />
              <Text style={[styles.modeSwitchText, txMode === 'out' && { color: '#000000', fontWeight: '700' }]}>
                Stock OUT
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            onPress={() => setTorchOn((v) => !v)}
            style={[
              styles.iconPillBtn,
              torchOn && { backgroundColor: '#FFFFFF' },
            ]}
          >
            <FlashIcon size={15} color={torchOn ? '#000000' : '#FFFFFF'} />
          </TouchableOpacity>
        </View>

        {/* Engine Mode Strip */}
        <View style={styles.engineStrip}>
          {(['hybrid', 'offline', 'ai'] as ScannerModePreference[]).map((m) => (
            <TouchableOpacity
              key={m}
              onPress={() => setEngineMode(m)}
              style={[
                styles.engineChip,
                engineMode === m && { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
              ]}
            >
              <Text
                style={[
                  styles.engineChipText,
                  engineMode === m && { color: '#000000', fontWeight: '700' },
                ]}
              >
                {m === 'hybrid' ? 'Hybrid' : m === 'offline' ? 'Barcode' : 'AI Vision'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Main Body: Camera Viewfinder OR Post-Scan Review */}
        {!scannedResult ? (
          <View style={styles.cameraContainer}>
            {Platform.OS === 'web' ? (
              <View style={styles.permissionFallback}>
                <Text style={styles.permTitle}>Camera Preview (Mobile Device)</Text>
                <Text style={styles.permSub}>
                  Live camera scanning runs on Android/iOS in Expo Go. You can still test the Offline Label Parser or upload a label photo below.
                </Text>
              </View>
            ) : !permission?.granted ? (
              <View style={styles.permissionFallback}>
                <Text style={styles.permTitle}>Camera Access Required</Text>
                <Text style={styles.permSub}>
                  Grant camera permission to scan DigiKey/Mouser DataMatrix codes, LCSC QR labels, and IC markings.
                </Text>
                <TouchableOpacity onPress={requestPermission} style={styles.primaryActionBtn}>
                  <Text style={styles.primaryActionText}>Enable Camera</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <CameraView
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                facing="back"
                enableTorch={torchOn}
                barcodeScannerSettings={
                  engineMode === 'ai'
                    ? undefined
                    : {
                        barcodeTypes: [
                          'qr',
                          'datamatrix',
                          'pdf417',
                          'aztec',
                          'code128',
                          'code39',
                          'code93',
                          'ean13',
                          'ean8',
                          'upc_a',
                          'upc_e',
                          'itf14',
                          'codabar',
                        ],
                      }
                }
                onBarcodeScanned={engineMode === 'ai' ? undefined : handleBarcodeScanned}
              />
            )}

            {/* Reticle Overlay */}
            <View style={styles.reticleOverlay} pointerEvents="none">
              <View style={styles.reticleBox}>
                <View style={[styles.corner, styles.cornerTL]} />
                <View style={[styles.corner, styles.cornerTR]} />
                <View style={[styles.corner, styles.cornerBL]} />
                <View style={[styles.corner, styles.cornerBR]} />
                <Animated.View
                  style={[
                    styles.laserLine,
                    {
                      backgroundColor: txMode === 'in' ? palette.okSolid : palette.errSolid,
                      transform: [{ translateY: laserTranslateY }],
                    },
                  ]}
                />
              </View>
              <Text style={styles.reticleHint}>
                {engineMode === 'offline'
                  ? 'Align DigiKey/Mouser DataMatrix, LCSC QR, or barcode'
                  : 'Auto-scans barcodes or tap AI shutter for reel labels'}
              </Text>
            </View>

            {/* Analyzing Indicator */}
            {isAnalyzing && (
              <View style={styles.analyzingOverlay}>
                <ActivityIndicator size="large" color="#FFFFFF" />
                <Text style={styles.analyzingText}>Analyzing component label...</Text>
              </View>
            )}

            {/* Bottom Camera Controls */}
            <View style={styles.bottomCameraControls}>
              <TouchableOpacity onPress={handlePickFromGallery} style={styles.secondaryCamBtn}>
                <ImageIcon size={15} color="#FFFFFF" />
                <Text style={styles.secondaryCamText}>Gallery</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleSnapAndAnalyzeAI}
                disabled={isAnalyzing}
                style={styles.shutterBtn}
              >
                <View style={styles.shutterInner}>
                  <Text style={styles.shutterLabel}>AI</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity onPress={() => setShowTextParser(true)} style={styles.secondaryCamBtn}>
                <TypeIcon size={15} color="#FFFFFF" />
                <Text style={styles.secondaryCamText}>Text</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          /* Post-Scan Review & Confirm Sheet */
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ flex: 1, backgroundColor: palette.bgSurface }}
          >
            <ScrollView
              style={styles.reviewScroll}
              contentContainerStyle={styles.reviewContent}
              keyboardShouldPersistTaps="handled"
            >
              <View
                style={[
                  styles.reviewBanner,
                  {
                    backgroundColor: matchedComp ? palette.okBg : palette.warnBg,
                    borderColor: matchedComp ? palette.okBorder : palette.warnBorder,
                  },
                ]}
              >
                <Text style={[styles.reviewBannerTitle, { color: matchedComp ? palette.okText : palette.warnText }]}>
                  {matchedComp
                    ? `Matched Existing Part · Stock: ${matchedComp.quantity} (${matchedComp.location || 'No Location'})`
                    : 'New Component — Not Yet in Inventory'}
                </Text>
                <Text style={[styles.reviewBannerSub, { color: palette.textSecondary }]}>
                  Engine: {scannedResult.sourceEngine} · {scannedResult.notes || 'Ready to review'}
                </Text>
              </View>

              {/* Stock Delta Preview Card */}
              <View style={[styles.deltaCard, { backgroundColor: palette.modalSurface, borderColor: palette.borderMedium }]}>
                <View style={styles.deltaHeaderRow}>
                  <Text style={[styles.deltaTitle, { color: palette.textPrimary }]}>
                    {txMode === 'in' ? 'Stock IN Quantity' : 'Stock OUT Quantity'}
                  </Text>
                  <Text style={[styles.deltaPreviewText, { color: txMode === 'in' ? palette.okText : palette.errText }]}>
                    {currentStock} → {projectedStock} pcs
                  </Text>
                </View>

                <View style={styles.stepperRow}>
                  {[-10, -5, -1].map((step) => (
                    <TouchableOpacity
                      key={step}
                      onPress={() => adjustDelta(step)}
                      style={[styles.stepBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
                    >
                      <Text style={[styles.stepBtnText, { color: palette.textPrimary }]}>{step}</Text>
                    </TouchableOpacity>
                  ))}
                  <TextInput
                    value={deltaQty}
                    onChangeText={setDeltaQty}
                    keyboardType="number-pad"
                    style={[
                      styles.deltaInput,
                      { color: palette.textPrimary, borderColor: palette.borderStrong, backgroundColor: palette.inputBg },
                    ]}
                  />
                  {[1, 5, 10].map((step) => (
                    <TouchableOpacity
                      key={step}
                      onPress={() => adjustDelta(step)}
                      style={[styles.stepBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
                    >
                      <Text style={[styles.stepBtnText, { color: palette.textPrimary }]}>+{step}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {txMode === 'in' && matchedComp && (
                  <TouchableOpacity
                    onPress={() => setAddAsNewLocation((v) => !v)}
                    style={[styles.newLocToggle, { borderColor: palette.borderSubtle }]}
                  >
                    <View
                      style={[
                        styles.checkBox,
                        {
                          borderColor: addAsNewLocation ? palette.primary : palette.borderMedium,
                          backgroundColor: addAsNewLocation ? palette.primary : 'transparent',
                        },
                      ]}
                    >
                      {addAsNewLocation && <CheckIcon size={11} color={palette.onPrimary} />}
                    </View>
                    <Text style={{ color: palette.textPrimary, fontSize: 12.5 }}>
                      Store as separate new location row
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Core Fields */}
              <View style={[styles.fieldsCard, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>MPN</Text>
                <TextInput
                  value={mpn}
                  onChangeText={setMpn}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                  placeholder="e.g. STM32F103C8T6"
                  placeholderTextColor={palette.textMuted}
                />

                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Component Type</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll}>
                  {COMPONENT_TYPES.map((t) => (
                    <TouchableOpacity
                      key={t}
                      onPress={() => setCompType(t)}
                      style={[
                        styles.selectChip,
                        { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                        compType === t && { backgroundColor: palette.primary, borderColor: palette.primary },
                      ]}
                    >
                      <Text style={[styles.selectChipText, { color: compType === t ? palette.onPrimary : palette.textPrimary }]}>{t}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                <View style={styles.twoCol}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Value / Rating</Text>
                    <TextInput
                      value={value}
                      onChangeText={setValue}
                      style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                      placeholder="10k, 100nF"
                      placeholderTextColor={palette.textMuted}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Footprint</Text>
                    <TextInput
                      value={footprint}
                      onChangeText={setFootprint}
                      style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                      placeholder="0603, SOT-23"
                      placeholderTextColor={palette.textMuted}
                    />
                  </View>
                </View>

                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Lab Location</Text>
                <TextInput
                  value={location}
                  onChangeText={setLocation}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                  placeholder="Cabinet A - Bin 01"
                  placeholderTextColor={palette.textMuted}
                />

                {/* Collapsible Secondary Fields */}
                <TouchableOpacity
                  onPress={() => setShowMoreFields((v) => !v)}
                  style={[styles.moreToggle, { borderColor: palette.borderSubtle, backgroundColor: palette.modalSubsurface }]}
                >
                  <Text style={{ color: palette.textSecondary, fontSize: 12.5, fontWeight: '600' }}>
                    More details (Code, Supplier, Price)
                  </Text>
                  {showMoreFields ? (
                    <ChevronUpIcon size={15} color={palette.textSecondary} />
                  ) : (
                    <ChevronDownIcon size={15} color={palette.textSecondary} />
                  )}
                </TouchableOpacity>

                {showMoreFields && (
                  <View style={{ gap: 6 }}>
                    <View style={styles.twoCol}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Customer Code</Text>
                        <TextInput
                          value={customerCode}
                          onChangeText={setCustomerCode}
                          style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                          placeholder="MCU-001"
                          placeholderTextColor={palette.textMuted}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Unit Price ($)</Text>
                        <TextInput
                          value={unitPrice}
                          onChangeText={setUnitPrice}
                          keyboardType="decimal-pad"
                          style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                        />
                      </View>
                    </View>

                    <View style={styles.twoCol}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Supplier PN</Text>
                        <TextInput
                          value={supplierPartNo}
                          onChangeText={setSupplierPartNo}
                          style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                          placeholder="C8734 / -ND"
                          placeholderTextColor={palette.textMuted}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Min Stock</Text>
                        <TextInput
                          value={minStock}
                          onChangeText={setMinStock}
                          keyboardType="number-pad"
                          style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                        />
                      </View>
                    </View>

                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Supplier</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll}>
                      {SUPPLIER_OPTIONS.map((s) => (
                        <TouchableOpacity
                          key={s || 'none'}
                          onPress={() => setSupplier(s)}
                          style={[
                            styles.selectChip,
                            { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                            supplier === s && { backgroundColor: palette.primary, borderColor: palette.primary },
                          ]}
                        >
                          <Text style={[styles.selectChipText, { color: supplier === s ? palette.onPrimary : palette.textPrimary }]}>
                            {s || 'Other / None'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  </View>
                )}
              </View>

              <View style={styles.reviewFooter}>
                <TouchableOpacity
                  onPress={() => {
                    setScannedResult(null);
                    scanLockRef.current = false;
                  }}
                  style={[styles.rescanBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                >
                  <RotateCcwIcon size={14} color={palette.textPrimary} />
                  <Text style={[styles.rescanText, { color: palette.textPrimary }]}>Rescan</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleConfirmTransaction}
                  style={[styles.confirmBtn, { backgroundColor: palette.primary }]}
                >
                  <Text style={[styles.confirmText, { color: palette.onPrimary }]}>
                    {txMode === 'in' ? `Confirm IN (+${parsedDelta})` : `Confirm OUT (−${parsedDelta})`}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        )}

        {/* Offline Manual Label Text Drawer */}
        <Modal visible={showTextParser} transparent animationType="fade" onRequestClose={() => setShowTextParser(false)}>
          <View style={styles.textModalBackdrop}>
            <View style={[styles.textModalCard, { backgroundColor: palette.modalSurface, borderColor: palette.borderMedium }]}>
              <Text style={[styles.textModalTitle, { color: palette.textPrimary }]}>Offline Label Parser</Text>
              <Text style={[styles.textModalSub, { color: palette.textSecondary }]}>
                Paste DigiKey/Mouser/LCSC label text or 2D barcode string to auto-extract MPN, quantity, value, and footprint offline.
              </Text>
              <TextInput
                value={manualLabelText}
                onChangeText={setManualLabelText}
                multiline
                numberOfLines={5}
                placeholder={'Example:\nMPN: STM32F103C8T6\nQTY: 25\nLQFP-48 3.3V\n497-6063-ND'}
                placeholderTextColor={palette.textMuted}
                style={[styles.textArea, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
              />
              <View style={styles.textModalActions}>
                <TouchableOpacity
                  onPress={() => setShowTextParser(false)}
                  style={[styles.rescanBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                >
                  <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={handleParseManualText} style={[styles.confirmBtn, { backgroundColor: palette.primary }]}>
                  <Text style={[styles.confirmText, { color: palette.onPrimary }]}>Analyze & Fill</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  iconPillBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  modeSwitchTrack: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 999,
    padding: 3,
    gap: 2,
  },
  modeSwitchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 999,
  },
  modeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  modeSwitchText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '600' },
  engineStrip: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    paddingBottom: 10,
    paddingHorizontal: 12,
  },
  engineChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  engineChipText: { color: '#E5E5E5', fontSize: 11.5, fontWeight: '600' },
  cameraContainer: { flex: 1, position: 'relative', overflow: 'hidden', borderRadius: 16, marginHorizontal: 10, marginBottom: 10 },
  permissionFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    backgroundColor: '#0F0F12',
  },
  permTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 8, textAlign: 'center' },
  permSub: { color: '#999999', fontSize: 13.5, textAlign: 'center', marginBottom: 20, lineHeight: 20 },
  primaryActionBtn: { backgroundColor: '#FFFFFF', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 999 },
  primaryActionText: { color: '#000000', fontWeight: '700', fontSize: 14 },
  reticleOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 64,
  },
  reticleBox: {
    width: 240,
    height: 185,
    position: 'relative',
    backgroundColor: 'rgba(0,0,0,0.12)',
  },
  corner: { position: 'absolute', width: 24, height: 24, borderWidth: 2.5, borderColor: '#FFFFFF' },
  cornerTL: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 12 },
  cornerTR: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 12 },
  cornerBL: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 12 },
  cornerBR: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 12 },
  laserLine: { height: 2, marginHorizontal: 14, borderRadius: 2, opacity: 0.85 },
  reticleHint: {
    color: '#FFFFFF',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 14,
    paddingHorizontal: 18,
    backgroundColor: 'rgba(0,0,0,0.62)',
    paddingVertical: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  analyzingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  analyzingText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  bottomCameraControls: {
    position: 'absolute',
    bottom: 22,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  secondaryCamBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15,15,18,0.86)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 999,
  },
  secondaryCamText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '600' },
  shutterBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  shutterInner: {
    width: '100%',
    height: '100%',
    borderRadius: 30,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterLabel: { color: '#000000', fontSize: 14, fontWeight: '700' },
  reviewScroll: { flex: 1 },
  reviewContent: { padding: 14, gap: 12, paddingBottom: 36 },
  reviewBanner: { padding: 12, borderRadius: 12, borderWidth: 1 },
  reviewBannerTitle: { fontSize: 13.5, fontWeight: '700' },
  reviewBannerSub: { fontSize: 11.5, marginTop: 3 },
  deltaCard: { padding: 14, borderRadius: 12, borderWidth: 1, gap: 10 },
  deltaHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  deltaTitle: { fontSize: 14, fontWeight: '700' },
  deltaPreviewText: { fontFamily: MONO_FONT, fontSize: 13.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: { paddingHorizontal: 9, paddingVertical: 8, borderRadius: 8, borderWidth: 1 },
  stepBtnText: { fontFamily: MONO_FONT, fontVariant: ['tabular-nums'], fontSize: 12, fontWeight: '600' },
  deltaInput: {
    flex: 1,
    textAlign: 'center',
    fontFamily: MONO_FONT,
    fontSize: 15.5,
    fontWeight: '700',
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  newLocToggle: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  checkBox: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  fieldsCard: { padding: 14, borderRadius: 12, borderWidth: 1, gap: 6 },
  fieldLabel: { fontSize: 11.5, fontWeight: '600', marginTop: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 9, fontSize: 13.5 },
  twoCol: { flexDirection: 'row', gap: 10 },
  chipScroll: { marginVertical: 4 },
  selectChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, marginRight: 6 },
  selectChipText: { fontSize: 12, fontWeight: '600' },
  moreToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 6,
  },
  reviewFooter: { flexDirection: 'row', gap: 10, marginTop: 4 },
  rescanBtn: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rescanText: { fontSize: 13.5, fontWeight: '600' },
  confirmBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  confirmText: { fontSize: 13.5, fontWeight: '700' },
  textModalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', padding: 20 },
  textModalCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 10 },
  textModalTitle: { fontSize: 16, fontWeight: '700' },
  textModalSub: { fontSize: 12.5, lineHeight: 18 },
  textArea: { borderWidth: 1, borderRadius: 10, padding: 10, minHeight: 110, textAlignVertical: 'top', fontSize: 13 },
  textModalActions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 4 },
});
