/**
 * ============================================================================
 * Spreadsheet & CSV Helper (ExcelJS .xlsx & RFC-4180 CSV Engine)
 * ============================================================================
 * Provides secure, async importing and exporting for:
 *   - Inventory Component Sheets (Excel .xlsx / CSV)
 *   - BOM Assemblies & Bill of Materials (Excel .xlsx / CSV)
 *   - BOM Availability & Shortage Reports
 *   - Assembly Component Pick / Kitting Lists
 *   - Clean Starter Excel / CSV Templates
 *
 * Security notes:
 *   - Replaces the legacy `xlsx` (SheetJS 0.18.5) dependency with `exceljs`
 *     to mitigate Prototype Pollution (GHSA-4r6h-8v6p-xvw6) and ReDoS
 *     (GHSA-5pgg-2g8v-p4x9) advisories.
 *   - Legacy binary `.xls` files are rejected with clear guidance to re-save
 *     as `.xlsx` or `.csv`.
 *   - Formula objects are flattened to their cached primitive result (never
 *     evaluated), and CSV string exports neutralize leading formula-trigger
 *     characters (`=`, `+`, `-`, `@`, tab, CR) against spreadsheet formula
 *     injection.
 */

const path = require('path');
const ExcelJS = require('exceljs');

/**
 * Standard starter inventory examples for the Excel/CSV template.
 */
const TEMPLATE_SAMPLE_ROWS = [
  { mpn: 'STM32F103C8T6', quantity: 24, componentType: 'IC', value: '32-bit ARM Cortex-M3 MCU', footprint: 'LQFP-48', location: 'Cabinet A - Bin 01', customerCode: 'MCU-001', minStock: 5, unitPrice: 3.20, datasheetUrl: 'https://www.st.com/resource/en/datasheet/stm32f103c8.pdf', supplierPartNo: '497-6063-ND', supplier: 'DigiKey' },
  { mpn: 'ESP32-WROOM-32E', quantity: 15, componentType: 'IC', value: 'Wi-Fi + BT SoC Module', footprint: 'SMD-38', location: 'Cabinet A - Bin 02', customerCode: 'MOD-002', minStock: 5, unitPrice: 2.85, datasheetUrl: 'https://www.espressif.com/sites/default/files/documentation/esp32-wroom-32e_esp32-wroom-32ue_datasheet_en.pdf', supplierPartNo: '1965-ESP32-WROOM-32E-ND', supplier: 'DigiKey' },
  { mpn: 'AMS1117-3.3', quantity: 45, componentType: 'IC', value: '3.3V 1A LDO Regulator', footprint: 'SOT-223', location: 'Cabinet A - Bin 04', customerCode: 'REG-003', minStock: 10, unitPrice: 0.25, datasheetUrl: '', supplierPartNo: 'AMS1117-3.3CT', supplier: 'LCSC' },
  { mpn: 'RC0603FR-0710KL', quantity: 250, componentType: 'Resistor', value: '10k 1% 100mW', footprint: '0603', location: 'Rack R - Drawer 01', customerCode: 'RES-10K', minStock: 100, unitPrice: 0.01, datasheetUrl: '', supplierPartNo: '311-10.0KHRTR-ND', supplier: 'DigiKey' },
  { mpn: 'CL10B104KB8NNNC', quantity: 320, componentType: 'Capacitor', value: '100nF 50V X7R', footprint: '0603', location: 'Rack C - Drawer 01', customerCode: 'CAP-100N', minStock: 100, unitPrice: 0.015, datasheetUrl: '', supplierPartNo: '1276-1005-1-ND', supplier: 'DigiKey' },
  { mpn: '1N4148W-7-F', quantity: 110, componentType: 'Diode', value: '100V 300mA Fast Switching', footprint: 'SOD-123', location: 'Cabinet D - Bin 03', customerCode: 'DIO-4148', minStock: 25, unitPrice: 0.04, datasheetUrl: 'https://www.diodes.com/assets/Datasheets/ds30104.pdf', supplierPartNo: '1N4148W-7-FDICT-ND', supplier: 'Mouser' },
  { mpn: 'AO3400A', quantity: 60, componentType: 'MOSFET', value: '30V 5.7A N-Channel', footprint: 'SOT-23', location: 'Cabinet B - Bin 02', customerCode: 'MOS-002', minStock: 15, unitPrice: 0.08, datasheetUrl: '', supplierPartNo: 'AO3400A', supplier: 'LCSC' }
];

