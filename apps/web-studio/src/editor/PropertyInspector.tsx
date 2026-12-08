import React, { useState } from 'react';
import type { DistributionSpec, RoutingPolicy, SimNode } from '@digitwin/des-core';
import { connectFlowEdge, removeFlowElements, removeFlowNodes } from '../flow/flowSync.js';
import { useStudioStore } from '../state/studioStore.js';
import {
  addResourcePool,
  duplicateNode,
  removeResourcePool,
  updateNode,
  updateResourcePool,
} from './modelMutations.js';

function defaultDistribution(type: DistributionSpec['type']): DistributionSpec {
  switch (type) {
    case 'constant':
      return { type: 'constant', value: 5 };
    case 'uniform':
      return { type: 'uniform', min: 3, max: 7 };
    case 'triangular':
      return { type: 'triangular', min: 3, mode: 5, max: 8 };
    case 'normal':
      return { type: 'normal', mean: 5, stdDev: 0.8, min: 0.5 };
    case 'exponential':
      return { type: 'exponential', rate: 0.2 };
    case 'lognormal':
      return { type: 'lognormal', mu: 1.5, sigma: 0.3 };
    case 'weibull':
      return { type: 'weibull', shape: 2, scale: 5 };
    case 'empirical':
      return { type: 'empirical', samples: [4, 5, 6] };
  }
}

const DistributionEditor: React.FC<{
  label: string;
  spec: DistributionSpec;
  onChange: (next: DistributionSpec) => void;
}> = ({ label, spec, onChange }) => {
  const numInput = (
    title: string,
    val: number,
    min: number,
    step: number,
    update: (v: number) => DistributionSpec,
  ) => (
    <label className="dt-field">
      <span>{title}</span>
      <input
        type="number"
        min={min}
        step={step}
        value={val}
        onChange={(e) => {
          const parsed = Number(e.target.value);
          if (Number.isFinite(parsed)) onChange(update(parsed));
        }}
      />
    </label>
  );

  return (
    <div className="dt-chart-block">
      <div className="dt-panel-header">
        <span className="dt-chart-title">{label}</span>
        <select
          className="dt-select"
          aria-label={`${label} distribution`}
          value={spec.type}
          onChange={(e) => onChange(defaultDistribution(e.target.value as DistributionSpec['type']))}
        >
          <option value="constant">Constant</option>
          <option value="uniform">Uniform</option>
          <option value="triangular">Triangular</option>
          <option value="normal">Normal</option>
          <option value="exponential">Exponential</option>
          <option value="lognormal">Lognormal</option>
          <option value="weibull">Weibull</option>
        </select>
      </div>
      <div className="dt-exp-form">
        {spec.type === 'constant' &&
          numInput('Value (s)', spec.value, 0, 0.5, (value) => ({ type: 'constant', value: Math.max(0, value) }))}
        {spec.type === 'uniform' && (
          <>
            {numInput('Min (s)', spec.min, 0, 0.5, (min) => ({
              type: 'uniform',
              min: Math.max(0, min),
              max: Math.max(min, spec.max),
            }))}
            {numInput('Max (s)', spec.max, 0, 0.5, (max) => ({
              type: 'uniform',
              min: Math.min(spec.min, max),
              max: Math.max(0, max),
            }))}
          </>
        )}
        {spec.type === 'triangular' && (
          <>
            {numInput('Min (s)', spec.min, 0, 0.5, (min) => ({
              type: 'triangular',
              min: Math.max(0, min),
              mode: Math.max(min, spec.mode),
              max: Math.max(min + 0.01, spec.max),
            }))}
            {numInput('Mode (s)', spec.mode, 0, 0.5, (mode) => ({
              type: 'triangular',
              min: spec.min,
              mode: Math.min(spec.max, Math.max(spec.min, mode)),
              max: spec.max,
            }))}
            {numInput('Max (s)', spec.max, 0.01, 0.5, (max) => ({
              type: 'triangular',
              min: Math.min(spec.min, max - 0.01),
              mode: Math.min(max, Math.max(spec.min, spec.mode)),
              max: Math.max(0.01, max),
            }))}
          </>
        )}
        {spec.type === 'normal' && (
          <>
            {numInput('Mean (s)', spec.mean, 0, 0.5, (mean) => ({ ...spec, mean }))}
            {numInput('Std Dev', spec.stdDev, 0.01, 0.1, (stdDev) => ({
              ...spec,
              stdDev: Math.max(0.01, stdDev),
            }))}
          </>
        )}
        {spec.type === 'exponential' &&
          numInput('Rate (1/s)', spec.rate, 0.0001, 0.05, (rate) => ({
            type: 'exponential',
            rate: Math.max(0.0001, rate),
          }))}
        {spec.type === 'lognormal' && (
          <>
            {numInput('Mu', spec.mu, -10, 0.1, (mu) => ({ type: 'lognormal', mu, sigma: spec.sigma }))}
            {numInput('Sigma', spec.sigma, 0.01, 0.05, (sigma) => ({
              type: 'lognormal',
              mu: spec.mu,
              sigma: Math.max(0.01, sigma),
            }))}
          </>
        )}
        {spec.type === 'weibull' && (
          <>
            {numInput('Shape', spec.shape, 0.01, 0.1, (shape) => ({
              type: 'weibull',
              shape: Math.max(0.01, shape),
              scale: spec.scale,
            }))}
            {numInput('Scale', spec.scale, 0.01, 0.5, (scale) => ({
              type: 'weibull',
              shape: spec.shape,
              scale: Math.max(0.01, scale),
            }))}
          </>
        )}
      </div>
    </div>
  );
};

