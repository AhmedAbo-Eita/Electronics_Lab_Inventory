export type ThemePreference = 'system' | 'dark' | 'light';

export type ComponentTypeOption =
  | 'IC'
  | 'MOSFET'
  | 'Transistor'
  | 'Connector'
  | 'Resistor'
  | 'Capacitor'
  | 'Inductor'
  | 'Diode'
  | 'Other'
  | string;

export type SupplierOption = '' | 'DigiKey' | 'Mouser' | 'LCSC' | string;

export interface InventoryComponent {
  id?: number;
  mpn: string;
  quantity: number;
  type: ComponentTypeOption;
  componentType?: ComponentTypeOption;
  value: string;
  footprint: string;
  location: string;
  customerCode: string;
  minStock: number;
  unitPrice: number;
  datasheetUrl: string;
  supplierPartNo: string;
  supplier: SupplierOption;
  updatedAt?: string;
}

export interface UserAccount {
  id?: number;
  username: string;
  email: string;
  passwordHash?: string;
  role: 'admin' | 'user' | string;
  canDeleteAll: boolean;
  canModifyInventory: boolean;
  canManageDatabase: boolean;
  lastLogin?: string | null;
  lastFailedLogin?: string | null;
  createdAt?: string | null;
}

export interface AuditLogEntry {
  id?: number;
  username: string;
  actionType: string;
  mpn: string;
  changeDetails: string;
  changedAt: string;
}

export interface BomItem {
  id?: number;
  mpn: string;
  quantity: number;
  type: string;
  componentType?: string;
  value: string;
  footprint: string;
  customerCode: string;
}

export type BomRowStatus = 'READY' | 'SHORTAGE' | 'OUT OF STOCK' | 'MISSING IN LAB';

export interface BomAnalysisRow {
  bomComponent: BomItem;
  totalRequired: number;
  availableInLab: number;
  shortage: number;
  labLocation: string;
  statusText: BomRowStatus;
}

export interface SavedBomProject {
  id?: number;
  name: string;
  boardsCount: number;
  itemsCount: number;
  createdBy: string;
  createdAt?: string;
  updatedAt?: string;
  items: BomItem[];
}

export interface MySqlSyncConfig {
  enabled: boolean;
  bridgeUrl: string;
  /** Secret Bearer pairing token configured in the Desktop or Standalone Sync Bridge. */
  bridgeToken: string;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  lastSyncTime?: string;
}

export type ScannerModePreference = 'hybrid' | 'offline' | 'ai';

export interface AppPreferences {
  theme: ThemePreference;
  autoLogin: boolean;
  autoLoginUsername: string;
  geminiApiKey: string;
  scannerMode: ScannerModePreference;
}

export type ScanTransactionMode = 'in' | 'out';

export interface ScannedComponentResult {
  mpn: string;
  quantity: number;
  componentType: ComponentTypeOption;
  value: string;
  footprint: string;
  supplier: SupplierOption;
  supplierPartNo: string;
  customerCode: string;
  unitPrice?: number;
  sourceEngine: 'barcode-ecia' | 'barcode-lcsc' | 'barcode-url' | 'barcode-raw' | 'offline-text' | 'gemini-ai';
  confidence: 'high' | 'medium' | 'low';
  rawPayload: string;
  notes?: string;
}

export interface DuplicateImportItem {
  existingIndex: number;
  existing: InventoryComponent;
  incoming: InventoryComponent;
}
