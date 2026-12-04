import { memo, useCallback, useSyncExternalStore, type ReactNode } from 'react'

import {
  RUNTIME_LOAD_ERROR_SENTINEL,
  getRuntimeChunkSnapshot,
  getRuntimeChunkStateServerSnapshot,
  retryRuntimeChunk,
  subscribeRuntimeChunk,
} from '../chunk-loader.ts'

interface FenceProps {
  readonly lang: string
  readonly code: string
  readonly streaming?: boolean
}

const ERROR_STYLE: React.CSSProperties = {
  color: 'var(--dsw-alias-state-error-primary)',
  fontSize: 12,
}
const LOADING_STYLE: React.CSSProperties = {
  color: 'var(--dsw-alias-label-secondary)',
  fontSize: 12,
}
const RETRY_STYLE: React.CSSProperties = {
  color: 'var(--dsw-alias-state-error-primary)',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  textDecoration: 'underline',
  fontSize: 12,
}

function useArchGraphRuntimeState() {
  const subscribe = useCallback(
    (listener: () => void) => subscribeRuntimeChunk(true, listener),
    [],
  )
  return useSyncExternalStore(
    subscribe,
    getRuntimeChunkSnapshot,
    getRuntimeChunkStateServerSnapshot,
  )
}

export const ArchGraphFence = memo(function ArchGraphFence(props: FenceProps): ReactNode {
  const state = useArchGraphRuntimeState()
  if (state.error !== null) {
    return (
      <div role="alert" style={ERROR_STYLE}>
        <span>
          {state.error === RUNTIME_LOAD_ERROR_SENTINEL
            ? '架构图渲染器加载失败'
            : `架构图渲染器加载失败：${state.error}`}
        </span>{' '}
        <button type="button" style={RETRY_STYLE} onClick={retryRuntimeChunk}>
          重试
        </button>
      </div>
    )
  }
  if (state.chunk === null) {
    return (
      <div role="status" aria-busy="true" style={LOADING_STYLE}>
        {'架构图渲染器加载中…'}
      </div>
    )
  }
  const Impl = state.chunk.ArchGraphFenceRuntime
  return <Impl lang={props.lang} code={props.code} streaming={props.streaming} />
})