export const PropertyInspector: React.FC = () => {
  const document = useStudioStore((state) => state.document);
  const selectedNodeId = useStudioStore((state) => state.selectedNodeId);
  const editDocument = useStudioStore((state) => state.editDocument);
  const setSelectedNode = useStudioStore((state) => state.setSelectedNode);

  const selectedNode = selectedNodeId
    ? document.nodes.find((node) => node.id === selectedNodeId)
    : undefined;

  const [connectTargetId, setConnectTargetId] = useState<string>('');

  if (!selectedNode) {
    return (
      <section aria-label="Property Inspector" className="dt-panel dt-inspector">
        <div className="dt-panel-header">
          <h2 className="dt-panel-title">Model Inspector</h2>
        </div>

        <div className="dt-exp-form">
          <label className="dt-field">
            <span>Model Name</span>
            <input
              aria-label="Model Name"
              value={document.metadata.name}
              onChange={(e) => {
                const name = e.target.value;
                editDocument((doc) => ({ ...doc, metadata: { ...doc.metadata, name } }));
              }}
            />
          </label>
          <label className="dt-field">
            <span>Random Seed</span>
            <input
              type="number"
              aria-label="Random Seed"
              value={document.metadata.seed}
              onChange={(e) => {
                const seed = Math.trunc(Number(e.target.value));
                if (Number.isSafeInteger(seed)) {
                  editDocument((doc) => ({ ...doc, metadata: { ...doc.metadata, seed } }));
                }
              }}
            />
          </label>
        </div>

        <div className="dt-chart-block">
          <div className="dt-panel-header">
            <h3 className="dt-chart-title">Resource Pools ({document.resources.length})</h3>
            <button
              type="button"
              className="dt-btn"
              onClick={() => editDocument((doc) => addResourcePool(doc))}
            >
              + Add Pool
            </button>
          </div>
          {document.resources.length === 0 ? (
            <p className="dt-empty-copy">Click a station in 3D or 2D to inspect it, or add a shared resource pool.</p>
          ) : (
            <div className="dt-resource-list">
              {document.resources.map((pool) => (
                <div key={pool.id} className="dt-resource-row">
                  <input
                    aria-label={`Pool name ${pool.id}`}
                    value={pool.name}
                    onChange={(e) => {
                      const name = e.target.value;
                      editDocument((doc) => updateResourcePool(doc, pool.id, { name }));
                    }}
                  />
                  <input
                    type="number"
                    min={1}
                    aria-label={`Pool capacity ${pool.id}`}
                    value={pool.capacity}
                    onChange={(e) => {
                      const capacity = Number(e.target.value);
                      if (Number.isFinite(capacity)) {
                        editDocument((doc) => updateResourcePool(doc, pool.id, { capacity }));
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="dt-btn"
                    onClick={() => editDocument((doc) => removeResourcePool(doc, pool.id))}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    );
  }

  const patchNode = (updater: (node: SimNode) => SimNode) => {
    editDocument((doc) => updateNode(doc, selectedNode.id, updater));
  };

  const outgoingEdges = document.edges.filter((edge) => edge.from === selectedNode.id);
  const connectableTargets = document.nodes.filter(
    (node) =>
      node.id !== selectedNode.id &&
      node.kind !== 'source' &&
      !outgoingEdges.some((edge) => edge.to === node.id),
  );
  const effectiveTarget =
    connectableTargets.find((n) => n.id === connectTargetId)?.id ?? connectableTargets[0]?.id ?? '';

  const yawDeg = Math.round((selectedNode.pose.rotation[1] * 180) / Math.PI);

  return (
    <section aria-label="Property Inspector" className="dt-panel dt-inspector">
      <div className="dt-panel-header">
        <h2 className="dt-panel-title">Inspector · {selectedNode.kind}</h2>
        <div className="dt-controls">
          <button
            type="button"
            className="dt-btn"
            onClick={() => {
              let dupId: string | null = null;
              editDocument((doc) => {
                const res = duplicateNode(doc, selectedNode.id);
                if (!res) return doc;
                dupId = res.nodeId;
                return res.doc;
              });
              if (dupId) setSelectedNode(dupId);
            }}
          >
            Duplicate
          </button>
          <button
            type="button"
            className="dt-btn"
            onClick={() => editDocument((doc) => removeFlowNodes(doc, [selectedNode.id]))}
          >
            Delete
          </button>
        </div>
      </div>

      <div className="dt-exp-form">
        <label className="dt-field" style={{ gridColumn: '1 / -1' }}>
          <span>Station Name</span>
          <input
            aria-label="Station Name"
            value={selectedNode.name}
            onChange={(e) => {
              const name = e.target.value;
              if (name.trim()) patchNode((n) => ({ ...n, name }));
            }}
          />
        </label>

        <label className="dt-field">
          <span>Pos X (m)</span>
          <input
            type="number"
            step={0.25}
            value={selectedNode.pose.position[0]}
            onChange={(e) => {
              const x = Number(e.target.value);
              if (Number.isFinite(x)) {
                patchNode((n) => ({
                  ...n,
                  pose: { ...n.pose, position: [x, n.pose.position[1], n.pose.position[2]] },
                }));
              }
            }}
          />
        </label>

        <label className="dt-field">
          <span>Pos Z (m)</span>
          <input
            type="number"
            step={0.25}
            value={selectedNode.pose.position[2]}
            onChange={(e) => {
              const z = Number(e.target.value);
              if (Number.isFinite(z)) {
                patchNode((n) => ({
                  ...n,
                  pose: { ...n.pose, position: [n.pose.position[0], n.pose.position[1], z] },
                }));
              }
            }}
          />
        </label>

        <label className="dt-field">
          <span>Yaw (deg)</span>
          <input
            type="number"
            step={15}
            value={yawDeg}
            onChange={(e) => {
              const deg = Number(e.target.value);
              if (Number.isFinite(deg)) {
                patchNode((n) => ({
                  ...n,
                  pose: {
                    ...n.pose,
                    rotation: [n.pose.rotation[0], (deg * Math.PI) / 180, n.pose.rotation[2]],
                  },
                }));
              }
            }}
          />
        </label>

        {selectedNode.kind !== 'sink' && (
          <label className="dt-field">
            <span>Output Routing</span>
            <select
              className="dt-select"
              value={selectedNode.routing ?? 'firstAvailable'}
              onChange={(e) => {
                const routing = e.target.value as RoutingPolicy;
                patchNode((n) => ({ ...n, routing }));
              }}
            >
              <option value="firstAvailable">First Available</option>
              <option value="roundRobin">Round Robin</option>
              <option value="shortestQueue">Shortest Queue</option>
            </select>
          </label>
        )}
      </div>

      {selectedNode.kind === 'source' && (
        <>
          <DistributionEditor
            label="Interarrival Time"
            spec={selectedNode.interarrival}
            onChange={(interarrival) =>
              patchNode((n) => (n.kind === 'source' ? { ...n, interarrival } : n))
            }
          />
          <div className="dt-exp-form">
            <label className="dt-field">
              <span>Max Entities (blank = inf)</span>
              <input
                type="number"
                min={0}
                value={selectedNode.maxEntities ?? ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  patchNode((n) => {
                    if (n.kind !== 'source') return n;
                    if (!raw) {
                      const copy = { ...n };
                      delete copy.maxEntities;
                      return copy;
                    }
                    return { ...n, maxEntities: Math.max(0, Math.trunc(Number(raw))) };
                  });
                }}
              />
            </label>
          </div>
        </>
      )}

      {selectedNode.kind === 'queue' && (
        <div className="dt-exp-form">
          <label className="dt-field">
            <span>Capacity</span>
            <input
              type="number"
              min={1}
              value={selectedNode.capacity}
              onChange={(e) => {
                const capacity = Math.max(1, Math.trunc(Number(e.target.value)));
                if (Number.isFinite(capacity)) {
                  patchNode((n) => (n.kind === 'queue' ? { ...n, capacity } : n));
                }
              }}
            />
          </label>
          <label className="dt-field">
            <span>Discipline</span>
            <select
              className="dt-select"
              value={selectedNode.discipline}
              onChange={(e) => {
                const discipline = e.target.value as 'FIFO' | 'LIFO';
                patchNode((n) => (n.kind === 'queue' ? { ...n, discipline } : n));
              }}
            >
              <option value="FIFO">FIFO</option>
              <option value="LIFO">LIFO</option>
            </select>
          </label>
        </div>
      )}

      {selectedNode.kind === 'processor' && (
        <>
          <DistributionEditor
            label="Process Time"
            spec={selectedNode.processTime}
            onChange={(processTime) =>
              patchNode((n) => (n.kind === 'processor' ? { ...n, processTime } : n))
            }
          />
          <div className="dt-exp-form">
            <label className="dt-field">
              <span>Required Resource Pool</span>
              <select
                className="dt-select"
                value={selectedNode.requiredResource?.poolId ?? ''}
                onChange={(e) => {
                  const poolId = e.target.value;
                  patchNode((n) => {
                    if (n.kind !== 'processor') return n;
                    if (!poolId) {
                      const copy = { ...n };
                      delete copy.requiredResource;
                      return copy;
                    }
                    return { ...n, requiredResource: { poolId, quantity: n.requiredResource?.quantity ?? 1 } };
                  });
                }}
              >
                <option value="">None</option>
                {document.resources.map((pool) => (
                  <option key={pool.id} value={pool.id}>
                    {pool.name} ({pool.capacity})
                  </option>
                ))}
              </select>
            </label>
            <label className="dt-field">
              <span>MTTR (s, 0 = off)</span>
              <input
                type="number"
                min={0}
                value={
                  selectedNode.reliability?.mttr.type === 'constant'
                    ? selectedNode.reliability.mttr.value
                    : 0
                }
                onChange={(e) => {
                  const mttrVal = Math.max(0, Number(e.target.value));
                  patchNode((n) => {
                    if (n.kind !== 'processor') return n;
                    if (mttrVal <= 0) {
                      const copy = { ...n };
                      delete copy.reliability;
                      return copy;
                    }
                    return {
                      ...n,
                      reliability: {
                        mtbf: n.reliability?.mtbf ?? { type: 'exponential', rate: 1 / 3600 },
                        mttr: { type: 'constant', value: mttrVal },
                        preemptActive: true,
                      },
                    };
                  });
                }}
              />
            </label>
          </div>
        </>
      )}

      {selectedNode.kind === 'conveyor' && (
        <div className="dt-exp-form">
          <label className="dt-field">
            <span>Length (m)</span>
            <input
              type="number"
              min={0.5}
              step={0.5}
              value={selectedNode.length}
              onChange={(e) => {
                const length = Math.max(0.5, Number(e.target.value));
                if (Number.isFinite(length)) {
                  patchNode((n) => (n.kind === 'conveyor' ? { ...n, length } : n));
                }
              }}
            />
          </label>
          <label className="dt-field">
            <span>Speed (m/s)</span>
            <input
              type="number"
              min={0.1}
              step={0.1}
              value={selectedNode.speed}
              onChange={(e) => {
                const speed = Math.max(0.1, Number(e.target.value));
                if (Number.isFinite(speed)) {
                  patchNode((n) => (n.kind === 'conveyor' ? { ...n, speed } : n));
                }
              }}
            />
          </label>
          <label className="dt-library-check" style={{ gridColumn: '1 / -1' }}>
            <input
              type="checkbox"
              checked={selectedNode.accumulating}
              onChange={(e) => {
                const accumulating = e.target.checked;
                patchNode((n) => (n.kind === 'conveyor' ? { ...n, accumulating } : n));
              }}
            />
            <span>Accumulating conveyor</span>
          </label>
        </div>
      )}

      {selectedNode.kind === 'rotaryTable' && (
        <>
          <div className="dt-exp-form">
            <label className="dt-field">
              <span>Stations</span>
              <input
                type="number"
                min={2}
                max={24}
                value={selectedNode.stations}
                onChange={(e) => {
                  const stations = Math.max(2, Math.trunc(Number(e.target.value)));
                  if (Number.isFinite(stations)) {
                    patchNode((n) => (n.kind === 'rotaryTable' ? { ...n, stations } : n));
                  }
                }}
              />
            </label>
            <label className="dt-field">
              <span>Index Time (s)</span>
              <input
                type="number"
                min={0.1}
                step={0.1}
                value={selectedNode.indexTime}
                onChange={(e) => {
                  const indexTime = Math.max(0.1, Number(e.target.value));
                  if (Number.isFinite(indexTime)) {
                    patchNode((n) => (n.kind === 'rotaryTable' ? { ...n, indexTime } : n));
                  }
                }}
              />
            </label>
          </div>
          <DistributionEditor
            label="Dwell Time"
            spec={selectedNode.dwellTime}
            onChange={(dwellTime) =>
              patchNode((n) => (n.kind === 'rotaryTable' ? { ...n, dwellTime } : n))
            }
          />
        </>
      )}

      {selectedNode.kind === 'combiner' && (
        <>
          <div className="dt-exp-form">
            <label className="dt-field">
              <span>Batch Size</span>
              <input
                type="number"
                min={1}
                value={selectedNode.batchSize}
                onChange={(e) => {
                  const batchSize = Math.max(1, Math.trunc(Number(e.target.value)));
                  if (Number.isFinite(batchSize)) {
                    patchNode((n) => (n.kind === 'combiner' ? { ...n, batchSize } : n));
                  }
                }}
              />
            </label>
          </div>
          <DistributionEditor
            label="Process Time"
            spec={selectedNode.processTime}
            onChange={(processTime) =>
              patchNode((n) => (n.kind === 'combiner' ? { ...n, processTime } : n))
            }
          />
        </>
      )}

      {selectedNode.kind === 'separator' && (
        <>
          <div className="dt-exp-form">
            <label className="dt-field">
              <span>Split Count</span>
              <input
                type="number"
                min={1}
                value={selectedNode.splitCount}
                onChange={(e) => {
                  const splitCount = Math.max(1, Math.trunc(Number(e.target.value)));
                  if (Number.isFinite(splitCount)) {
                    patchNode((n) => (n.kind === 'separator' ? { ...n, splitCount } : n));
                  }
                }}
              />
            </label>
          </div>
          <DistributionEditor
            label="Process Time"
            spec={selectedNode.processTime}
            onChange={(processTime) =>
              patchNode((n) => (n.kind === 'separator' ? { ...n, processTime } : n))
            }
          />
        </>
      )}

      {selectedNode.kind === 'logic' && (
        <div className="dt-exp-form">
          {(selectedNode.logicType === 'Batch' ||
            selectedNode.logicType === 'Split' ||
            selectedNode.logicType === 'AcquireResource' ||
            selectedNode.logicType === 'ReleaseResource') && (
            <label className="dt-field">
              <span>Quantity</span>
              <input
                type="number"
                min={1}
                value={selectedNode.quantity ?? 1}
                onChange={(e) => {
                  const quantity = Math.max(1, Math.trunc(Number(e.target.value)));
                  if (Number.isFinite(quantity)) {
                    patchNode((n) => (n.kind === 'logic' ? { ...n, quantity } : n));
                  }
                }}
              />
            </label>
          )}
          {(selectedNode.logicType === 'AcquireResource' ||
            selectedNode.logicType === 'ReleaseResource') && (
            <label className="dt-field">
              <span>Resource Pool</span>
              <select
                className="dt-select"
                value={selectedNode.poolId ?? ''}
                onChange={(e) => {
                  const poolId = e.target.value;
                  patchNode((n) => (n.kind === 'logic' ? { ...n, poolId } : n));
                }}
              >
                {document.resources.map((pool) => (
                  <option key={pool.id} value={pool.id}>
                    {pool.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {selectedNode.kind !== 'sink' && (
        <div className="dt-chart-block">
          <h3 className="dt-chart-title">Outgoing Connections ({outgoingEdges.length})</h3>
          {outgoingEdges.map((edge) => {
            const targetName = document.nodes.find((n) => n.id === edge.to)?.name ?? edge.to;
            return (
              <div key={edge.id} className="dt-edge-row">
                <span>→ {targetName}</span>
                <button
                  type="button"
                  className="dt-btn"
                  onClick={() => editDocument((doc) => removeFlowElements(doc, [], [edge.id]))}
                >
                  Remove
                </button>
              </div>
            );
          })}
          {connectableTargets.length > 0 && (
            <div className="dt-edge-add">
              <select
                className="dt-select"
                aria-label="Connect to station"
                value={effectiveTarget}
                onChange={(e) => setConnectTargetId(e.target.value)}
              >
                {connectableTargets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="dt-btn"
                onClick={() => {
                  if (effectiveTarget) {
                    editDocument((doc) => connectFlowEdge(doc, selectedNode.id, effectiveTarget));
                  }
                }}
              >
                Add Connection
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
