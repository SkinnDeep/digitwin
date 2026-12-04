// packages/des-core/tests/manufacturing-and-reliability.test.ts
import { describe, expect, it } from 'vitest';
import { SimEngine } from '../src/engine.js';
import type { SimModelDocument } from '../src/schema.js';

describe('Conveyor halt/resume, RotaryTable, Combiner/Separator & Reliability', () => {
  it('halts and resumes conveyor motion via TagBusHook without losing entities', () => {
    let runCmd = true;
    const tagWrites: Array<{ nodeId: string; prop: string; val: number | boolean }> = [];
    const model: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'Conv', units: 'meters', seed: 3 },
      nodes: [
        { id: 'src', name: 'S', kind: 'source', interarrival: { type: 'constant', value: 2 }, maxEntities: 3, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        { id: 'c1', name: 'C1', kind: 'conveyor', length: 4, speed: 1, accumulating: true, pose: { position: [2, 0, 0], rotation: [0, 0, 0] } },
        { id: 'sink', name: 'Out', kind: 'sink', pose: { position: [6, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'c1', kind: 'material' },
        { id: 'e2', from: 'c1', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    const engine = new SimEngine(model, {
      tagBus: {
        readTag: (nodeId, prop) => (nodeId === 'c1' && prop === 'runCmd' ? runCmd : undefined),
        writeTag: (nodeId, prop, val) => tagWrites.push({ nodeId, prop, val }),
      },
    });
    engine.runUntil(2); // entity 1 halfway along conveyor (pos 2m of 4m)
    runCmd = false;
    engine.runUntil(10); // halted for 8s -> 0 throughput
    expect(engine.getKpiSnapshot().totalThroughput).toBe(0);
    runCmd = true;
    engine.runUntil(20); // resumes and finishes all 3
    expect(engine.getKpiSnapshot().totalThroughput).toBe(3);
  });

  it('preempts active processing on MTBF failure and preserves remaining work across MTTR', () => {
    const model: SimModelDocument = {
      schemaVersion: '1.0.0',
      metadata: { name: 'MTBF', units: 'meters', seed: 9 },
      nodes: [
        { id: 'src', name: 'S', kind: 'source', interarrival: { type: 'constant', value: 100 }, maxEntities: 1, pose: { position: [0, 0, 0], rotation: [0, 0, 0] } },
        {
          id: 'p1', name: 'P1', kind: 'processor',
          processTime: { type: 'constant', value: 10 },
          reliability: { mtbf: { type: 'constant', value: 4 }, mttr: { type: 'constant', value: 5 }, preemptActive: true },
          pose: { position: [2, 0, 0], rotation: [0, 0, 0] },
        },
        { id: 'sink', name: 'Out', kind: 'sink', pose: { position: [4, 0, 0], rotation: [0, 0, 0] } },
      ],
      edges: [
        { id: 'e1', from: 'src', to: 'p1', kind: 'material' },
        { id: 'e2', from: 'p1', to: 'sink', kind: 'material' },
      ],
      resources: [],
      plcTags: [],
      experiments: [],
    };
    const engine = new SimEngine(model);
    engine.runUntil(30);
    const kpi = engine.getKpiSnapshot();
    expect(kpi.totalThroughput).toBe(1);
    expect(kpi.stations['p1'].stateDurations.down).toBeGreaterThanOrEqual(5);
    expect(kpi.stations['p1'].stateDurations.processing).toBeCloseTo(10, 4);
  });
});

const pose = { position: [0,0,0], rotation: [0,0,0] } as const;
const constant = (value: number) => ({type: 'constant' as const, value});
type Node = SimModelDocument['nodes'][number];
function line(nodes: Node[], count = 3): SimModelDocument {
  const all: Node[] = [
    {id:'src', name:'src', pose:structuredClone(base.pose), kind:'source', maxEntities:count, interarrival:constant(1)},
    ...nodes, {...base, id:'out',kind:'sink'},
  ];
  return {schemaVersion:'1.0.0', metadata:{name:'line', units:'meters',seed:3}, nodes:all,
    edges:all.slice(1).map((n,i)=>({id:'e'+i,from:all[i].id,to:n.id,kind:'material'})),
    experiments:[],plcTags:[],resources:[]};
}
const base = {id:'m', name:'machine', pose:{position:[...pose.position],rotation:[...pose.rotation]} as Node['pose']};
it('resumes setup after overlapping shift windows close and reopen', () => {
  const engine = new SimEngine(line([{...base,kind:'processor',setupTime:constant(4),processTime:constant(2),
    shifts:[{startSec:1,endSec:3},{startSec:2,endSec:4},{startSec:7,endSec:11}]}],1));
  engine.runUntil(9); expect(engine.getKpiSnapshot().totalThroughput).toBe(0);
  engine.runUntil(10); expect(engine.getKpiSnapshot().totalThroughput).toBe(1);
  expect(engine.getKpiSnapshot().stations.m.stateDurations.setup).toBe(4);
});
it.each([false,true])('batches and splits with conserved WIP, logic=%s', logic => {
  const engine = new SimEngine(line([
    logic ? {...base,kind:'logic',logicType:'Batch',quantity:2} : {...base,kind:'combiner',batchSize:2,processTime:constant(2)},
    logic ? {...base,id:'s',kind:'logic',logicType:'Split',quantity:3} : {...base,id:'s',kind:'separator',splitCount:3,processTime:constant(1)},
  ]));
  engine.runUntil(10); expect(engine.getKpiSnapshot().totalThroughput).toBe(3);
  expect(engine.getKpiSnapshot().totalWip).toBe(1);
});
it('indexes occupied pockets together', () => {
  const engine = new SimEngine(line([{...base,kind:'rotaryTable',stations:3,indexTime:1,dwellTime:constant(1)}]));
  engine.runUntil(5); expect(engine.getKpiSnapshot().totalThroughput).toBe(0);
  engine.runUntil(6); expect(engine.getKpiSnapshot().totalThroughput).toBe(1);
  engine.runUntil(10); expect(engine.getKpiSnapshot().totalThroughput).toBe(3);
});
it('routes through weighted branches and releases shared resources', () => {
  const model = line([
    {...base,kind:'logic',logicType:'AcquireResource',poolId:'pool'},
    {...base,id:'p',kind:'processor',processTime:constant(2)},
    {...base,id:'r',kind:'logic',logicType:'ReleaseResource',poolId:'pool'},
    {...base,id:'d',kind:'logic',logicType:'Decide',branches:[{edgeId:'e4',weight:0},{edgeId:'chosen',weight:1}]},
  ]);
  model.resources.push({id:'pool',name:'shared',capacity:1});
  model.nodes.push({...base,id:'other',kind:'sink'});
  model.edges.push({id:'chosen',from:'d',to:'other',kind:'material'});
  const engine = new SimEngine(model); engine.runUntil(10);
  expect(engine.getKpiSnapshot().stations.other.throughputCount).toBe(3);
});
it.each([true, false])('tracks conveyor spacing and photoeyes with a blocked exit, accumulating=%s', accumulating => {
  const model = line([
    {...base, kind:'conveyor', length:4, speed:1, slotSpacing:1, accumulating},
    {...base, id:'p', kind:'processor', processTime:constant(10)},
  ], 3);
  if (model.nodes[0].kind === 'source') model.nodes[0].interarrival = constant(2);
  const writes: Array<[string,number|boolean]> = [];
  const engine = new SimEngine(model, {tagBus:{
    readTag:()=>true, writeTag:(_id, property, value)=>writes.push([property,value]),
  }});
  engine.runUntil(8);
  const positions = engine.getActiveEntities().filter(e=>e.nodeId==='m').map(e=>e.position[0]);
  expect(positions).toEqual([4, accumulating ? 3 : 2]);
  expect(writes).toContainEqual(['photoeyeEntry',true]);
  expect(writes).toContainEqual(['photoeyeExit',true]);
  engine.runUntil(40);
  expect(writes.at(-1)).toEqual(['photoeyeExit',false]);
  expect(engine.getKpiSnapshot().totalThroughput).toBe(3);
});

it('handles an external stop issued synchronously by the exit sensor', () => {
  let running = true;
  let armed = true;
  const model = line([{...base,kind:'conveyor',length:4,speed:1,accumulating:false}],1);
  const engine = new SimEngine(model, {tagBus:{
    readTag:()=>running,
    writeTag:(_id,prop,value)=>{
      if (armed && prop==='photoeyeExit' && value) running=false;
    },
  }});
  engine.runUntil(10);
  expect(engine.getKpiSnapshot().totalThroughput).toBe(0);
  expect(engine.getActiveEntities()[0].position[0]).toBe(4);
  armed=false; running=true;
  engine.runUntil(10);
  expect(engine.getKpiSnapshot().totalThroughput).toBe(1);
});
it.each(['shift', 'failure'])('completes fully earned work at the %s boundary', boundary => {
  const uptime = boundary === 'shift'
    ? {shifts: [{startSec: 0, endSec: 4}]}
    : {reliability: {mtbf: constant(4), mttr: constant(10), preemptActive: true}};
  const engine = new SimEngine(line([{...base, kind: 'processor', processTime: constant(4), ...uptime}], 2));
  engine.runUntil(4);
  expect(engine.getKpiSnapshot().totalThroughput).toBe(1);
  expect(engine.getKpiSnapshot().stations.m.state).toBe('down');
  engine.runUntil(6);
  expect(engine.getKpiSnapshot().stations.m.stateDurations.down).toBe(2);
});

it('rejects release by a split child while a different entity holds the resource', () => {
  const model = line([
    {...base, id: 'a', kind: 'logic', logicType: 'AcquireResource', poolId: 'tool'},
    {...base, id: 'split', kind: 'logic', logicType: 'Split', quantity: 2},
    {...base, id: 'work', kind: 'processor', processTime: constant(2)},
    {...base, id: 'r', kind: 'logic', logicType: 'ReleaseResource', poolId: 'tool'},
  ], 2);
  model.resources.push({id:'tool',name:'Tool',capacity:1});
  const engine = new SimEngine(model);
  expect(() => engine.runUntil(10)).toThrow(/release.*tool/i);
  expect(engine.getKpiSnapshot().stations.r.throughputCount).toBe(1);
  expect(engine.getKpiSnapshot().stations.work.throughputCount).toBe(1);
});

it('combines acquired quantities when entity identities merge in a batch', () => {
  const model = line([
    {...base, id: 'a', kind: 'logic', logicType: 'AcquireResource', poolId: 'tool'},
    {...base, id: 'b', kind: 'logic', logicType: 'Batch', quantity: 2},
    {...base, id: 'r', kind: 'logic', logicType: 'ReleaseResource', poolId: 'tool', quantity: 2},
  ], 4);
  model.resources.push({id:'tool',name:'Tool',capacity:2});
  const engine = new SimEngine(model);
  engine.runUntil(10);
  expect(engine.getKpiSnapshot().totalThroughput).toBe(2);
});
