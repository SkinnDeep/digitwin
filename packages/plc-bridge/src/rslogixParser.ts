import type { PlcTagBinding } from '@digitwin/des-core';

export interface ParsedRsLogixAddress {
  scope: 'controller' | 'program';
  programName?: string;
  rootTag: string;
  elementPath: string;
  arrayIndices: number[];
}

export function mapRsLogixDataType(rsDataType: string): PlcTagBinding['dataType'] {
  const upper = rsDataType.trim().toUpperCase();
  if (upper === 'BOOL') return 'bool';
  if (upper === 'INT' || upper === 'SINT') return 'int16';
  if (upper === 'DINT' || upper === 'LINT') return 'int32';
  if (upper === 'REAL' || upper === 'LREAL') return 'float32';
  return 'int32';
}

export function parseRsLogixAddress(address: string): ParsedRsLogixAddress {
  const trimmed = address.trim();
  if (!trimmed) {
    throw new Error('RSLogix tag address cannot be empty');
  }

  const arrayIndices: number[] = [];
  const idxRegex = /\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = idxRegex.exec(trimmed)) !== null) {
    arrayIndices.push(Number.parseInt(match[1], 10));
  }

  if (trimmed.startsWith('Program:')) {
    const rest = trimmed.slice('Program:'.length);
    const dotIdx = rest.indexOf('.');
    if (dotIdx <= 0 || dotIdx === rest.length - 1) {
      throw new Error(`Invalid program-scoped RSLogix address: '${trimmed}'`);
    }
    const programName = rest.slice(0, dotIdx);
    const afterProgram = rest.slice(dotIdx + 1);
    const rootTag = afterProgram.split('.')[0].replace(/\[\d+\]/g, '');
    return {
      scope: 'program',
      programName,
      rootTag,
      elementPath: trimmed,
      arrayIndices,
    };
  }

  const rootTag = trimmed.split('.')[0].replace(/\[\d+\]/g, '');
  return {
    scope: 'controller',
    rootTag,
    elementPath: trimmed,
    arrayIndices,
  };
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function importRsLogixCsv(csvText: string): PlcTagBinding[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('remark'));
  if (lines.length === 0) return [];

  const header = splitCsvLine(lines[0]).map((h) => h.toUpperCase());
  const hasHeader = header.includes('NAME') && header.includes('DATATYPE');
  const startIdx = hasHeader ? 1 : 0;

  const typeCol = hasHeader ? header.indexOf('TYPE') : 0;
  const scopeCol = hasHeader ? header.indexOf('SCOPE') : 1;
  const nameCol = hasHeader ? header.indexOf('NAME') : 2;
  const dataTypeCol = hasHeader ? header.indexOf('DATATYPE') : 4;

  const bindings: PlcTagBinding[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const rowType = (typeCol >= 0 ? cols[typeCol] : 'TAG')?.toUpperCase();
    if (rowType && rowType !== 'TAG' && rowType !== 'ALIAS') continue;

    const name = cols[nameCol] ?? '';
    const scope = scopeCol >= 0 ? (cols[scopeCol] ?? '') : '';
    const rawType = cols[dataTypeCol] ?? 'DINT';
    if (!name) continue;

    const address = scope ? `Program:${scope}.${name}` : name;
    const isInput = /^(PE|Photoeye|Sensor|In|Start|Stop)/i.test(name);
    bindings.push({
      id: address.replace(/[^A-Za-z0-9_]/g, '_'),
      direction: isInput ? 'input' : 'output',
      dataType: mapRsLogixDataType(rawType),
      simTarget: { nodeId: 'unmapped', property: name },
      address,
      protocolMeta: {
        protocol: 'ethernet-ip',
        ...(scope ? { cipProgram: scope } : {}),
        cipElementPath: address,
      },
    });
  }

  return bindings;
}

export function importRsLogixL5x(xmlText: string): PlcTagBinding[] {
  const bindings: PlcTagBinding[] = [];
  const programRegex = /<Program\b[^>]*Name="([^"]+)"[^>]*>([\s\S]*?)<\/Program>/gi;
  const tagRegex = /<Tag\b([^>]*)\/?>/gi;

  const extractTags = (block: string, scope?: string) => {
    let tagMatch: RegExpExecArray | null;
    tagRegex.lastIndex = 0;
    while ((tagMatch = tagRegex.exec(block)) !== null) {
      const attrs = tagMatch[1];
      const nameMatch = /\bName="([^"]+)"/i.exec(attrs);
      const typeMatch = /\bDataType="([^"]+)"/i.exec(attrs);
      if (!nameMatch) continue;
      const name = nameMatch[1];
      const rawType = typeMatch?.[1] ?? 'DINT';
      const address = scope ? `Program:${scope}.${name}` : name;
      const isInput = /^(PE|Photoeye|Sensor|In|Start|Stop)/i.exec(name) !== null;
      bindings.push({
        id: address.replace(/[^A-Za-z0-9_]/g, '_'),
        direction: isInput ? 'input' : 'output',
        dataType: mapRsLogixDataType(rawType),
        simTarget: { nodeId: 'unmapped', property: name },
        address,
        protocolMeta: {
          protocol: 'ethernet-ip',
          ...(scope ? { cipProgram: scope } : {}),
          cipElementPath: address,
        },
      });
    }
  };

  // Extract controller-level <Controller>...<Tags>...</Tags> outside <Programs>
  const strippedPrograms = xmlText.replace(programRegex, '');
  extractTags(strippedPrograms);

  let progMatch: RegExpExecArray | null;
  programRegex.lastIndex = 0;
  while ((progMatch = programRegex.exec(xmlText)) !== null) {
    extractTags(progMatch[2], progMatch[1]);
  }

  return bindings;
}
