import { memo } from 'react'
import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react'
import { Clipboard } from 'lucide-react'
import type { EdgeRoute } from './edgeRouting'
import { handoffStage } from './handoffOverlay'
import type { Handoff, Relation } from './types'

export const relationLabels: Record<string, string> = {
  forward: 'Forward', message: 'Message', traffic: 'Traffic', request: 'Request', read: 'Read',
  wait: 'Wait', cancel: 'Cancel', create: 'Create', fork: 'Fork', link: 'Link', import: 'Import', artifact: 'Artifact',
}

export function relationKey(relation: Relation) {
  return JSON.stringify([relation.source, relation.target, relation.kind])
}

export function relationColor(kind: string) {
  if (kind === 'message' || kind === 'traffic') return '#70ddc5'
  if (kind === 'artifact') return '#ec9fea'
  if (kind === 'wait' || kind === 'cancel' || kind === 'request') return '#edba78'
  return '#bcb0fc'
}

type OverlayGeometry = {
  route: EdgeRoute
  emphasized: boolean
  activate: () => void
}

export type RelationEdgeType = Edge<OverlayGeometry & { relation: Relation; report?: string; jump: () => void }, 'relation'>
export type HandoffEdgeType = Edge<OverlayGeometry & { record: Handoff }, 'handoff'>
export const handoffColor = '#85b7ff'

export const RelationEdge = memo(function RelationEdge({
  id, data, markerEnd, style, interactionWidth,
}: EdgeProps<RelationEdgeType>) {
  if (!data) return null
  const { relation, route, emphasized, activate } = data

  const { labelX, labelY, path } = route

  const label = relationLabels[relation.kind] ?? relation.kind
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth} />
      <EdgeLabelRenderer>
        <div className={`canvas-relation-badge nopan nodrag${emphasized ? ' is-emphasized' : ''}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, color: relationColor(relation.kind) }}>
          <button type="button" className="relation-open"
          title={`${label} · ${relation.count.toLocaleString()} · Open evidence`}
          aria-label={`Open ${label.toLowerCase()} evidence (${relation.count.toLocaleString()})`}
          data-testid="graph-relation" data-relation-kind={relation.kind}
          data-relation-source={relation.source} data-relation-target={relation.target}
          onClick={event => { event.stopPropagation(); activate() }}>
          <span>{label}</span><span className="canvas-relation-count">{relation.count.toLocaleString()}</span>
          </button>
          {data.report && <button type="button" className="wait-jump" data-testid="wait-jump"
            onClick={e => { e.stopPropagation(); data.jump() }}>{data.report} ↗</button>}
        </div>
      </EdgeLabelRenderer>
    </>
  )
})

export const HandoffEdge = memo(function HandoffEdge({
  id, data, markerEnd, style, interactionWidth,
}: EdgeProps<HandoffEdgeType>) {
  if (!data) return null
  const { record, route, emphasized, activate } = data
  const { labelX, labelY, path } = route
  const stage = handoffStage(record)
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth} />
      <EdgeLabelRenderer>
        <button type="button" className={`canvas-relation-badge canvas-handoff-badge nopan nodrag${emphasized ? ' is-emphasized' : ''}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          title={`Recorded handoff · ${stage}`} aria-label={`Handoff: ${stage}`}
          data-testid="graph-handoff" data-handoff-stage={stage}
          data-handoff-source={record.source} data-handoff-target={record.target}
          onClick={event => { event.stopPropagation(); activate() }}>
          <Clipboard size={10} aria-hidden="true" />
          <span>{stage}</span>
        </button>
      </EdgeLabelRenderer>
    </>
  )
})
