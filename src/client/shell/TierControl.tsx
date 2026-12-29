import { memo, useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useShellMessages } from '../i18n.ts'
import {
  dismissCommandNotice,
  getA2uiEnabledRevision,
  getCommandNotice,
  getComposerToggleDisplay,
  getDefaultA2uiEnabled,
  getLastAppliedCommandSeq,
  reconcileLatestA2uiCommand,
  resolveEffectiveA2uiEnabled,
  setA2uiEnabled,
  subscribeA2uiEnabled,
  subscribeCommandNotice,
  subscribeComposerToggleDisplay,
} from '../persistence.ts'
import css from './TierControl.module.css'
import type { ChatExternalStore } from './ToolView.tsx'
import { isChatTimelineActive, resolveLatestA2uiCommandState } from './turn-surfaces.ts'
import { useDarkTheme } from '../theme.ts'
import { DshToast, DshTooltip, DshWarningIcon } from '../ui/primitives.tsx'

export interface A2uiTierControlProps {
  readonly sessionId?: string | undefined
  readonly chatStore?: ChatExternalStore | undefined
  readonly syncHostEnabled?: ((enabled: boolean) => Promise<boolean>) | undefined
}

const NOOP_UNSUBSCRIBE = () => {}
const STARBURST_RAYS = ['M12 2.2V21.8', 'M2.2 12H21.8', 'M5.1 5.1L18.9 18.9', 'M18.9 5.1L5.1 18.9'] as const
const CLAUDE_ICON_14 = (
  <svg
    className={css.starburst}
    width={14}
    height={14}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={3}
    strokeLinecap="round"
    aria-hidden="true"
    focusable="false"
  >
    {STARBURST_RAYS.map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
)
const WARNING_ICON_16 = <DshWarningIcon size={16} />

export const A2uiTierControl = memo(function A2uiTierControl({
  sessionId,
  chatStore,
  syncHostEnabled,
}: A2uiTierControlProps) {
  const [busyBySession, setBusyBySession] = useState<Readonly<Record<string, number>>>({})
  const reqSeqBySessionRef = useRef<Map<string, number>>(new Map())
  const globalDefaultReqSeqRef = useRef(0)
  const sessionKey = sessionId ?? '__global__'
  const busy = Object.hasOwn(busyBySession, sessionKey)

  useSyncExternalStore<number>(subscribeA2uiEnabled, getA2uiEnabledRevision, getA2uiEnabledRevision)
  const displayMode = useSyncExternalStore(
    subscribeComposerToggleDisplay,
    getComposerToggleDisplay,
    getComposerToggleDisplay,
  )

  const getNotice = useCallback(() => getCommandNotice(sessionId), [sessionId])
  const notice = useSyncExternalStore(subscribeCommandNotice, getNotice, getNotice)

  const subscribeChat = useCallback(
    (listener: () => void) => {
      if (!chatStore) return NOOP_UNSUBSCRIBE
      const syncFromChat = () => {
        const snap = chatStore.getSnapshot()
        reconcileLatestA2uiCommand(sessionId, resolveLatestA2uiCommandState(snap))
        if (isChatTimelineActive(snap) && getCommandNotice(sessionId) !== null) {
          dismissCommandNotice(sessionId)
        }
      }
      syncFromChat()
      return chatStore.subscribe(() => {
        syncFromChat()
        listener()
      })
    },
    [chatStore, sessionId],
  )
  const getChatSnapshot = useCallback(() => chatStore?.getSnapshot(), [chatStore])
  const chatSnapshot = useSyncExternalStore(subscribeChat, getChatSnapshot, getChatSnapshot)
  const chatActive = useMemo(() => isChatTimelineActive(chatSnapshot), [chatSnapshot])
  const latestCommand = useMemo(() => resolveLatestA2uiCommandState(chatSnapshot), [chatSnapshot])

  const enabled = resolveEffectiveA2uiEnabled(sessionId, latestCommand)
  const visibleNotice = notice !== null && !chatActive ? notice : null

  const handleDismissNotice = useCallback(() => {
    dismissCommandNotice(sessionId, notice?.seq)
  }, [notice?.seq, sessionId])

  const handleToggle = useCallback(() => {
    const prev = enabled
    const prevDefault = getDefaultA2uiEnabled()
    const next = !prev
    const targetSessionId = sessionId
    const targetKey = targetSessionId ?? '__global__'
    const cmdSeq = latestCommand?.seq
    setA2uiEnabled(targetSessionId, next, cmdSeq, true)
    if (!syncHostEnabled) return
    const reqId = (reqSeqBySessionRef.current.get(targetKey) ?? 0) + 1
    reqSeqBySessionRef.current.set(targetKey, reqId)
    const defaultReqId = ++globalDefaultReqSeqRef.current
    const prevWatermark = getLastAppliedCommandSeq(targetSessionId)
    setBusyBySession((cur) => ({ ...cur, [targetKey]: reqId }))
    const rollback = () => {
      const curWatermark = getLastAppliedCommandSeq(targetSessionId)
      const supersededByCommand = curWatermark > Math.max(prevWatermark, cmdSeq ?? -1)
      if (!supersededByCommand && globalDefaultReqSeqRef.current === defaultReqId) {
        setA2uiEnabled(undefined, prevDefault, undefined, true)
      }
      if (reqSeqBySessionRef.current.get(targetKey) !== reqId || supersededByCommand) return
      if (targetSessionId) {
        setA2uiEnabled(targetSessionId, prev, cmdSeq, false)
      }
    }
    void syncHostEnabled(next)
      .then(
        (ok) => {
          if (!ok) rollback()
        },
        () => {
          rollback()
        },
      )
      .finally(() => {
        setBusyBySession((cur) => {
          if (cur[targetKey] !== reqId) return cur
          const copy = { ...cur }
          delete copy[targetKey]
          return copy
        })
      })
  }, [enabled, latestCommand?.seq, sessionId, syncHostEnabled])

  const msg = useShellMessages()
  const dark = useDarkTheme()
  const tooltip = enabled ? msg.toggleOnTooltip : msg.toggleOffTooltip

  const toastNode =
    visibleNotice !== null ? (
      <DshToast
        key={visibleNotice.seq}
        text={visibleNotice.text}
        tone={visibleNotice.kind === 'success' ? 'success' : undefined}
        icon={visibleNotice.kind === 'error' ? WARNING_ICON_16 : undefined}
        onDone={handleDismissNotice}
      />
    ) : null

  if (displayMode === 'hidden') {
    return toastNode
  }

  const triggerClass = [
    css.trigger,
    enabled ? css.triggerOn : css.triggerOff,
    dark ? 'a2ui-dark' : 'a2ui-light',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      <DshTooltip label={tooltip}>
        <button
          type="button"
          className={triggerClass}
          aria-label={tooltip}
          aria-pressed={enabled}
          disabled={busy}
          data-a2ui-toggle=""
          data-display={displayMode}
          data-enabled={enabled ? 'true' : 'false'}
          onClick={handleToggle}
        >
          <span className={css.triggerIcon} aria-hidden="true">
            {CLAUDE_ICON_14}
          </span>
        </button>
      </DshTooltip>
      {toastNode}
    </>
  )
})
