import {
  BomAnalysisRow,
  BomItem,
  InventoryComponent,
} from '../types/models';

export const LOW_STOCK_THRESHOLD = 10;

export function normalizeString(str: unknown): string {
  return String(str || '')
    .trim()
    .replace(/[\s\n\t]+/g, '')
    .toUpperCase();
}

export function detectSupplierFromPn(pn: string): string {
  if (!pn) return '';
  const clean = String(pn).trim().toUpperCase();
  if (/^C\d{4,10}$/i.test(clean)) return 'LCSC';
  if (clean.endsWith('-ND') || clean.endsWith('ND') || clean.includes('DIGIKEY') || clean.includes('DIGI-KEY')) {
    return 'DigiKey';
  }
  if (/^\d{3}-/i.test(clean) || clean.includes('MOUSER')) {
    return 'Mouser';
  }
  return '';
}

export function createComponent(partial: Partial<InventoryComponent> = {}): InventoryComponent {
  const q = Number.isFinite(Number(partial.quantity)) ? Math.max(0, parseInt(String(partial.quantity), 10)) : 0;
  const ms = Number.isFinite(Number(partial.minStock)) ? Math.max(0, parseInt(String(partial.minStock), 10)) : 10;
  const up = Number.isFinite(Number(partial.unitPrice)) ? Math.max(0, parseFloat(String(partial.unitPrice))) : 0.0;
  const spn = String(partial.supplierPartNo || '').trim();
  let supp = String(partial.supplier || '').trim();
  if (!supp && spn) {
    supp = detectSupplierFromPn(spn);
  }
  const typeVal = String(partial.type || partial.componentType || '').trim();
  return {
    id: partial.id,
    mpn: String(partial.mpn || '').trim(),
    quantity: q,
    type: typeVal,
    componentType: typeVal,
    value: String(partial.value || '').trim(),
    footprint: String(partial.footprint || '').trim(),
    location: String(partial.location || '').trim(),
    customerCode: String(partial.customerCode || '').trim(),
    minStock: ms,
    unitPrice: up,
    datasheetUrl: String(partial.datasheetUrl || '').trim(),
    supplierPartNo: spn,
    supplier: supp,
  };
}

export function searchComponentByMPN(list: InventoryComponent[], mpn: string): number {
  const target = normalizeString(mpn);
  if (!target) return -1;
  for (let i = 0; i < list.length; i++) {
    if (normalizeString(list[i].mpn) === target) {
      return i;
    }
  }
  return -1;
}

export function matchesComponentFilter(
  comp: InventoryComponent,
  filterText: string,
  typeFilter: string,
  stockFilter: string,
  supplierFilter: string
): boolean {
  const normalizedQuery = normalizeString(filterText);
  const checkType = Boolean(typeFilter) && typeFilter.toLowerCase() !== 'all types';
  const checkStock = Boolean(stockFilter) && stockFilter.toLowerCase() !== 'all stock';
  const checkSupplier = Boolean(supplierFilter) && supplierFilter.toLowerCase() !== 'all suppliers';

  let textMatched = !normalizedQuery;
  if (!textMatched) {
    const fields = [
      comp.mpn,
      String(comp.quantity),
      comp.type,
      comp.value,
      comp.footprint,
      comp.location,
      comp.customerCode,
      comp.supplierPartNo || '',
      comp.supplier || '',
    ];
    textMatched = fields.some((f) => normalizeString(f).includes(normalizedQuery));
  }

  let typeMatched = true;
  if (checkType) {
    typeMatched = (comp.type || '').trim().toLowerCase() === typeFilter.trim().toLowerCase();
  }

  let stockMatched = true;
  if (checkStock) {
    const qty = comp.quantity;
    const threshold = comp.minStock !== undefined ? comp.minStock : 10;
    const sf = stockFilter.toLowerCase();
    if (sf.includes('out of stock')) {
      stockMatched = qty <= 0;
    } else if (sf.includes('low stock')) {
      stockMatched = qty > 0 && qty <= threshold;
    } else if (sf.includes('in stock')) {
      stockMatched = qty > 0;
    } else if (sf.includes('healthy')) {
      stockMatched = qty > threshold;
    }
  }

  let supplierMatched = true;
  if (checkSupplier) {
    const sFilter = supplierFilter.trim().toLowerCase();
    const compSupp = (comp.supplier || '').trim().toLowerCase();
    if (sFilter === 'other') {
      supplierMatched =
        !compSupp ||
        (compSupp !== 'digikey' &&
          compSupp !== 'digi-key' &&
          compSupp !== 'mouser' &&
          compSupp !== 'lcsc');
    } else {
      supplierMatched = compSupp === sFilter || (sFilter === 'digikey' && compSupp === 'digi-key');
    }
  }

  return textMatched && typeMatched && stockMatched && supplierMatched;
}

