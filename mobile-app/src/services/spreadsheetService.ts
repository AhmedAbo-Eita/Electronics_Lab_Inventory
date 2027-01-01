import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as XLSX from 'xlsx';
import { BomAnalysisRow, BomItem, InventoryComponent } from '../types/models';
import { createComponent, detectSupplierFromPn, normalizeString } from '../utils/componentHelpers';

const TEMPLATE_SAMPLE_ROWS = [
  { mpn: 'STM32F103C8T6', quantity: 24, type: 'IC', value: '32-bit ARM Cortex-M3 MCU', footprint: 'LQFP-48', location: 'Cabinet A - Bin 01', customerCode: 'MCU-001', minStock: 5, unitPrice: 3.2, datasheetUrl: 'https://www.st.com/resource/en/datasheet/stm32f103c8.pdf', supplierPartNo: '497-6063-ND', supplier: 'DigiKey' },
  { mpn: 'ESP32-WROOM-32E', quantity: 15, type: 'IC', value: 'Wi-Fi + BT SoC Module', footprint: 'SMD-38', location: 'Cabinet A - Bin 02', customerCode: 'MOD-002', minStock: 5, unitPrice: 2.85, datasheetUrl: '', supplierPartNo: '1965-ESP32-WROOM-32E-ND', supplier: 'DigiKey' },
  { mpn: 'AMS1117-3.3', quantity: 45, type: 'IC', value: '3.3V 1A LDO Regulator', footprint: 'SOT-223', location: 'Cabinet A - Bin 04', customerCode: 'REG-003', minStock: 10, unitPrice: 0.25, datasheetUrl: '', supplierPartNo: 'AMS1117-3.3CT', supplier: 'LCSC' },
  { mpn: 'RC0603FR-0710KL', quantity: 250, type: 'Resistor', value: '10k 1% 100mW', footprint: '0603', location: 'Rack R - Drawer 01', customerCode: 'RES-10K', minStock: 100, unitPrice: 0.01, datasheetUrl: '', supplierPartNo: '311-10.0KHRTR-ND', supplier: 'DigiKey' },
  { mpn: 'CL10B104KB8NNNC', quantity: 320, type: 'Capacitor', value: '100nF 50V X7R', footprint: '0603', location: 'Rack C - Drawer 01', customerCode: 'CAP-100N', minStock: 100, unitPrice: 0.015, datasheetUrl: '', supplierPartNo: '1276-1005-1-ND', supplier: 'DigiKey' },
];

