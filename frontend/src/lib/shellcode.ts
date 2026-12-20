export interface DecodedShellcode {
  base64: string;
  byteLength: number;
  encoding: 'hex' | 'base64';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    for (let i = 0; i < chunk.length; i += 1) {
      binary += String.fromCharCode(chunk[i] ?? 0);
    }
  }
  return btoa(binary);
}

function decodeHex(input: string): DecodedShellcode {
  const compact = input
    .replace(/\\x/gi, '')
    .replace(/0x/gi, '')
    .replace(/[\s,]+/g, '');
  if (!compact) throw new Error('No hex bytes were found.');
  if (!/^[0-9a-fA-F]+$/.test(compact)) {
    throw new Error('Hex shellcode contains characters that are not hexadecimal digits.');
  }
  if (compact.length % 2 !== 0) {
    throw new Error('Hex shellcode has an odd number of digits; every byte needs two hex digits.');
  }
  const bytes = new Uint8Array(compact.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(compact.slice(i * 2, i * 2 + 2), 16);
  }
  return { base64: bytesToBase64(bytes), byteLength: bytes.length, encoding: 'hex' };
}

function decodeBase64(input: string): DecodedShellcode {
  const compact = input.replace(/\s+/g, '');
  if (!compact) throw new Error('No base64 data was found.');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) {
    throw new Error('The shellcode is not valid base64 or hexadecimal data.');
  }
  const unpadded = compact.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) throw new Error('The base64 shellcode has an invalid length.');
  const padded = unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error('The shellcode is not valid base64 data.');
  }
  if (binary.length === 0) throw new Error('The shellcode is empty.');
  return { base64: btoa(binary), byteLength: binary.length, encoding: 'base64' };
}

/**
 * Accepts hex (including 0x/\\x prefixes, commas and whitespace) or base64.
 * Whitespace is always stripped; hex is detected when the payload contains
 * 0x/\\x markers or consists only of an even number of hex digits.
 */
export function decodeShellcode(input: string): DecodedShellcode {
  const trimmed = input.trim();
  if (!trimmed) throw new Error('Enter base64 or hex shellcode.');
  const compact = trimmed.replace(/\s+/g, '');
  const hasHexMarker = /(?:0x|\\x)/i.test(trimmed);
  const onlyHexDigits = /^[0-9a-fA-F]+$/.test(compact);
  if (hasHexMarker || (onlyHexDigits && compact.length % 2 === 0)) {
    return decodeHex(trimmed);
  }
  return decodeBase64(trimmed);
}