/**
 * Normalizes a header string for fuzzy matching across CAD/EDA exports.
 *
 * @param {*} str Raw header value.
 * @returns {string} Lowercase alphanumeric string.
 */
function normalizeHeader(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Safely extracts a primitive scalar value from an ExcelJS cell value
 * (handles rich text, hyperlinks, formula cached results, and dates).
 *
 * @param {*} val Raw `cell.value` from ExcelJS.
 * @returns {string | number | boolean} Safe scalar value.
 */
function unwrapCellValue(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) {
      return val.richText.map((part) => (part && part.text ? String(part.text) : '')).join('');
    }
    if (val.result !== undefined && val.result !== null) {
      return unwrapCellValue(val.result);
    }
    if (val.text !== undefined && val.text !== null) {
      return String(val.text);
    }
    if (val.hyperlink !== undefined && val.hyperlink !== null) {
      return String(val.hyperlink);
    }
  }
  return '';
}

/**
 * Neutralizes potential CSV formula injection (DDE/macro execution) on string
 * cells that start with spreadsheet formula trigger characters.
 *
 * @param {*} value Cell value to write.
 * @param {boolean} isCsv True when exporting to CSV format.
 * @returns {*} Original value or single-quote-prefixed string.
 */
function sanitizeExportCell(value, isCsv) {
  if (!isCsv || typeof value !== 'string') return value;
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Loads the first worksheet of an `.xlsx` or `.csv` file into a 2D array of
 * unwrapped scalar values.
 *
 * @param {string} filePath Absolute path to the spreadsheet file.
 * @returns {Promise<{ ok: boolean, rows?: Array<Array>, error?: string }>}
 */
async function readFirstSheetRows(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.xls') {
    return {
      ok: false,
      error:
        'Legacy binary .xls files are not supported for security reasons.\n\n' +
        'Please save or export your file as Excel (.xlsx) or CSV (.csv) and try again.'
    };
  }

  const workbook = new ExcelJS.Workbook();
  if (ext === '.csv') {
    await workbook.csv.readFile(filePath);
  } else if (ext === '.xlsx') {
    await workbook.xlsx.readFile(filePath);
  } else {
    return {
      ok: false,
      error: `Unsupported spreadsheet format "${ext || 'unknown'}". Please use .xlsx or .csv.`
    };
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) {
    return { ok: false, error: 'The selected spreadsheet file contains no sheets.' };
  }

  const rawRows = [];
  const maxCols = Math.max(1, sheet.columnCount || 0);
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const colCount = Math.max(maxCols, row.cellCount || 0);
    const out = [];
    for (let c = 1; c <= colCount; c++) {
      out.push(unwrapCellValue(row.getCell(c).value));
    }
    rawRows.push(out);
  });

  return { ok: true, rows: rawRows };
}

/**
 * Writes a 2D array of rows to an `.xlsx` or `.csv` file with optional Excel
 * column widths.
 *
 * @param {string} filePath Target output path.
 * @param {string} sheetName Worksheet tab name (for `.xlsx`).
 * @param {Array<Array>} data Rows including header row at index 0.
 * @param {Array<number>} [colWidths=[]] Optional column character widths.
 * @returns {Promise<{ ok: boolean, path: string }>}
 */
