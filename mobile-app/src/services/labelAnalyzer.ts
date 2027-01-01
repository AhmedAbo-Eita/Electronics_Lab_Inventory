import { ScannedComponentResult } from '../types/models';
import { detectSupplierFromPn } from '../utils/componentHelpers';
import { getBridgeAuthHeaders, normalizeBridgeUrl } from './syncService';

const KNOWN_FOOTPRINTS = [
  'LQFP-48', 'LQFP-64', 'LQFP-100', 'TQFP-32', 'TSSOP-8', 'TSSOP-16', 'TSSOP-20',
  'SOT-223', 'SOT-23-6', 'SOT-23-5', 'SOT-23', 'SOT-89', 'SOT-323', 'SOD-123', 'SOD-323',
  'SOIC-8', 'SOIC-14', 'SOIC-16', 'SOP-8', 'SOP-16', 'MSOP-8', 'SSOP-16',
  'QFN-16', 'QFN-20', 'QFN-24', 'QFN-32', 'QFN-48', 'DFN-10', 'DFN-8',
  'TO-220', 'TO-247', 'TO-252', 'DPAK', 'D2PAK', 'SMD-38', 'TH-2P',
  '0201', '0402', '0603', '0805', '1206', '1210', '2512', 'SMA', 'SMB', 'SMC',
];

export function inferComponentType(text: string, mpn: string): string {
  const combined = `${text} ${mpn}`.toUpperCase();
  if (/\bRES(ISTOR)?\b|\bOHM\b|\bRC\d{4}|\bERJ|\bCRCW|\b0603.*\d+[KMR]\b/.test(combined)) return 'Resistor';
  if (/\bCAP(ACITOR)?\b|\bMLCC\b|\bX7R\b|\bX5R\b|\bC0G\b|\bNP0\b|\bCL\d{2}[A-Z]\d+|\bGRM\d+|\b\d+(?:\.\d+)?\s*[PNUµ]F\b/.test(combined)) return 'Capacitor';
  if (/\bIND(UCTOR)?\b|\bCHOKE\b|\bFERRITE\b|\bSRN\d+|\b\d+(?:\.\d+)?\s*[NUµM]H\b/.test(combined)) return 'Inductor';
  if (/\bMOSFET\b|\bN-CH\b|\bP-CH\b|\bAO34\d+|\bIRFZ?\d+|\bSI23\d+/.test(combined)) return 'MOSFET';
  if (/\bDIODE\b|\bSCHOTTKY\b|\bZENER\b|\b1N4\d+|\bSS\d{2}\b|\bBAT54|\bBAV\d+/.test(combined)) return 'Diode';
  if (/\bTRANSISTOR\b|\bNPN\b|\bPNP\b|\bBJT\b|\b2N2222|\bBC547|\bMMBT\d+/.test(combined)) return 'Transistor';
  if (/\bCONN(ECTOR)?\b|\bHEADER\b|\bJST\b|\bUSB-C\b|\bB\d+B-XH|\bSOCKET\b/.test(combined)) return 'Connector';
  if (/\bMCU\b|\bIC\b|\bLDO\b|\bOP-?AMP\b|\bUART\b|\bSTM32|\bESP32|\bAMS1117|\bLM358|\bCH340|\bATMEGA/.test(combined)) return 'IC';
  return 'IC';
}

