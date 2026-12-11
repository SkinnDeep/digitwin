import { validateDistribution, type DistributionSpec } from './distributions.js';
import type { SimModelDocument } from './schema.js';
import { validateFlexScript } from './scriptEngine.js';

type Check = (value: unknown) => boolean;
type Fields = Record<string, Check>;
type ModelObject = Record<string, unknown>;

const isObject = (value: unknown): value is ModelObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string';
const identifier = (value: unknown): value is string => string(value) && value.trim().length > 0;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const positive: Check = (value) => finite(value) && value > 0;
const nonnegative: Check = (value) => finite(value) && value >= 0;
const integer = (value: unknown): value is number => finite(value) && Number.isSafeInteger(value);
const count: Check = (value) => integer(value) && value >= 0;
const positiveCount: Check = (value) => integer(value) && value > 0;
const boolean: Check = (value) => typeof value === 'boolean';
const labelValue: Check = (value) =>
  typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean';
const flexScript: Check = (value) => string(value) && validateFlexScript(value).ok;
const optional = (check: Check): Check => (value) => value === undefined || check(value);
const oneOf = (...options: string[]): Check => (value) => string(value) && options.includes(value);
const listOf = (check: Check): Check => (value) => Array.isArray(value) && value.every(check);
const shape = (fields: Fields): Check => (value) =>
  isObject(value) && Object.entries(fields).every(([key, check]) => check(value[key]));

const xyz: Check = (value) => Array.isArray(value) && value.length === 3 && value.every(finite);
const xy: Check = (value) => Array.isArray(value) && value.length === 2 && value.every(finite);
const pose = shape({ position: xyz, rotation: xyz, scale: optional(xyz) });
const assetRef = shape({
  kind: oneOf('procedural', 'glb', 'step'),
  uri: optional(string),
  params: optional((value) => isObject(value) && Object.values(value).every(finite)),
});

function distributionError(value: unknown): string | null {
  if (!isObject(value)) return 'Expected a distribution object';
  if (value.type === 'empirical' && !Array.isArray(value.samples)) return 'Expected an array of samples';
  // The distribution validator checks all type-specific parameters after these structural guards.
  return validateDistribution(value as DistributionSpec);
}

const distribution: Check = (value) => distributionError(value) === null;
const shift: Check = (value) =>
  isObject(value) && finite(value.startSec) && finite(value.endSec) &&
  value.startSec >= 0 && value.startSec < value.endSec;

const nodeFields = new Map<string, Fields>([
  ['source', {
    interarrival: distribution,
    maxEntities: optional(count),
    entityType: optional(string),
    skuMix: optional(listOf(shape({ entityType: identifier, weight: positive }))),
  }],
  ['queue', {
    capacity: count,
    discipline: oneOf('FIFO', 'LIFO', 'skuPriority'),
    prioritySkus: optional(listOf(identifier)),
  }],
  ['processor', {
    processTime: distribution,
    processTimeExpr: optional(flexScript),
    setupTime: optional(distribution),
    changeoverOnly: optional(boolean),
    servers: optional(positiveCount),
    requiredResource: optional(shape({ poolId: identifier, quantity: positiveCount })),
    reliability: optional(shape({
      mtbf: distribution, mttr: distribution, preemptActive: optional(boolean),
    })),
    shifts: optional(listOf(shift)),
  }],
  ['conveyor', { length: positive, speed: positive, accumulating: boolean, slotSpacing: optional(positive) }],
  ['rotaryTable', { stations: positiveCount, indexTime: nonnegative, dwellTime: distribution }],
  ['combiner', { batchSize: positiveCount, processTime: distribution }],
  ['separator', { splitCount: positiveCount, processTime: distribution }],
  ['rack', { bays: positiveCount, levels: positiveCount, slotsPerBay: positiveCount, dwellTime: optional(distribution) }],
  ['sink', {}],
  ['logic', {
    logicType: oneOf(
      'Batch',
      'Split',
      'AcquireResource',
      'ReleaseResource',
      'Decide',
      'AssignLabels',
      'Delay',
      'CustomCode',
      'PushToList',
      'PullFromList',
    ),
    poolId: optional(identifier),
    quantity: optional(positiveCount),
    decideMode: optional(oneOf('weighted', 'condition', 'byLabel')),
    conditionExpr: optional(flexScript),
    labelName: optional(identifier),
    labelAssignments: optional(listOf(shape({ key: identifier, expr: flexScript }))),
    delay: optional(distribution),
    delayExpr: optional(flexScript),
    code: optional(flexScript),
    listName: optional(identifier),
    pullQuery: optional(flexScript),
    branches: optional(listOf(shape({
      edgeId: identifier,
      weight: nonnegative,
      matchValue: optional(labelValue),
    }))),
  }],
]);
const edgeFields = {
  from: identifier,
  to: identifier,
  kind: oneOf('material', 'logic'),
  weight: optional(nonnegative),
  entityTypes: optional(listOf(identifier)),
  transportPoolId: optional(identifier),
  waypoints: optional(listOf(xy)),
};
const plcFields = {
  direction: oneOf('input', 'output'),
  dataType: oneOf('bool', 'int16', 'int32', 'float32'),
  simTarget: shape({ nodeId: identifier, property: identifier }),
  address: string,
  protocolMeta: optional(shape({
    protocol: optional(oneOf('soft', 'opcua', 'modbus-tcp', 'modbus-rtu', 'ethernet-ip')),
    unitId: optional(count),
    registerType: optional(oneOf('coil', 'discrete', 'holding', 'input')),
    cipSlot: optional(count),
    cipProgram: optional(string),
    cipElementPath: optional(string),
  })),
};
const experimentFields = {
  name: string,
  replications: positiveCount,
  warmupDuration: nonnegative,
  runDuration: positive,
  baseSeed: integer,
};