async function writeWorkbook(filePath, sheetName, data, colWidths = []) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const isCsv = ext === '.csv';

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);

  for (const row of data) {
    sheet.addRow(row.map((cell) => sanitizeExportCell(cell, isCsv)));
  }

  if (!isCsv && Array.isArray(colWidths) && colWidths.length > 0) {
    colWidths.forEach((wch, idx) => {
      sheet.getColumn(idx + 1).width = wch;
    });
  }

  if (isCsv) {
    await workbook.csv.writeFile(filePath);
  } else {
    await workbook.xlsx.writeFile(filePath);
  }

  return { ok: true, path: filePath };
}

/**
 * Determines column indices from the header row for inventory import.
 *
 * @param {Array} headers First row values.
 * @returns {Object<string, number>} Map of logical field names to column indices (-1 if absent).
 */
function resolveInventoryColumns(headers) {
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
    supplier: -1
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
    } else if (mapping.supplier === -1 && (h === 'supplier' || h === 'vendor' || h === 'distributor' || h === 'source' || h === 'distributorname' || h === 'lcsc' || h === 'digikey' || h === 'mouser')) {
      mapping.supplier = i;
    }
  }

  return mapping;
}

/**
 * Reads an Excel (`.xlsx`) or CSV file and extracts inventory components.
 *
 * @param {string} filePath Absolute path to the source spreadsheet.
 * @returns {Promise<{ ok: boolean, list?: Array, baseName?: string, error?: string }>}
 */
async function readInventorySpreadsheet(filePath) {
  try {
    const loaded = await readFirstSheetRows(filePath);
    if (!loaded.ok) return loaded;

    const rawRows = loaded.rows || [];
    if (rawRows.length < 2) {
      return { ok: false, error: 'The selected file is empty or missing a data header row.' };
    }

    const headers = rawRows[0];
    const mapping = resolveInventoryColumns(headers);

    if (mapping.mpn === -1) {
      return {
        ok: false,
        error:
          "Could not find a 'Manufacturer Part Number' (or 'MPN' / 'Part Number') column.\n\n" +
          'Please verify that the first row of your Excel or CSV file includes standard column headers.'
      };
    }

    const components = [];
    for (let r = 1; r < rawRows.length; r++) {
      const row = rawRows[r];
      if (!row || !row.length) continue;

      const mpn = String(row[mapping.mpn] || '').trim();
      if (!mpn) continue;

      let qty = 0;
      if (mapping.quantity !== -1 && row[mapping.quantity] !== undefined) {
        const parsedQty = parseInt(row[mapping.quantity], 10);
        if (Number.isFinite(parsedQty) && parsedQty >= 0) {
          qty = parsedQty;
        }
      }

      const type = mapping.type !== -1 ? String(row[mapping.type] || '').trim() : '';
      const value = mapping.value !== -1 ? String(row[mapping.value] || '').trim() : '';
      const footprint = mapping.footprint !== -1 ? String(row[mapping.footprint] || '').trim() : '';
      const location = mapping.location !== -1 ? String(row[mapping.location] || '').trim() : '';
      const customerCode = mapping.customerCode !== -1 ? String(row[mapping.customerCode] || '').trim() : '';

      let minStock = 10;
      if (mapping.minStock !== -1 && row[mapping.minStock] !== undefined) {
        const parsedMin = parseInt(row[mapping.minStock], 10);
        if (Number.isFinite(parsedMin) && parsedMin >= 0) {
          minStock = parsedMin;
        }
      }

      let unitPrice = 0.0;
      if (mapping.unitPrice !== -1 && row[mapping.unitPrice] !== undefined) {
        const parsedPrice = parseFloat(String(row[mapping.unitPrice]).replace(/[^0-9.-]/g, ''));
        if (Number.isFinite(parsedPrice) && parsedPrice >= 0) {
          unitPrice = parsedPrice;
        }
      }

      const datasheetUrl = mapping.datasheetUrl !== -1 ? String(row[mapping.datasheetUrl] || '').trim() : '';
      const supplierPartNo = mapping.supplierPartNo !== -1 ? String(row[mapping.supplierPartNo] || '').trim() : '';
      let supplier = mapping.supplier !== -1 ? String(row[mapping.supplier] || '').trim() : '';

      // Auto-detect supplier from supplierPartNo format if omitted
      if (!supplier && supplierPartNo) {
        const cleanSpn = supplierPartNo.trim().toUpperCase();
        if (/^C\d{4,10}$/i.test(cleanSpn)) {
          supplier = 'LCSC';
        } else if (cleanSpn.endsWith('-ND') || cleanSpn.includes('DIGIKEY') || cleanSpn.includes('DIGI-KEY')) {
          supplier = 'DigiKey';
        } else if (/^\d{3}-/i.test(cleanSpn) || cleanSpn.includes('MOUSER')) {
          supplier = 'Mouser';
        }
      }

      components.push({
        mpn,
        quantity: qty,
        type: type || 'Other',
        componentType: type || 'Other',
        value,
        footprint,
        location,
        customerCode,
        minStock,
        unitPrice,
        datasheetUrl,
        supplierPartNo,
        supplier
      });
    }

    return {
      ok: true,
      list: components,
      baseName: path.basename(filePath, path.extname(filePath))
    };
  } catch (err) {
    return { ok: false, error: `Failed to read file: ${err.message}` };
  }
}

