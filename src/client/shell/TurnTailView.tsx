import { memo, useCallback, useMemo, useSyncExternalStore } from 'react'
import {
  createEffectiveFileOpener,
  type HostOpenFile,
  type WorkspaceFileOpener,
} from '../file-opener.tsx'
import { useShellMessages } from '../i18n.ts'
import { LazySurfaceGroupView } from './LazySurfaceGroupView.tsx'
import type { SurfaceActionCallback } from '../runtime/SurfaceView.tsx'
import type { ChatExternalStore } from './ToolView.tsx'
import { isTurnOpenInSnapshot, resolveTurnTailBatch } from './turn-surfaces.ts'

export interface TurnTailViewProps {
  readonly turn: {
    readonly turn: number
    readonly status?: string
  }
  readonly seq: number
  readonly sessionId?: string | undefined
  readonly chatStore?: ChatExternalStore | undefined
  readonly sendAction?: SurfaceActionCallback | undefined
  readonly openFile?: HostOpenFile | undefined
  readonly openWorkspaceFile?: WorkspaceFileOpener | undefined
}

const NOOP_SUBSCRIBE = () => () => {}

export const A2uiTurnTailView = memo(function A2uiTurnTailView({
  turn,
  sessionId,
  chatStore,
  sendAction,
  openFile,
  openWorkspaceFile,
}: TurnTailViewProps) {
  const effectiveOpenFile = useMemo(
    () => createEffectiveFileOpener(openFile, openWorkspaceFile),
    [openFile, openWorkspaceFile],
  )
  const msg = useShellMessages()
  const subscribe = useCallback(
    (listener: () => void) => (chatStore ? chatStore.subscribe(listener) : NOOP_SUBSCRIBE()),
    [chatStore],
  )
  const getSnapshot = useCallback(() => chatStore?.getSnapshot(), [chatStore])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const turnOpen =
    turn.status !== undefined ? turn.status !== 'closed' : isTurnOpenInSnapshot(snapshot, turn.turn)

  const batch = useMemo(
    () => (turnOpen ? null : resolveTurnTailBatch(snapshot, turn.turn)),
    [snapshot, turn.turn, turnOpen],
  )

  if (turnOpen || batch === null || batch.messages.length === 0) return null

  return (
    <div data-a2ui-turn-tail={turn.turn} data-superseded={batch.superseded || undefined}>
      <LazySurfaceGroupView
        messages={batch.messages}
        visibleSurfaceIds={batch.visibleSurfaceIds}
        readOnlySurfaceIds={batch.supersededSurfaceIds}
        title={batch.title}
        surfaceTitles={batch.surfaceTitles}
        sessionId={sessionId}
        streaming={false}
        readOnly={batch.allSuperseded}
        readOnlyLabel={msg.readOnlySnapshot}
        handoffRole="settled"
        onAction={sendAction}
        openWorkspaceFile={effectiveOpenFile}
      />
    </div>
  )
})