function normalizeHeader(str: unknown): string {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function resolveInventoryColumns(headers: unknown[]) {
  const mapping = {
    mpn: -1,
    quantity: -1,
    type: -1,
    value: -1,
    footprint: -1,
    location: -1,
    customerCode: -1,
    minStock: -1,
    unitPrice: -1,
    datasheetUrl: -1,
    supplierPartNo: -1,
    supplier: -1,
  };

  for (let i = 0; i < headers.length; i++) {
    const h = normalizeHeader(headers[i]);
    if (!h) continue;
    if (mapping.mpn === -1 && (h === 'mpn' || h.includes('partnumber') || h.includes('mfgpart') || h === 'partno' || h === 'part')) {
      mapping.mpn = i;
    } else if (mapping.quantity === -1 && (h === 'quantity' || h === 'qty' || h === 'stock' || h === 'count' || h === 'units')) {
      mapping.quantity = i;
    } else if (mapping.type === -1 && (h === 'type' || h.includes('componenttype') || h === 'category' || h === 'group')) {
      mapping.type = i;
    } else if (mapping.value === -1 && (h === 'value' || h.includes('componentvalue') || h === 'comment' || h === 'val')) {
      mapping.value = i;
    } else if (mapping.footprint === -1 && (h === 'footprint' || h === 'package' || h === 'pkg' || h === 'case')) {
      mapping.footprint = i;
    } else if (mapping.location === -1 && (h.includes('location') || h === 'bin' || h === 'shelf' || h === 'cabinet' || h === 'rack')) {
      mapping.location = i;
    } else if (mapping.customerCode === -1 && (h.includes('customercode') || h === 'code' || h === 'designator' || h === 'refdes' || h === 'reference')) {
      mapping.customerCode = i;
    } else if (mapping.minStock === -1 && (h.includes('minstock') || h.includes('threshold') || h.includes('lowstock') || h.includes('reorder'))) {
      mapping.minStock = i;
    } else if (mapping.unitPrice === -1 && (h.includes('unitprice') || h.includes('price') || h.includes('cost') || h === 'unitcost')) {
      mapping.unitPrice = i;
    } else if (mapping.datasheetUrl === -1 && (h.includes('datasheet') || h.includes('pdf') || h === 'url' || h === 'link')) {
      mapping.datasheetUrl = i;
    } else if (mapping.supplierPartNo === -1 && (h.includes('supplierpart') || h.includes('supplierpn') || h.includes('distributorpart'))) {
      mapping.supplierPartNo = i;
    } else if (mapping.supplier === -1 && (h === 'supplier' || h === 'vendor' || h === 'distributor' || h === 'source' || h === 'lcsc' || h === 'digikey' || h === 'mouser')) {
      mapping.supplier = i;
    }
  }
  return mapping;
}

/** Maximum allowed spreadsheet upload size (15 MB) to avoid memory exhaustion. */
const MAX_SPREADSHEET_BYTES = 15 * 1024 * 1024;

/**
 * Neutralizes spreadsheet formula injection on exported string values that
 * begin with formula-trigger characters (`=`, `+`, `-`, `@`, tab, CR).
 */
function sanitizeExportCell<T>(value: T): T | string {
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

async function pickSpreadsheetWorkbook(): Promise<{ canceled: boolean; wb?: XLSX.WorkBook; fileName?: string; error?: string }> {
  const res = await DocumentPicker.getDocumentAsync({
    type: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv',
      'text/comma-separated-values',
      '*/*',
    ],
    copyToCacheDirectory: true,
  });

  if (res.canceled || !res.assets || res.assets.length === 0) {
    return { canceled: true };
  }

  const asset = res.assets[0];
  const lowerName = String(asset.name || '').toLowerCase();
  if (lowerName.endsWith('.xls') && !lowerName.endsWith('.xlsx')) {
    return {
      canceled: false,
      error: 'Legacy binary .xls files are blocked for security. Please re-save as .xlsx or .csv.',
    };
  }
  if (typeof asset.size === 'number' && asset.size > MAX_SPREADSHEET_BYTES) {
    return {
      canceled: false,
      error: 'Spreadsheet exceeds the 15 MB safety limit.',
    };
  }

  try {
    const file = new File(asset.uri);
    const bytes = await file.bytes();
    if (bytes.byteLength > MAX_SPREADSHEET_BYTES) {
      return { canceled: false, error: 'Spreadsheet exceeds the 15 MB safety limit.' };
    }
    const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
    return { canceled: false, wb, fileName: asset.name };
  } catch (err: any) {
    return { canceled: false, error: err?.message || 'Failed to read selected spreadsheet.' };
  }
}

export async function importInventoryFromPicker(): Promise<{
  canceled?: boolean;
  ok: boolean;
  list?: InventoryComponent[];
  baseName?: string;
  error?: string;
}> {
  const picked = await pickSpreadsheetWorkbook();
  if (picked.canceled) return { ok: false, canceled: true };
  if (picked.error || !picked.wb) return { ok: false, error: picked.error || 'Invalid workbook.' };

  const firstSheet = picked.wb.SheetNames[0];
  if (!firstSheet) return { ok: false, error: 'Spreadsheet contains no sheets.' };
  const rows = XLSX.utils.sheet_to_json<any[]>(picked.wb.Sheets[firstSheet], { header: 1, defval: '' });
  if (!rows || rows.length < 2) return { ok: false, error: 'File is empty or missing header row.' };

  const mapping = resolveInventoryColumns(rows[0]);
  if (mapping.mpn === -1) {
    return { ok: false, error: "Could not find an 'MPN' / 'Manufacturer Part Number' column." };
  }

  const list: InventoryComponent[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || !row.length) continue;
    const mpn = String(row[mapping.mpn] || '').trim();
    if (!mpn) continue;

    const spn = mapping.supplierPartNo !== -1 ? String(row[mapping.supplierPartNo] || '').trim() : '';
    let supplier = mapping.supplier !== -1 ? String(row[mapping.supplier] || '').trim() : '';
    if (!supplier && spn) supplier = detectSupplierFromPn(spn);

    list.push(
      createComponent({
        mpn,
        quantity: mapping.quantity !== -1 ? parseInt(String(row[mapping.quantity] || '0'), 10) || 0 : 0,
        type: mapping.type !== -1 ? String(row[mapping.type] || '').trim() || 'Other' : 'Other',
        value: mapping.value !== -1 ? String(row[mapping.value] || '').trim() : '',
        footprint: mapping.footprint !== -1 ? String(row[mapping.footprint] || '').trim() : '',
        location: mapping.location !== -1 ? String(row[mapping.location] || '').trim() : '',
        customerCode: mapping.customerCode !== -1 ? String(row[mapping.customerCode] || '').trim() : '',
        minStock: mapping.minStock !== -1 ? parseInt(String(row[mapping.minStock] || '10'), 10) || 10 : 10,
        unitPrice: mapping.unitPrice !== -1 ? parseFloat(String(row[mapping.unitPrice] || '0').replace(/[^0-9.-]/g, '')) || 0 : 0,
        datasheetUrl: mapping.datasheetUrl !== -1 ? String(row[mapping.datasheetUrl] || '').trim() : '',
        supplierPartNo: spn,
        supplier,
      })
    );
  }

  const baseName = (picked.fileName || 'Inventory').replace(/\.[^.]+$/, '');
  return { ok: true, list, baseName };
}