/**
 * Writes components to an Excel (`.xlsx`) or CSV file.
 *
 * @param {string} filePath Target file path.
 * @param {Array} [components=[]] Inventory records to export.
 * @returns {Promise<{ ok: boolean, path?: string, error?: string }>}
 */
async function writeInventorySpreadsheet(filePath, components = []) {
  try {
    const data = [
      [
        'Manufacturer Part Number',
        'Quantity',
        'Component Type',
        'Value',
        'Footprint',
        'Lab Location',
        'Customer Code',
        'Min Stock Alert',
        'Unit Price ($)',
        'Datasheet URL',
        'Supplier Part Number',
        'Supplier'
      ]
    ];

    for (const c of components) {
      data.push([
        c.mpn || '',
        Number(c.quantity) || 0,
        c.componentType || c.type || '',
        c.value || '',
        c.footprint || '',
        c.location || '',
        c.customerCode || '',
        c.minStock !== undefined && c.minStock !== null ? Number(c.minStock) : 10,
        c.unitPrice !== undefined && c.unitPrice !== null ? Number(c.unitPrice) : 0.0,
        c.datasheetUrl || '',
        c.supplierPartNo || c.supplierPn || '',
        c.supplier || ''
      ]);
    }

    const colWidths = [26, 12, 18, 22, 16, 24, 18, 16, 14, 32, 24, 16];
    return await writeWorkbook(filePath, 'Lab Inventory', data, colWidths);
  } catch (err) {
    return { ok: false, error: `Failed to write file: ${err.message}` };
  }
}

/**
 * Generates and saves a clean starter template (`.xlsx` or `.csv`).
 *
 * @param {string} filePath Target file path.
 * @returns {Promise<{ ok: boolean, path?: string, error?: string }>}
 */
async function writeTemplateSpreadsheet(filePath) {
  return writeInventorySpreadsheet(filePath, TEMPLATE_SAMPLE_ROWS);
}

/**
 * Reads a BOM file (Excel `.xlsx` or CSV) and extracts required parts,
 * automatically merging duplicate MPN rows by summing quantities.
 *
 * @param {string} filePath Absolute path to the BOM file.
 * @returns {Promise<{ ok: boolean, list?: Array, baseName?: string, error?: string }>}
 */