function findInstantaneousCycle(graph: Map<string, string[]>): string | undefined {
  const active = new Set<string>();
  const finished = new Set<string>();

  // Iterative DFS keeps a long linear model from overflowing the call stack.
  for (const root of graph.keys()) {
    if (finished.has(root)) continue;
    const stack = [{ node: root, neighbors: graph.get(root)!.values() }];
    active.add(root);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const next = frame.neighbors.next();
      if (next.done) {
        stack.pop();
        active.delete(frame.node);
        finished.add(frame.node);
        continue;
      }
      if (active.has(next.value)) return next.value;
      if (finished.has(next.value)) continue;
      active.add(next.value);
      stack.push({ node: next.value, neighbors: graph.get(next.value)!.values() });
    }
  }
}

export function validateModel(doc: unknown): { ok: true; value: SimModelDocument } | { ok: false; errors: string[] } {
  if (!isObject(doc)) return { ok: false, errors: ['Expected a model document object'] };

  const model = doc;
  const errors: string[] = [];
  const ids = new Set<string>();
  const nodeIds = new Set<string>();
  const poolIds = new Set<string>();
  const graph = new Map<string, string[]>();
  const outgoingEdges = new Map<string, string>();

  function checkFields(value: ModelObject, path: string, fields: Fields): void {
    for (const [key, check] of Object.entries(fields)) {
      if (!check(value[key])) errors.push(`Invalid ${path}.${key}`);
    }
  }

  function entries(key: string): Array<{ value: ModelObject; path: string }> {
    const values = model[key];
    if (!Array.isArray(values)) {
      errors.push(`Expected ${key} array`);
      return [];
    }
    const result = [];
    for (let index = 0; index < values.length; index++) {
      const value: unknown = values[index];
      const path = `${key}[${index}]`;
      if (!isObject(value)) {
        errors.push(`Expected ${path} object`);
        continue;
      }
      if (!identifier(value.id)) errors.push(`Invalid ${path}.id`);
      else if (ids.has(value.id)) errors.push(`Duplicate ID "${value.id}" at ${path}.id`);
      else ids.add(value.id);
      result.push({ value, path });
    }
    return result;
  }

  if (doc.schemaVersion !== '1.0.0') errors.push('schemaVersion must be 1.0.0');
  if (isObject(doc.metadata)) {
    checkFields(doc.metadata, 'metadata', { name: string, units: oneOf('meters', 'millimeters'), seed: integer });
  } else {
    errors.push('Expected metadata object');
  }

  const nodes = entries('nodes');
  for (const { value, path } of nodes) {
    checkFields(value, path, {
      name: string,
      pose,
      flowPosition: optional(shape({ x: finite, y: finite })),
      routing: optional(oneOf('firstAvailable', 'roundRobin', 'shortestQueue')),
      costPerHour: optional(nonnegative),
      powerKw: optional(nonnegative),
      triggers: optional(shape({
        onCreation: optional(flexScript),
        onEntry: optional(flexScript),
        onExit: optional(flexScript),
        onProcessFinish: optional(flexScript),
      })),
      assetRef: optional(assetRef),
    });
    const fields = string(value.kind) ? nodeFields.get(value.kind) : undefined;
    if (fields) checkFields(value, path, fields);
    else errors.push(`Invalid ${path}.kind`);
    if (identifier(value.id)) {
      nodeIds.add(value.id);
      const isTimedLogic =
        value.kind === 'logic' &&
        (value.logicType === 'Delay' || value.logicType === 'PushToList' || value.logicType === 'PullFromList');
      if (value.kind === 'queue' || (value.kind === 'logic' && !isTimedLogic)) {
        graph.set(value.id, []);
      }
    }
  }

  const edges = entries('edges');
  for (const { value, path } of edges) {
    checkFields(value, path, edgeFields);
    const { from, to } = value;
    if (string(from) && !nodeIds.has(from)) errors.push(`${path}.from references missing node "${from}"`);
    if (string(to) && !nodeIds.has(to)) errors.push(`${path}.to references missing node "${to}"`);
    if (identifier(value.id) && string(from)) outgoingEdges.set(value.id, from);
    if (string(from) && string(to) && graph.has(to)) graph.get(from)?.push(to);
  }

  for (const { value, path } of entries('resources')) {
    checkFields(value, path, {
      name: string,
      capacity: count,
      pose: optional(pose),
      mobile: optional(boolean),
      vehicleKind: optional(oneOf('agv', 'forklift', 'operator', 'robot')),
      speed: optional(positive),
      loadTime: optional(nonnegative),
      unloadTime: optional(nonnegative),
      costPerHour: optional(nonnegative),
      powerKw: optional(nonnegative),
    });
    if (identifier(value.id)) poolIds.add(value.id);
  }

  for (const { value, path } of edges) {
    if (string(value.transportPoolId) && !poolIds.has(value.transportPoolId)) {
      errors.push(`${path}.transportPoolId references missing resource pool "${value.transportPoolId}"`);
    }
  }

  for (const { value, path } of nodes) {
    const resource = value.kind === 'processor' && isObject(value.requiredResource) ? value.requiredResource : value;
    if ((value.kind === 'processor' || value.kind === 'logic') && string(resource.poolId) &&
        !poolIds.has(resource.poolId)) {
      errors.push(`${path} references missing resource pool "${resource.poolId}"`);
    }
    if (value.kind === 'logic' && Array.isArray(value.branches)) {
      for (const branch of value.branches) {
        if (isObject(branch) && string(branch.edgeId) && outgoingEdges.get(branch.edgeId) !== value.id) {
          errors.push(`${path} references missing outgoing edge "${branch.edgeId}"`);
        }
      }
    }
  }

  for (const { value, path } of entries('plcTags')) {
    checkFields(value, path, plcFields);
    const { simTarget } = value;
    if (isObject(simTarget) && string(simTarget.nodeId) && !nodeIds.has(simTarget.nodeId)) {
      errors.push(`${path}.simTarget references missing node "${simTarget.nodeId}"`);
    }
  }

  for (const { value, path } of entries('experiments')) {
    checkFields(value, path, experimentFields);
    if (finite(value.warmupDuration) && finite(value.runDuration) && value.warmupDuration >= value.runDuration) {
      errors.push(`${path}.warmupDuration must be less than runDuration`);
    }
  }

  if (model.navigation !== undefined) {
    if (!isObject(model.navigation)) {
      errors.push('Expected navigation object');
    } else {
      checkFields(model.navigation, 'navigation', {
        enableAStar: optional(boolean),
        gridResolution: optional(positive),
        barriers: optional(listOf(shape({
          id: identifier,
          name: optional(string),
          x: finite,
          z: finite,
          width: positive,
          depth: positive,
        }))),
      });
    }
  }

  if (model.economics !== undefined) {
    if (!isObject(model.economics)) {
      errors.push('Expected economics object');
    } else {
      checkFields(model.economics, 'economics', {
        currency: optional(identifier),
        unitRevenue: optional(nonnegative),
        holdingCostPerUnitHr: optional(nonnegative),
        energyCostPerKwh: optional(nonnegative),
        skuRevenue: optional((value) => isObject(value) && Object.values(value).every(nonnegative)),
      });
    }
  }

  if (model.tables !== undefined) {
    if (!Array.isArray(model.tables)) {
      errors.push('Expected tables array');
    } else {
      for (let i = 0; i < model.tables.length; i++) {
        const tbl: unknown = model.tables[i];
        const path = `tables[${i}]`;
        if (!isObject(tbl)) {
          errors.push(`Expected ${path} object`);
          continue;
        }
        checkFields(tbl, path, {
          id: identifier,
          name: identifier,
          columns: listOf(identifier),
          rows: listOf(listOf(labelValue)),
        });
      }
    }
  }

  if (model.parameters !== undefined) {
    if (!isObject(model.parameters) || !Object.values(model.parameters).every(labelValue)) {
      errors.push('Invalid parameters map');
    }
  }

  const cycle = findInstantaneousCycle(graph);
  if (cycle !== undefined) errors.push(`Instantaneous cycle through node "${cycle}"`);

  return errors.length === 0 ? { ok: true, value: doc as unknown as SimModelDocument } : { ok: false, errors };
}