export async function importBomFromPicker(): Promise<{
  canceled?: boolean;
  ok: boolean;
  list?: BomItem[];
  baseName?: string;
  error?: string;
}> {
  const picked = await pickSpreadsheetWorkbook();
  if (picked.canceled) return { ok: false, canceled: true };
  if (picked.error || !picked.wb) return { ok: false, error: picked.error || 'Invalid BOM file.' };

  const firstSheet = picked.wb.SheetNames[0];
  if (!firstSheet) return { ok: false, error: 'BOM file contains no sheets.' };
  const rows = XLSX.utils.sheet_to_json<any[]>(picked.wb.Sheets[firstSheet], { header: 1, defval: '' });
  if (!rows || rows.length < 2) return { ok: false, error: 'BOM file is empty or missing headers.' };

  const mapping = resolveInventoryColumns(rows[0]);
  if (mapping.mpn === -1) {
    return { ok: false, error: "Could not find an 'MPN' / 'Part Number' column in BOM." };
  }

  const map = new Map<string, BomItem>();
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || !row.length) continue;
    const mpn = String(row[mapping.mpn] || '').trim();
    if (!mpn) continue;
    const qty = Math.max(1, mapping.quantity !== -1 ? parseInt(String(row[mapping.quantity] || '1'), 10) || 1 : 1);
    const type = mapping.type !== -1 ? String(row[mapping.type] || '').trim() : '';
    const value = mapping.value !== -1 ? String(row[mapping.value] || '').trim() : '';
    const footprint = mapping.footprint !== -1 ? String(row[mapping.footprint] || '').trim() : '';
    const code = mapping.customerCode !== -1 ? String(row[mapping.customerCode] || '').trim() : '';

    const key = normalizeString(mpn);
    const existing = map.get(key);
    if (existing) {
      existing.quantity += qty;
      if (code && !existing.customerCode.includes(code)) {
        existing.customerCode = existing.customerCode ? `${existing.customerCode}, ${code}` : code;
      }
    } else {
      map.set(key, { mpn, quantity: qty, type, componentType: type, value, footprint, customerCode: code });
    }
  }

  const baseName = (picked.fileName || 'Board_Project').replace(/\.[^.]+$/, '');
  return { ok: true, list: Array.from(map.values()), baseName };
}

async function writeAndShareWorkbook(wb: XLSX.WorkBook, fileName: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const outFile = new File(Paths.cache, fileName);
    await outFile.write(new Uint8Array(out));
    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      await Sharing.shareAsync(outFile.uri, {
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        dialogTitle: `Share ${fileName}`,
      });
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to export spreadsheet.' };
  }
}