function extractFootprint(text: string): string {
  const upper = text.toUpperCase();
  for (const fp of KNOWN_FOOTPRINTS) {
    const escaped = fp.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
    if (new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`, 'i').test(upper)) {
      return fp;
    }
  }
  return '';
}

function extractValue(text: string): string {
  const capMatch = text.match(/\b(\d+(?:\.\d+)?\s*(?:pF|nF|uF|µF|mF)(?:\s+\d+(?:\.\d+)?V)?)\b/i);
  if (capMatch) return capMatch[1].replace(/\s+/g, ' ').trim();

  const indMatch = text.match(/\b(\d+(?:\.\d+)?\s*(?:nH|uH|µH|mH)(?:\s+\d+(?:\.\d+)?A)?)\b/i);
  if (indMatch) return indMatch[1].replace(/\s+/g, ' ').trim();

  const resMatch = text.match(/\b(\d+(?:\.\d+)?\s*(?:[kKmM]?[ΩohmR]|k|M|R)(?:\s+\d+%)?)\b/);
  if (resMatch && /\d+(?:\.\d+)?(?:k|M|R|ohm|Ω)/i.test(resMatch[1])) {
    return resMatch[1].trim();
  }

  const voltMatch = text.match(/\b(\d+(?:\.\d+)?V(?:\s+\d+(?:\.\d+)?[mM]?A)?)\b/);
  if (voltMatch) return voltMatch[1].trim();

  return '';
}

/**
 * Offline Barcode, DataMatrix, QR & Smart Label Text Parser.
 * Supports:
 *   1. ANSI MH10.8.2 / ECIA 2D DataMatrix & PDF417 (DigiKey, Mouser, TI, Arrow)
 *   2. LCSC / JLCPCB QR JSON/pseudo-JSON ({p:..., pc:C..., pm:..., qty:...})
 *   3. Distributor product URLs (DigiKey, Mouser, LCSC)
 *   4. Multi-line / free-form component bag & reel text
 */
export function parseBarcodeOrLabelText(rawInput: string): ScannedComponentResult {
  const raw = String(rawInput || '').trim();
  if (!raw) {
    return {
      mpn: '',
      quantity: 1,
      componentType: 'IC',
      value: '',
      footprint: '',
      supplier: '',
      supplierPartNo: '',
      customerCode: '',
      sourceEngine: 'offline-text',
      confidence: 'low',
      rawPayload: raw,
    };
  }

  // 1. ANSI MH10.8.2 / ECIA 2D Barcode ([)> + RS \x1e + GS \x1d)
  if (raw.startsWith('[)>') || raw.includes('\x1d') || /\b1P[A-Z0-9]/i.test(raw)) {
    const normalized = raw
      .replace(/[\x1e\x1d\x04]/g, '|')
      .replace(/<RS>|<GS>|<EOT>/gi, '|');
    const tokens = normalized.split('|').map((t) => t.trim()).filter(Boolean);

    let mpn = '';
    let qty = 1;
    let supplierPn = '';
    let customerCode = '';
    let supplier = '';

    for (const tok of tokens) {
      if (/^1P(.+)/i.test(tok)) {
        mpn = tok.slice(2).trim();
      } else if (/^30P(.+)/i.test(tok)) {
        supplierPn = tok.slice(3).trim();
      } else if (/^P(.+)/i.test(tok) && !supplierPn) {
        supplierPn = tok.slice(1).trim();
      } else if (/^Q(\d+)/i.test(tok)) {
        qty = Math.max(1, parseInt(tok.slice(1), 10) || 1);
      } else if (/^1?K(.+)/i.test(tok) && !customerCode) {
        customerCode = tok.replace(/^1?K/i, '').trim();
      } else if (/^V(.+)/i.test(tok)) {
        const v = tok.slice(1).toUpperCase();
        if (v.includes('DIGI')) supplier = 'DigiKey';
        else if (v.includes('MOUSER')) supplier = 'Mouser';
        else if (v.includes('LCSC')) supplier = 'LCSC';
      }
    }

    if (!supplier && supplierPn) supplier = detectSupplierFromPn(supplierPn);
    if (mpn || supplierPn) {
      const finalMpn = mpn || supplierPn;
      return {
        mpn: finalMpn,
        quantity: qty,
        componentType: inferComponentType(raw, finalMpn),
        value: extractValue(raw),
        footprint: extractFootprint(raw),
        supplier,
        supplierPartNo: supplierPn !== finalMpn ? supplierPn : supplierPn,
        customerCode,
        sourceEngine: 'barcode-ecia',
        confidence: 'high',
        rawPayload: raw,
        notes: 'Parsed ECIA / ANSI 2D electronics label',
      };
    }
  }

  // 2. LCSC / JLCPCB QR Format: {p:..., pc:C8734, pm:AMS1117-3.3, qty:100} or JSON
  if ((raw.startsWith('{') && raw.endsWith('}')) || /\bpc\s*[:=]\s*C\d+/i.test(raw)) {
    const kv: Record<string, string> = {};
    try {
      const parsedJson = JSON.parse(raw);
      for (const k of Object.keys(parsedJson)) {
        kv[k.toLowerCase()] = String(parsedJson[k] ?? '').trim();
      }
    } catch {
      const cleaned = raw.replace(/^\{|\}$/g, '');
      for (const pair of cleaned.split(/[,;\n]/)) {
        const idx = pair.search(/[:=]/);
        if (idx > 0) {
          const k = pair.slice(0, idx).replace(/['"\s]/g, '').toLowerCase();
          const v = pair.slice(idx + 1).replace(/^['"\s]+|['"\s]+$/g, '');
          kv[k] = v;
        }
      }
    }

    const mpn = kv.pm || kv.mpn || kv.part || '';
    const spn = kv.pc || kv.spn || '';
    const qty = Math.max(1, parseInt(kv.qty || kv.q || kv.quantity || '1', 10) || 1);
    const code = kv.on || kv.p || kv.code || '';
    if (mpn || spn) {
      const finalMpn = mpn || spn;
      return {
        mpn: finalMpn,
        quantity: qty,
        componentType: inferComponentType(raw, finalMpn),
        value: extractValue(raw),
        footprint: extractFootprint(raw),
        supplier: detectSupplierFromPn(spn) || 'LCSC',
        supplierPartNo: spn,
        customerCode: code,
        sourceEngine: 'barcode-lcsc',
        confidence: 'high',
        rawPayload: raw,
        notes: 'Parsed LCSC / JLCPCB QR code',
      };
    }
  }

  // 3. Supplier URL QR code
  if (/^https?:\/\//i.test(raw)) {
    let supplier = '';
    if (/digikey/i.test(raw)) supplier = 'DigiKey';
    else if (/mouser/i.test(raw)) supplier = 'Mouser';
    else if (/lcsc|jlcpcb/i.test(raw)) supplier = 'LCSC';

    const lcscMatch = raw.match(/\b(C\d{4,10})\b/i);
    const segments = raw.split(/[/?#&=]+/).filter(Boolean);
    const lastPart = segments[segments.length - 1] || '';
    const mpnCandidate = lcscMatch ? lcscMatch[1] : lastPart.slice(0, 60);
    return {
      mpn: mpnCandidate,
      quantity: 1,
      componentType: inferComponentType(raw, mpnCandidate),
      value: extractValue(raw),
      footprint: extractFootprint(raw),
      supplier: supplier || detectSupplierFromPn(mpnCandidate),
      supplierPartNo: lcscMatch ? lcscMatch[1] : '',
      customerCode: '',
      sourceEngine: 'barcode-url',
      confidence: 'medium',
      rawPayload: raw,
      notes: 'Extracted part hint from QR URL',
    };
  }

  // 4. Multi-line Label Text / 1D Barcode
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let mpn = '';
  let qty = 1;
  let supplierPn = '';
  let customerCode = '';
  let supplier = '';

  const mpnLabel = raw.match(/(?:MFR\s*P\/?N|MPN|PART\s*(?:NO|NUMBER|#)|P\/N)\s*[:=#-]?\s*([A-Z0-9][A-Z0-9._\-()/]{2,45})/i);
  if (mpnLabel) mpn = mpnLabel[1].trim();

  const qtyLabel = raw.match(/(?:QTY|QUANTITY|COUNT|PCS|Q)\s*[:=#-]?\s*(\d{1,6})\b/i) || raw.match(/\b(\d{1,5})\s*(?:PCS|EA|UNITS)\b/i);
  if (qtyLabel) qty = Math.max(1, parseInt(qtyLabel[1], 10) || 1);

  const spnLabel = raw.match(/(?:SUPPLIER\s*PN|LCSC\s*(?:PART|#)?|DK\s*P\/?N|MOUSER\s*P\/?N)\s*[:=#-]?\s*([A-Z0-9._\-()/]{3,45})/i);
  if (spnLabel) supplierPn = spnLabel[1].trim();

  const lcscToken = raw.match(/\b(C\d{4,9})\b/);
  if (!supplierPn && lcscToken) {
    supplierPn = lcscToken[1];
    supplier = 'LCSC';
  }

  const dkToken = raw.match(/\b([A-Z0-9-]+-ND)\b/i);
  if (!supplierPn && dkToken) {
    supplierPn = dkToken[1];
    supplier = 'DigiKey';
  }

  const codeLabel = raw.match(/(?:CUST(?:OMER)?\s*CODE|REF(?:DES)?|DESIGNATOR)\s*[:=#-]?\s*([A-Z0-9._\-]{2,30})/i);
  if (codeLabel) customerCode = codeLabel[1].trim();

  if (!mpn) {
    if (lines.length === 1 && !/\s/.test(lines[0])) {
      // Single 1D barcode token
      mpn = lines[0];
    } else {
      const partToken = raw.match(/\b([A-Z]{1,6}[0-9][A-Z0-9._\-/]{2,32})\b/);
      mpn = partToken ? partToken[1] : (lines[0] || raw).slice(0, 60);
    }
  }

  if (!supplier) {
    if (/digikey|digi-key/i.test(raw)) supplier = 'DigiKey';
    else if (/mouser/i.test(raw)) supplier = 'Mouser';
    else if (/lcsc|jlcpcb/i.test(raw)) supplier = 'LCSC';
    else supplier = detectSupplierFromPn(supplierPn || mpn);
  }

  const isSingleBarcode = lines.length === 1 && !/\s/.test(raw);
  return {
    mpn,
    quantity: qty,
    componentType: inferComponentType(raw, mpn),
    value: extractValue(raw),
    footprint: extractFootprint(raw),
    supplier,
    supplierPartNo: supplierPn,
    customerCode,
    sourceEngine: isSingleBarcode ? 'barcode-raw' : 'offline-text',
    confidence: mpnLabel || isSingleBarcode ? 'high' : 'medium',
    rawPayload: raw,
    notes: isSingleBarcode ? 'Scanned 1D/QR barcode' : 'Parsed label text offline',
  };
}

/**
 * Gemini AI Vision Component Label & Package Analyzer.
 * Uses the Gemini Interactions API (`v1beta/interactions`) with `gemini-3.5-flash-lite`
 * (falling back to `gemini-4-hydrogen` or optional Sync Bridge proxy).
 */
export async function analyzeComponentImageWithGemini(params: {
  base64Image: string;
  mimeType?: string;
  apiKey?: string;
  bridgeUrl?: string;
}): Promise<{ ok: boolean; result?: ScannedComponentResult; error?: string }> {
  const cleanKey = String(params.apiKey || '').trim();
  const mimeType = params.mimeType || 'image/jpeg';

  const schema = {
    type: 'object',
    properties: {
      mpn: { type: 'string', description: 'Manufacturer Part Number (MPN), e.g. STM32F103C8T6 or RC0603FR-0710KL' },
      quantity: { type: 'integer', description: 'Quantity printed on the reel/bag/invoice, or 1 if not visible' },
      componentType: { type: 'string', description: 'One of: IC, MOSFET, Transistor, Connector, Resistor, Capacitor, Inductor, Diode, Other' },
      value: { type: 'string', description: 'Electrical value/rating, e.g. 10k, 100nF 50V, 3.3V 1A' },
      footprint: { type: 'string', description: 'Package/footprint, e.g. 0603, SOT-23, LQFP-48, SMA' },
      supplier: { type: 'string', description: 'DigiKey, Mouser, LCSC, or empty string if unknown' },
      supplierPartNo: { type: 'string', description: 'Distributor part number (e.g. C8734 or 497-6063-ND)' },
      customerCode: { type: 'string', description: 'Customer reference or code if printed' },
      notes: { type: 'string', description: 'Short summary of what was read from the image' },
    },
    required: ['mpn', 'quantity', 'componentType'],
  };

  const prompt = [
    'You are an electronics lab inventory vision assistant.',
    'Analyze this photo of a component reel label, anti-static bag, DigiKey/Mouser/LCSC sticker, or IC chip marking.',
    'Extract the exact Manufacturer Part Number (mpn), quantity (default 1 if not visible), componentType (one of IC, MOSFET, Transistor, Connector, Resistor, Capacitor, Inductor, Diode, Other), electrical value/rating, footprint/package, supplier, supplierPartNo, and customerCode.',
  ].join(' ');

  // If no client-side API key, try authenticated Sync Bridge proxy if configured
  if (!cleanKey && params.bridgeUrl) {
    try {
      const url = `${normalizeBridgeUrl(params.bridgeUrl)}/api/ai/analyze-label`;
      const headers = await getBridgeAuthHeaders();
      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ imageBase64: params.base64Image, mimeType }),
      });
      const json = await resp.json();
      if (resp.ok && json.ok && json.data) {
        const d = json.data;
        return {
          ok: true,
          result: {
            mpn: String(d.mpn || '').trim(),
            quantity: Math.max(1, Number(d.quantity) || 1),
            componentType: d.componentType || inferComponentType('', d.mpn || ''),
            value: String(d.value || '').trim(),
            footprint: String(d.footprint || '').trim(),
            supplier: String(d.supplier || detectSupplierFromPn(d.supplierPartNo || '')).trim(),
            supplierPartNo: String(d.supplierPartNo || '').trim(),
            customerCode: String(d.customerCode || '').trim(),
            sourceEngine: 'gemini-ai',
            confidence: 'high',
            rawPayload: d.notes || 'Analyzed via Bridge Gemini Vision',
            notes: d.notes || 'Analyzed with Gemini AI Vision',
          },
        };
      }
      return {
        ok: false,
        error: json.error || 'No Gemini API key configured. Add your Gemini API key in Settings -> Application.',
      };
    } catch {
      return {
        ok: false,
        error: 'No Gemini API key configured. Add your Gemini API key in Settings -> Application.',
      };
    }
  }

  if (!cleanKey) {
    return {
      ok: false,
      error: 'Add your Gemini API key in Settings -> Application to use AI Photo Scan, or use live Barcode/QR & Offline Label Text mode.',
    };
  }

  const modelsToTry = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
  let lastError = 'Gemini AI Vision request failed.';

  for (const model of modelsToTry) {
    try {
      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
          'Api-Revision': '2026-05-20',
        },
        body: JSON.stringify({
          model,
          input: [
            { type: 'text', text: prompt },
            { type: 'image', data: params.base64Image, mime_type: mimeType },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema,
          },
        }),
      });

      const rawJson = await resp.json();
      if (!resp.ok) {
        lastError = rawJson?.error?.message || `HTTP ${resp.status}`;
        continue;
      }

      const steps = Array.isArray(rawJson.steps) ? rawJson.steps : [];
      let textOut = '';
      for (const step of steps) {
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          for (const part of step.content) {
            if (part.type === 'text' && part.text) {
              textOut += part.text;
            }
          }
        }
      }

      const parsed = JSON.parse(textOut || '{}');
      const mpn = String(parsed.mpn || '').trim();
      const spn = String(parsed.supplierPartNo || '').trim();
      const supplier = String(parsed.supplier || detectSupplierFromPn(spn) || '').trim();

      return {
        ok: true,
        result: {
          mpn,
          quantity: Math.max(1, Number(parsed.quantity) || 1),
          componentType: String(parsed.componentType || inferComponentType('', mpn)),
          value: String(parsed.value || '').trim(),
          footprint: String(parsed.footprint || '').trim(),
          supplier,
          supplierPartNo: spn,
          customerCode: String(parsed.customerCode || '').trim(),
          sourceEngine: 'gemini-ai',
          confidence: mpn ? 'high' : 'medium',
          rawPayload: parsed.notes || 'Gemini Vision JSON',
          notes: parsed.notes || `Extracted via ${model}`,
        },
      };
    } catch (err: any) {
      lastError = err?.message || 'Network error calling Gemini API.';
    }
  }

  return { ok: false, error: lastError };
}
