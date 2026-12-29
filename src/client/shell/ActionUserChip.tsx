import { memo, useState } from 'react'
import css from './ActionUserChip.module.css'
import {
  A2UI_ACTION_NODE_ID,
  a2uiActionUserTextRule,
  matchA2uiActionUserText,
  type ParsedA2uiActionData,
} from '../action-protocol.ts'
import { useShellMessages } from '../i18n.ts'
import { DshCheckIcon, DshChevronDownIcon, DshChevronUpIcon } from '../ui/primitives.tsx'

export {
  A2UI_ACTION_NODE_ID,
  a2uiActionUserTextRule,
  matchA2uiActionUserText,
  type ParsedA2uiActionData,
}

function prettyJsonOrRaw(raw: string | null): string | null {
  if (!raw) return null
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export interface A2uiActionUserChipProps {
  readonly node: {
    readonly id: string
    readonly start: number
    readonly end: number
    readonly data: ParsedA2uiActionData
  }
  readonly raw: string
  readonly interactive?: boolean
}

export const A2uiActionUserChip = memo(function A2uiActionUserChip({
  node,
  raw,
  interactive = true,
}: A2uiActionUserChipProps) {
  const msg = useShellMessages()
  const [expanded, setExpanded] = useState(false)
  const { surfaceId, summaryLabel, paramsText, dataModelText } = node.data
  const hasDetails = Boolean(paramsText || dataModelText)

  const detailContent = expanded
    ? [
        paramsText ? `${msg.chipParamsHeading}\n${prettyJsonOrRaw(paramsText)}` : null,
        dataModelText ? `${msg.chipStateHeading}\n${prettyJsonOrRaw(dataModelText)}` : null,
      ]
        .filter(Boolean)
        .join('\n\n')
    : ''

  return (
    <span className={css.wrapper} data-a2ui-action-chip="" title={interactive ? undefined : raw}>
      <span className={css.chip}>
        <span className={css.iconBadge} aria-hidden="true">
          <DshCheckIcon size={11} />
        </span>
        <span className={css.label}>{msg.chipSubmitted(summaryLabel)}</span>
        {surfaceId ? <span className={css.surfaceTag}>{surfaceId}</span> : null}
        {interactive && hasDetails ? (
          <button
            type="button"
            className={css.toggleBtn}
            aria-expanded={expanded}
            aria-label={expanded ? msg.chipHidePayload : msg.chipShowPayload}
            title={expanded ? msg.chipHidePayload : msg.chipShowPayload}
            onClick={(e) => {
              e.stopPropagation()
              setExpanded((v) => !v)
            }}
          >
            {expanded ? <DshChevronUpIcon size={12} /> : <DshChevronDownIcon size={12} />}
          </button>
        ) : null}
      </span>
      {interactive && expanded && detailContent ? (
        <span className={css.detailPane} data-a2ui-action-detail="">
          {detailContent}
        </span>
      ) : null}
    </span>
  )
})