export async function exportInventoryWorkbook(components: InventoryComponent[]): Promise<{ ok: boolean; error?: string }> {
  const rows = [
    ['Manufacturer Part Number', 'Quantity', 'Type', 'Value', 'Footprint', 'Lab Location', 'Customer Code', 'Min Stock', 'Unit Price ($)', 'Datasheet URL', 'Supplier PN', 'Supplier'],
    ...components.map((c) => [
      sanitizeExportCell(c.mpn),
      c.quantity,
      sanitizeExportCell(c.type),
      sanitizeExportCell(c.value),
      sanitizeExportCell(c.footprint),
      sanitizeExportCell(c.location),
      sanitizeExportCell(c.customerCode),
      c.minStock,
      c.unitPrice,
      sanitizeExportCell(c.datasheetUrl),
      sanitizeExportCell(c.supplierPartNo),
      sanitizeExportCell(c.supplier),
    ]),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Lab Inventory');
  return writeAndShareWorkbook(wb, 'Lab_Inventory_Export.xlsx');
}

export async function exportTemplateWorkbook(): Promise<{ ok: boolean; error?: string }> {
  const rows = [
    ['Manufacturer Part Number', 'Quantity', 'Type', 'Value', 'Footprint', 'Lab Location', 'Customer Code', 'Min Stock', 'Unit Price ($)', 'Datasheet URL', 'Supplier PN', 'Supplier'],
    ...TEMPLATE_SAMPLE_ROWS.map((c) => [
      c.mpn,
      c.quantity,
      c.type,
      c.value,
      c.footprint,
      c.location,
      c.customerCode,
      c.minStock,
      c.unitPrice,
      c.datasheetUrl,
      c.supplierPartNo,
      c.supplier,
    ]),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Inventory Template');
  return writeAndShareWorkbook(wb, 'Lab_Inventory_Template.xlsx');
}

export async function exportBomReportWorkbook(
  boardName: string,
  boardsCount: number,
  analysis: BomAnalysisRow[]
): Promise<{ ok: boolean; error?: string }> {
  const safeName = (boardName || 'Board').replace(/[^a-zA-Z0-9_-]/g, '_');
  const rows = [
    ['MPN', 'Type', 'Value', 'Footprint', 'Designator / Code', 'Qty / Board', 'Total Required', 'In Stock', 'Shortage', 'Lab Location', 'Status'],
    ...analysis.map((a) => [
      sanitizeExportCell(a.bomComponent.mpn),
      sanitizeExportCell(a.bomComponent.type),
      sanitizeExportCell(a.bomComponent.value),
      sanitizeExportCell(a.bomComponent.footprint),
      sanitizeExportCell(a.bomComponent.customerCode),
      a.bomComponent.quantity,
      a.totalRequired,
      a.availableInLab,
      a.shortage,
      sanitizeExportCell(a.labLocation),
      sanitizeExportCell(a.statusText),
    ]),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, `${safeName}_${boardsCount}x`.slice(0, 31));
  return writeAndShareWorkbook(wb, `${safeName}_BOM_Report.xlsx`);
}

export async function exportAssemblyPickListWorkbook(
  boardName: string,
  boardsCount: number,
  analysis: BomAnalysisRow[]
): Promise<{ ok: boolean; error?: string }> {
  const safeName = (boardName || 'Board').replace(/[^a-zA-Z0-9_-]/g, '_');
  const rows = [
    ['Pick Status', 'MPN', 'Designator / RefDes', 'Qty / Board', `Total Pick (${boardsCount} Boards)`, 'Lab Location', 'Value', 'Footprint'],
    ...analysis.map((a) => [
      sanitizeExportCell(a.statusText === 'READY' ? 'PICK READY' : a.statusText),
      sanitizeExportCell(a.bomComponent.mpn),
      sanitizeExportCell(a.bomComponent.customerCode),
      a.bomComponent.quantity,
      a.totalRequired,
      sanitizeExportCell(a.labLocation),
      sanitizeExportCell(a.bomComponent.value),
      sanitizeExportCell(a.bomComponent.footprint),
    ]),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Assembly Pick List');
  return writeAndShareWorkbook(wb, `${safeName}_Assembly_List_${boardsCount}boards.xlsx`);
}