async function readBomSpreadsheet(filePath) {
  try {
    const loaded = await readFirstSheetRows(filePath);
    if (!loaded.ok) return loaded;

    const rawRows = loaded.rows || [];
    if (rawRows.length < 2) {
      return { ok: false, error: 'The selected BOM file is empty or missing headers.' };
    }

    const headers = rawRows[0];
    let mpnCol = -1;
    let qtyCol = -1;
    let typeCol = -1;
    let valCol = -1;
    let pkgCol = -1;
    let desCol = -1;

    for (let i = 0; i < headers.length; i++) {
      const h = normalizeHeader(headers[i]);
      if (!h) continue;

      if (mpnCol === -1 && (h === 'mpn' || h.includes('partnumber') || h.includes('mfgpart') || h === 'partno' || h === 'part')) {
        mpnCol = i;
      } else if (qtyCol === -1 && (h === 'quantity' || h === 'qty' || h.includes('qtyperboard') || h === 'count')) {
        qtyCol = i;
      } else if (typeCol === -1 && (h === 'type' || h.includes('componenttype') || h === 'category' || h === 'description')) {
        typeCol = i;
      } else if (valCol === -1 && (h === 'value' || h.includes('componentvalue') || h === 'comment')) {
        valCol = i;
      } else if (pkgCol === -1 && (h === 'footprint' || h === 'package' || h === 'pkg' || h === 'case')) {
        pkgCol = i;
      } else if (desCol === -1 && (h === 'designator' || h === 'refdes' || h === 'reference' || h.includes('customercode'))) {
        desCol = i;
      }
    }

    if (mpnCol === -1) {
      return {
        ok: false,
        error: "BOM file must include a 'Manufacturer Part Number' (or 'MPN' / 'Part Number') column."
      };
    }

    const bomList = [];
    for (let r = 1; r < rawRows.length; r++) {
      const row = rawRows[r];
      if (!row || !row.length) continue;

      const mpn = String(row[mpnCol] || '').trim();
      if (!mpn) continue;

      let qty = 1;
      if (qtyCol !== -1 && row[qtyCol] !== undefined) {
        const parsedQty = parseInt(row[qtyCol], 10);
        if (Number.isFinite(parsedQty) && parsedQty > 0) {
          qty = parsedQty;
        }
      }

      const type = typeCol !== -1 ? String(row[typeCol] || '').trim() : '';
      const value = valCol !== -1 ? String(row[valCol] || '').trim() : '';
      const footprint = pkgCol !== -1 ? String(row[pkgCol] || '').trim() : '';
      const designator = desCol !== -1 ? String(row[desCol] || '').trim() : '';

      // Merge duplicate MPNs automatically (sum quantities, concatenate designators)
      let merged = false;
      for (const existing of bomList) {
        if (existing.mpn.toLowerCase() === mpn.toLowerCase()) {
          existing.quantity += qty;
          if (designator) {
            if (!existing.customerCode) {
              existing.customerCode = designator;
            } else if (!existing.customerCode.includes(designator)) {
              existing.customerCode += ', ' + designator;
            }
          }
          merged = true;
          break;
        }
      }

      if (!merged) {
        bomList.push({
          mpn,
          quantity: qty,
          type: type || 'Component',
          componentType: type || 'Component',
          value,
          footprint,
          location: '',
          customerCode: designator
        });
      }
    }

    return {
      ok: true,
      list: bomList,
      baseName: path.basename(filePath, path.extname(filePath))
    };
  } catch (err) {
    return { ok: false, error: `Failed to read BOM file: ${err.message}` };
  }
}

/**
 * Exports a full BOM Availability & Shortage Report to Excel (`.xlsx`) or CSV.
 *
 * @param {string} filePath Target output path.
 * @param {string} boardName Project or PCB name.
 * @param {number} boardsCount Number of boards to build.
 * @param {Array} [analysisItems=[]] Computed BOM analysis rows.
 * @returns {Promise<{ ok: boolean, path?: string, error?: string }>}
 */
