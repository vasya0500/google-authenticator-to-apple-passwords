/**
 * Google Authenticator Export (`otpauth-migration://`) Decoder & Batch Sorter
 *
 * Pure, dependency-free implementation of:
 * - Minimal Protobuf wire-format reader (varint & length-delimited fields)
 * - RFC 4648 Base32 encoder
 * - `otpauth-migration://offline?data=...` parser
 * - Standard `otpauth://` parser
 * - Multi-screenshot batch auto-sorter (using `batch_id`, `batch_index`, `batch_size`)
 *
 * Works in both browsers (attaches `window.GAuthDecoder`) and Node.js (`module.exports`).
 */
(function (root) {
  'use strict';

  const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

  const ALGORITHM_MAP = {
    0: 'SHA1', // UNSPECIFIED -> default SHA1
    1: 'SHA1',
    2: 'SHA256',
    3: 'SHA512',
    4: 'MD5',
  };

  const DIGITS_MAP = {
    0: 6, // UNSPECIFIED -> default 6
    1: 6,
    2: 8,
  };

  const TYPE_MAP = {
    0: 'totp', // UNSPECIFIED -> default totp
    1: 'hotp',
    2: 'totp',
  };

  /**
   * Encode a Uint8Array into an unpadded RFC 4648 Base32 string.
   * @param {Uint8Array} bytes
   * @returns {string}
   */
  function encodeBase32(bytes) {
    let bits = 0;
    let value = 0;
    let output = '';

    for (let i = 0; i < bytes.length; i++) {
      value = (value << 8) | bytes[i];
      bits += 8;
      while (bits >= 5) {
        output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }

    if (bits > 0) {
      output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
    }

    return output;
  }

  /**
   * Decode a Base64 (standard or URL-safe) string into a Uint8Array.
   * @param {string} base64
   * @returns {Uint8Array}
   */
  function decodeBase64(base64) {
    // Normalize URL-safe base64 and whitespace
    let normalized = base64.trim().replace(/-/g, '+').replace(/_/g, '/');
    while (normalized.length % 4 !== 0) {
      normalized += '=';
    }

    if (typeof atob === 'function') {
      const binary = atob(normalized);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    }

    // Node.js fallback
    return new Uint8Array(Buffer.from(normalized, 'base64'));
  }

  /**
   * Decode UTF-8 bytes into a string.
   * @param {Uint8Array} bytes
   * @returns {string}
   */
  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    return Buffer.from(bytes).toString('utf8');
  }

  /**
   * Read an unsigned/signed protobuf varint starting at `offset`.
   * Uses BigInt internally so 64-bit counters and negative int32/int64 values decode cleanly.
   * @param {Uint8Array} buf
   * @param {number} offset
   * @returns {{ value: number, nextOffset: number }}
   */
  function readVarint(buf, offset) {
    let result = 0n;
    let shift = 0n;
    let pos = offset;

    while (pos < buf.length) {
      const byte = buf[pos++];
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        // Handle 32-bit/64-bit two's complement negative values if any
        if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
          // Convert 64-bit unsigned to signed if high bit is set
          const signed = BigInt.asIntN(64, result);
          return { value: Number(signed), nextOffset: pos };
        }
        return { value: Number(result), nextOffset: pos };
      }
      shift += 7n;
      if (shift > 64n) {
        throw new Error('Malformed protobuf: varint too long');
      }
    }

    throw new Error('Malformed protobuf: unexpected end of buffer while reading varint');
  }

  /**
   * Skip an unknown protobuf field by wire type.
   * @param {Uint8Array} buf
   * @param {number} offset
   * @param {number} wireType
   * @returns {number}
   */
  function skipField(buf, offset, wireType) {
    switch (wireType) {
      case 0: // Varint
        return readVarint(buf, offset).nextOffset;
      case 1: // 64-bit
        return offset + 8;
      case 2: { // Length-delimited
        const len = readVarint(buf, offset);
        return len.nextOffset + len.value;
      }
      case 5: // 32-bit
        return offset + 4;
      default:
        throw new Error(`Unsupported protobuf wire type: ${wireType}`);
    }
  }

  /**
   * Parse an `OtpParameters` protobuf message.
   * @param {Uint8Array} buf
   * @returns {object}
   */
  function parseOtpParameters(buf) {
    let offset = 0;
    const entry = {
      secretBytes: new Uint8Array(0),
      secret: '',
      name: '',
      issuer: '',
      algorithm: 'SHA1',
      digits: 6,
      type: 'totp',
      counter: 0,
    };

    while (offset < buf.length) {
      const tag = readVarint(buf, offset);
      offset = tag.nextOffset;
      const fieldNumber = tag.value >>> 3;
      const wireType = tag.value & 0x07;

      if (fieldNumber === 1 && wireType === 2) {
        const len = readVarint(buf, offset);
        entry.secretBytes = buf.slice(len.nextOffset, len.nextOffset + len.value);
        entry.secret = encodeBase32(entry.secretBytes);
        offset = len.nextOffset + len.value;
      } else if (fieldNumber === 2 && wireType === 2) {
        const len = readVarint(buf, offset);
        entry.name = decodeUtf8(buf.slice(len.nextOffset, len.nextOffset + len.value));
        offset = len.nextOffset + len.value;
      } else if (fieldNumber === 3 && wireType === 2) {
        const len = readVarint(buf, offset);
        entry.issuer = decodeUtf8(buf.slice(len.nextOffset, len.nextOffset + len.value));
        offset = len.nextOffset + len.value;
      } else if (fieldNumber === 4 && wireType === 0) {
        const val = readVarint(buf, offset);
        entry.algorithm = ALGORITHM_MAP[val.value] || 'SHA1';
        offset = val.nextOffset;
      } else if (fieldNumber === 5 && wireType === 0) {
        const val = readVarint(buf, offset);
        entry.digits = DIGITS_MAP[val.value] || 6;
        offset = val.nextOffset;
      } else if (fieldNumber === 6 && wireType === 0) {
        const val = readVarint(buf, offset);
        entry.type = TYPE_MAP[val.value] || 'totp';
        offset = val.nextOffset;
      } else if (fieldNumber === 7 && wireType === 0) {
        const val = readVarint(buf, offset);
        entry.counter = val.value;
        offset = val.nextOffset;
      } else {
        offset = skipField(buf, offset, wireType);
      }
    }

    // If issuer is empty but name contains "Issuer:Account", extract issuer cleanly
    if (!entry.issuer && entry.name.includes(':')) {
      const [prefix] = entry.name.split(':', 1);
      if (prefix.trim()) {
        entry.issuer = prefix.trim();
      }
    }

    entry.uri = buildOtpAuthUri(entry);
    return entry;
  }

  /**
   * Build a standard `otpauth://` URI compatible with Apple Passwords.
   * @param {object} entry
   * @returns {string}
   */
  function buildOtpAuthUri(entry) {
    const type = entry.type === 'hotp' ? 'hotp' : 'totp';
    const rawName = (entry.name || 'Account').trim();
    const rawIssuer = (entry.issuer || '').trim();

    // Avoid duplicating "Issuer:Issuer:Account" if name already starts with "Issuer:"
    let label = rawName;
    if (rawIssuer && !rawName.toLowerCase().startsWith(rawIssuer.toLowerCase() + ':')) {
      label = `${rawIssuer}:${rawName}`;
    }

    const params = new URLSearchParams();
    params.set('secret', entry.secret);
    if (rawIssuer) {
      params.set('issuer', rawIssuer);
    }
    if (entry.algorithm && entry.algorithm !== 'SHA1') {
      params.set('algorithm', entry.algorithm);
    }
    if (entry.digits && entry.digits !== 6) {
      params.set('digits', String(entry.digits));
    }
    if (type === 'hotp') {
      params.set('counter', String(entry.counter || 0));
    }

    return `otpauth://${type}/${encodeURIComponent(label)}?${params.toString()}`;
  }

  /**
   * Decode a `otpauth-migration://offline?data=...` URI.
   * @param {string} uri
   * @returns {{ kind: 'migration', version: number, batchSize: number, batchIndex: number, batchId: number, accounts: Array<object> }}
   */
  function decodeMigrationUri(uri) {
    let url;
    try {
      url = new URL(uri.trim());
    } catch {
      throw new Error('Invalid URI format');
    }

    if (url.protocol !== 'otpauth-migration:') {
      throw new Error(`Unexpected protocol: ${url.protocol}`);
    }

    const dataParam = url.searchParams.get('data');
    if (!dataParam) {
      throw new Error('Missing "data" parameter in otpauth-migration URI');
    }

    const bytes = decodeBase64(dataParam);
    let offset = 0;

    const payload = {
      kind: 'migration',
      version: 1,
      batchSize: 1,
      batchIndex: 0,
      batchId: 0,
      accounts: [],
    };

    while (offset < bytes.length) {
      const tag = readVarint(bytes, offset);
      offset = tag.nextOffset;
      const fieldNumber = tag.value >>> 3;
      const wireType = tag.value & 0x07;

      if (fieldNumber === 1 && wireType === 2) {
        const len = readVarint(bytes, offset);
        const msgBytes = bytes.slice(len.nextOffset, len.nextOffset + len.value);
        payload.accounts.push(parseOtpParameters(msgBytes));
        offset = len.nextOffset + len.value;
      } else if (fieldNumber === 2 && wireType === 0) {
        const val = readVarint(bytes, offset);
        payload.version = val.value;
        offset = val.nextOffset;
      } else if (fieldNumber === 3 && wireType === 0) {
        const val = readVarint(bytes, offset);
        payload.batchSize = val.value;
        offset = val.nextOffset;
      } else if (fieldNumber === 4 && wireType === 0) {
        const val = readVarint(bytes, offset);
        payload.batchIndex = val.value;
        offset = val.nextOffset;
      } else if (fieldNumber === 5 && wireType === 0) {
        const val = readVarint(bytes, offset);
        payload.batchId = val.value;
        offset = val.nextOffset;
      } else {
        offset = skipField(bytes, offset, wireType);
      }
    }

    return payload;
  }

  /**
   * Parse a standard `otpauth://totp/...` or `otpauth://hotp/...` URI.
   * @param {string} uri
   * @returns {{ kind: 'standard', batchSize: number, batchIndex: number, batchId: null, accounts: Array<object> }}
   */
  function parseStandardOtpAuthUri(uri) {
    const url = new URL(uri.trim());
    if (url.protocol !== 'otpauth:') {
      throw new Error(`Unexpected protocol: ${url.protocol}`);
    }

    const type = (url.hostname || url.host || 'totp').toLowerCase();
    const rawLabel = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const secret = (url.searchParams.get('secret') || '').toUpperCase().replace(/\s+/g, '');
    if (!secret) {
      throw new Error('Standard otpauth:// URI is missing a secret');
    }

    let issuer = url.searchParams.get('issuer') || '';
    let name = rawLabel;
    if (rawLabel.includes(':')) {
      const idx = rawLabel.indexOf(':');
      const prefix = rawLabel.slice(0, idx).trim();
      const rest = rawLabel.slice(idx + 1).trim();
      if (!issuer) issuer = prefix;
      name = rest || rawLabel;
    }

    const entry = {
      secret,
      name: name || 'Account',
      issuer,
      algorithm: (url.searchParams.get('algorithm') || 'SHA1').toUpperCase(),
      digits: Number(url.searchParams.get('digits') || 6),
      type: type === 'hotp' ? 'hotp' : 'totp',
      counter: Number(url.searchParams.get('counter') || 0),
    };
    entry.uri = buildOtpAuthUri(entry);

    return {
      kind: 'standard',
      version: 1,
      batchSize: 1,
      batchIndex: 0,
      batchId: null,
      accounts: [entry],
    };
  }

  /**
   * Decode either `otpauth-migration://` or `otpauth://` URI.
   * @param {string} rawText
   */
  function decodeQrPayload(rawText) {
    const trimmed = (rawText || '').trim();
    if (trimmed.startsWith('otpauth-migration://')) {
      return decodeMigrationUri(trimmed);
    }
    if (trimmed.startsWith('otpauth://')) {
      return parseStandardOtpAuthUri(trimmed);
    }
    throw new Error('QR code is not a Google Authenticator export (otpauth-migration://) or otpauth:// URI');
  }

  /**
   * Auto-sort decoded QR items by `batchId` and `batchIndex` (0..batchSize-1),
   * detect duplicates and missing batch parts, and flatten all accounts in order.
   *
   * @param {Array<{ fileName: string, payload: object }>} items
   * @returns {{
   *   sortedItems: Array<object>,
   *   accounts: Array<object>,
   *   batches: Array<{ batchId: number|null, batchSize: number, presentIndices: number[], missingIndices: number[], isComplete: boolean }>,
   *   duplicateCount: number
   * }}
   */
  function sortDecodedItems(items) {
    const migrationGroups = new Map();
    const standardItems = [];

    for (const item of items) {
      if (item.payload.kind === 'migration') {
        const key = String(item.payload.batchId);
        if (!migrationGroups.has(key)) {
          migrationGroups.set(key, []);
        }
        migrationGroups.get(key).push(item);
      } else {
        standardItems.push(item);
      }
    }

    const sortedItems = [];
    const batches = [];
    let duplicateCount = 0;

    for (const [, group] of migrationGroups.entries()) {
      // Sort by batchIndex ascending
      group.sort((a, b) => a.payload.batchIndex - b.payload.batchIndex);

      const seenIndices = new Set();
      const deduped = [];
      for (const item of group) {
        if (seenIndices.has(item.payload.batchIndex)) {
          duplicateCount++;
          continue;
        }
        seenIndices.add(item.payload.batchIndex);
        deduped.push(item);
      }

      const batchSize = Math.max(...deduped.map((d) => d.payload.batchSize), deduped.length);
      const batchId = deduped[0].payload.batchId;
      const presentIndices = deduped.map((d) => d.payload.batchIndex);
      const missingIndices = [];
      for (let i = 0; i < batchSize; i++) {
        if (!seenIndices.has(i)) {
          missingIndices.push(i);
        }
      }

      batches.push({
        batchId,
        batchSize,
        presentIndices,
        missingIndices,
        isComplete: missingIndices.length === 0,
      });

      sortedItems.push(...deduped);
    }

    sortedItems.push(...standardItems);

    // Flatten accounts in sorted order, deduplicating identical otpauth:// URIs
    const accounts = [];
    const seenUris = new Set();
    for (const item of sortedItems) {
      for (const acc of item.payload.accounts) {
        if (seenUris.has(acc.uri)) {
          continue;
        }
        seenUris.add(acc.uri);
        accounts.push({
          ...acc,
          sourceFile: item.fileName,
          batchIndex: item.payload.batchIndex,
          batchSize: item.payload.batchSize,
          kind: item.payload.kind,
        });
      }
    }

    return {
      sortedItems,
      accounts,
      batches,
      duplicateCount,
    };
  }

  /**
   * Generate CSV content compatible with Apple Passwords / standard password managers
   * (Title, Username, OTPAuth). Note: Password is left empty since Google Authenticator only stores 2FA.
   * @param {Array<object>} accounts
   * @returns {string}
   */
  function buildCsvExport(accounts) {
    const escapeCsv = (val) => {
      const str = String(val ?? '');
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const rows = [['Title', 'URL', 'Username', 'Password', 'Notes', 'OTPAuth']];
    for (const acc of accounts) {
      const title = acc.issuer || acc.name || '2FA Account';
      rows.push([
        title,
        '',
        acc.name || '',
        '',
        `Imported from Google Authenticator (${acc.type.toUpperCase()}, ${acc.algorithm}, ${acc.digits} digits)`,
        acc.uri,
      ]);
    }
    return rows.map((r) => r.map(escapeCsv).join(',')).join('\n');
  }

  const api = {
    encodeBase32,
    decodeBase64,
    decodeMigrationUri,
    parseStandardOtpAuthUri,
    decodeQrPayload,
    buildOtpAuthUri,
    sortDecodedItems,
    buildCsvExport,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.GAuthDecoder = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