export function computeBomAnalysis(
  bomItems: BomItem[],
  inventoryList: InventoryComponent[],
  boardsCountRaw: number
): {
  analysis: BomAnalysisRow[];
  readyLines: number;
  shortageLines: number;
  maxBuildableBoards: number;
} {
  const boardsCount = Math.max(1, Math.floor(boardsCountRaw || 1));
  const analysis: BomAnalysisRow[] = [];
  let readyLines = 0;
  let shortageLines = 0;
  let maxBuildableBoards = bomItems.length === 0 ? 0 : Number.MAX_SAFE_INTEGER;

  for (const bomComp of bomItems) {
    const compCopy: BomItem = { ...bomComp };
    const qtyPerBoard = Math.max(1, Number(compCopy.quantity) || 1);
    const totalRequired = qtyPerBoard * boardsCount;

    const invIdx = searchComponentByMPN(inventoryList, compCopy.mpn);
    let availableInLab = 0;
    let labLocation = '';
    let shortage = 0;
    let statusText: BomAnalysisRow['statusText'] = 'MISSING IN LAB';

    if (invIdx !== -1) {
      const invComp = inventoryList[invIdx];
      availableInLab = invComp.quantity;
      labLocation = invComp.location;

      if (!compCopy.type) compCopy.type = invComp.type;
      if (!compCopy.value) compCopy.value = invComp.value;
      if (!compCopy.footprint) compCopy.footprint = invComp.footprint;

      const possibleBoardsForPart = Math.floor(availableInLab / qtyPerBoard);
      maxBuildableBoards = Math.min(maxBuildableBoards, possibleBoardsForPart);

      if (availableInLab >= totalRequired) {
        shortage = 0;
        statusText = 'READY';
        readyLines++;
      } else {
        shortage = totalRequired - availableInLab;
        statusText = availableInLab > 0 ? 'SHORTAGE' : 'OUT OF STOCK';
        shortageLines++;
      }
    } else {
      availableInLab = 0;
      shortage = totalRequired;
      labLocation = 'Not in Lab';
      statusText = 'MISSING IN LAB';
      maxBuildableBoards = 0;
      shortageLines++;
    }

    analysis.push({
      bomComponent: compCopy,
      totalRequired,
      availableInLab,
      shortage,
      labLocation,
      statusText,
    });
  }

  if (maxBuildableBoards === Number.MAX_SAFE_INTEGER) {
    maxBuildableBoards = 0;
  }

  return { analysis, readyLines, shortageLines, maxBuildableBoards };
}

export function diffComponent(oldComp: InventoryComponent | null, newComp: InventoryComponent): string {
  if (!oldComp) {
    return `Created part: Qty ${newComp.quantity || 0}, Loc: ${newComp.location || 'N/A'}, Type: ${newComp.type || 'N/A'}`;
  }
  const changes: string[] = [];
  if (oldComp.quantity !== newComp.quantity) {
    const diff = newComp.quantity - oldComp.quantity;
    const sign = diff > 0 ? `+${diff}` : `${diff}`;
    changes.push(`Qty: ${oldComp.quantity} -> ${newComp.quantity} (${sign})`);
  }
  if (oldComp.location !== newComp.location) {
    changes.push(`Loc: '${oldComp.location || 'N/A'}' -> '${newComp.location || 'N/A'}'`);
  }
  if (oldComp.value !== newComp.value) {
    changes.push(`Value: '${oldComp.value || 'N/A'}' -> '${newComp.value || 'N/A'}'`);
  }
  if (oldComp.footprint !== newComp.footprint) {
    changes.push(`Footprint: '${oldComp.footprint || 'N/A'}' -> '${newComp.footprint || 'N/A'}'`);
  }
  if (oldComp.type !== newComp.type) {
    changes.push(`Type: '${oldComp.type || 'N/A'}' -> '${newComp.type || 'N/A'}'`);
  }
  if (oldComp.customerCode !== newComp.customerCode) {
    changes.push(`Code: '${oldComp.customerCode || 'N/A'}' -> '${newComp.customerCode || 'N/A'}'`);
  }
  if (oldComp.supplier !== newComp.supplier) {
    changes.push(`Supplier: '${oldComp.supplier || 'N/A'}' -> '${newComp.supplier || 'N/A'}'`);
  }
  return changes.length > 0 ? changes.join(' | ') : 'Updated component metadata';
}

export function formatAuditDate(dateStr?: string | null): string {
  if (!dateStr) return '—';
  try {
    const s = String(dateStr).trim();
    const d = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2})?$/.test(s)
      ? new Date(s.replace(' ', 'T'))
      : new Date(s);
    if (isNaN(d.getTime())) return s;
    return d.toLocaleString();
  } catch {
    return String(dateStr);
  }
}

export function getLocalSqlTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}