async function writeBomReportSpreadsheet(filePath, boardName, boardsCount, analysisItems = []) {
  try {
    const headers = [
      'Board Name',
      'Boards Count',
      'Manufacturer Part Number',
      'Component Type',
      'Value',
      'Footprint',
      'Designator / Reference',
      'Qty / Board',
      'Total Required',
      'Available in Lab',
      'Shortage',
      'Lab Location',
      'Availability Status'
    ];

    const data = [headers];
    const effectiveBoard = (boardName || '').trim() || 'Untitled_Board';

    for (const item of analysisItems) {
      const bc = item.bomComponent || {};
      data.push([
        effectiveBoard,
        Number(boardsCount) || 1,
        bc.mpn || '',
        bc.type || bc.componentType || '',
        bc.value || '',
        bc.footprint || '',
        bc.customerCode || '',
        Number(bc.quantity) || 1,
        Number(item.totalRequired) || 0,
        Number(item.availableInLab) || 0,
        Number(item.shortage) || 0,
        item.labLocation || 'Not in Lab',
        item.statusText || ''
      ]);
    }

    const colWidths = [22, 14, 26, 18, 20, 16, 22, 12, 14, 16, 12, 22, 18];
    return await writeWorkbook(filePath, 'BOM Availability Report', data, colWidths);
  } catch (err) {
    return { ok: false, error: `Failed to write BOM report: ${err.message}` };
  }
}

/**
 * Writes an Assembly Component Pick / Kitting List to Excel (`.xlsx`) or CSV.
 *
 * @param {string} filePath Target file path (`.xlsx` or `.csv`).
 * @param {string} boardName Name of the PCB assembly/project.
 * @param {number} boardsCount Number of boards to assemble.
 * @param {Array} [analysisItems=[]] Calculated BOM analysis items.
 * @returns {Promise<{ ok: boolean, path?: string, error?: string }>}
 */
async function writeAssemblyPickListSpreadsheet(filePath, boardName, boardsCount, analysisItems = []) {
  try {
    const effectiveBoard = (boardName || '').trim() || 'Assembly_Project';
    const effectiveCount = Math.max(1, Number(boardsCount) || 1);

    const headers = [
      'Item #',
      'Board Name',
      'Boards to Build',
      'Manufacturer Part Number (MPN)',
      'Component Type',
      'Value / Rating',
      'Package / Footprint',
      'Reference Designators',
      'Qty / Board',
      'Total Required Qty',
      'Lab Location',
      'Stock Status',
      'Picked / Verified'
    ];

    const data = [headers];

    let itemNumber = 1;
    for (const item of analysisItems) {
      const bc = item.bomComponent || {};
      const qtyPerBoard = Number(bc.quantity) || 1;
      const totalRequired = Number(item.totalRequired) || (qtyPerBoard * effectiveCount);

      data.push([
        itemNumber++,
        effectiveBoard,
        effectiveCount,
        bc.mpn || '',
        bc.type || bc.componentType || '',
        bc.value || '',
        bc.footprint || '',
        bc.customerCode || '',
        qtyPerBoard,
        totalRequired,
        item.labLocation || 'Not in Lab',
        item.statusText || (item.shortage > 0 ? `SHORTAGE (${item.shortage} missing)` : 'READY IN STOCK'),
        ''
      ]);
    }

    const colWidths = [8, 22, 14, 28, 18, 20, 18, 26, 12, 18, 20, 22, 16];
    return await writeWorkbook(filePath, 'Assembly Pick List', data, colWidths);
  } catch (err) {
    return { ok: false, error: `Failed to write assembly pick list: ${err.message}` };
  }
}

module.exports = {
  readInventorySpreadsheet,
  writeInventorySpreadsheet,
  writeTemplateSpreadsheet,
  readBomSpreadsheet,
  writeBomReportSpreadsheet,
  writeAssemblyPickListSpreadsheet
};
