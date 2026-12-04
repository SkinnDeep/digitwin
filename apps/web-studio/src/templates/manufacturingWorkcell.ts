import type { Pose3D, SimModelDocument } from '@digitwin/des-core';

function pose(x: number, z = 0): Pose3D {
  return { position: [x, 0, z], rotation: [0, 0, 0] };
}

export function createManufacturingWorkcellModel(): SimModelDocument {
  return {
    schemaVersion: '1.0.0',
    metadata: { name: 'Manufacturing Workcell', units: 'meters', seed: 1 },
    nodes: [
      {
        id: 'src-1', name: 'Part Feed', kind: 'source', pose: pose(-7.8),
        flowPosition: { x: 0, y: 0 },
        interarrival: { type: 'constant', value: 9 },
      },
      {
        id: 'conv-infeed', name: 'Infeed Conveyor', kind: 'conveyor', pose: pose(-7),
        flowPosition: { x: 224, y: 0 },
        length: 4, speed: 0.8, accumulating: true,
      },
      {
        id: 'rotary-6', name: 'Six-Station Rotary Table', kind: 'rotaryTable', pose: pose(-1.8),
        flowPosition: { x: 448, y: 0 },
        stations: 6, indexTime: 1, dwellTime: { type: 'constant', value: 2 },
      },
      {
        id: 'proc-inspect', name: 'Robot Inspection', kind: 'processor', pose: pose(0.3),
        flowPosition: { x: 0, y: 156 },
        processTime: { type: 'triangular', min: 4, mode: 5, max: 7 },
        requiredResource: { poolId: 'robot-arm-1', quantity: 1 },
        reliability: {
          mtbf: { type: 'exponential', rate: 1 / 3_600 },
          mttr: { type: 'constant', value: 60 },
          preemptActive: true,
        },
      },
      {
        id: 'conv-outfeed', name: 'Outfeed Conveyor', kind: 'conveyor', pose: pose(1.5),
        flowPosition: { x: 224, y: 156 },
        length: 4, speed: 0.8, accumulating: true,
      },
      { id: 'sink-1', name: 'Finished Parts', kind: 'sink', pose: pose(6.3), flowPosition: { x: 448, y: 156 } },
    ],
    edges: [
      { id: 'feed-infeed', from: 'src-1', to: 'conv-infeed', kind: 'material' },
      { id: 'infeed-rotary', from: 'conv-infeed', to: 'rotary-6', kind: 'material' },
      { id: 'rotary-inspection', from: 'rotary-6', to: 'proc-inspect', kind: 'material' },
      { id: 'inspection-outfeed', from: 'proc-inspect', to: 'conv-outfeed', kind: 'material' },
      { id: 'outfeed-finished', from: 'conv-outfeed', to: 'sink-1', kind: 'material' },
    ],
    resources: [
      { id: 'robot-arm-1', name: 'Robot Arm', capacity: 1, pose: pose(0.3, -1.4) },
    ],
    plcTags: [
      {
        id: 'ConvInfeed.Photoeye_Exit', address: 'ConvInfeed.Photoeye_Exit', direction: 'input',
        dataType: 'bool', simTarget: { nodeId: 'conv-infeed', property: 'photoeyeExit' },
      },
      {
        id: 'ConvInfeed.RunCmd', address: 'ConvInfeed.RunCmd', direction: 'output',
        dataType: 'bool', simTarget: { nodeId: 'conv-infeed', property: 'runCmd' },
      },
      {
        id: 'Rotary6.IndexReady', address: 'Rotary6.IndexReady', direction: 'input',
        dataType: 'bool', simTarget: { nodeId: 'rotary-6', property: 'indexReady' },
      },
    ],
    experiments: [],
  };
}
