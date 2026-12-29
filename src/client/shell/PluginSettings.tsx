import * as HostPrimitives from '@deepseek-ai/dsh-client-ui-primitives'
import { memo, useId, useMemo, useSyncExternalStore } from 'react'
import { useShellMessages } from '../i18n.ts'
import {
  type ComposerToggleDisplay,
  getComposerToggleDisplay,
  setComposerToggleDisplay,
  subscribeComposerToggleDisplay,
} from '../persistence.ts'
import css from './PluginSettings.module.css'

const hostPrimitives = HostPrimitives as Record<string, unknown>

export const A2uiPluginSettings = memo(function A2uiPluginSettings() {
  const displayMode = useSyncExternalStore(
    subscribeComposerToggleDisplay,
    getComposerToggleDisplay,
    getComposerToggleDisplay,
  )
  const msg = useShellMessages()
  const controlId = useId()

  const options = useMemo(
    () =>
      [
        { value: 'full', label: msg.settingsComposerToggleFull },
        { value: 'icon', label: msg.settingsComposerToggleIcon },
        { value: 'hidden', label: msg.settingsComposerToggleHidden },
      ] as const satisfies readonly {
        readonly value: ComposerToggleDisplay
        readonly label: string
      }[],
    [
      msg.settingsComposerToggleFull,
      msg.settingsComposerToggleIcon,
      msg.settingsComposerToggleHidden,
    ],
  )

  const HostSeg = hostPrimitives.SegmentedControl as
    | typeof HostPrimitives.SegmentedControl
    | undefined
  const hasHostSeg =
    typeof HostSeg === 'function' || (typeof HostSeg === 'object' && HostSeg !== null)

  return (
    <div className={css.root} data-a2ui-plugin-settings="">
      <div className={css.row}>
        <div className={css.meta}>
          <div className={css.title}>{msg.settingsComposerToggleTitle}</div>
          <p className={css.desc}>{msg.settingsComposerToggleDesc}</p>
        </div>
        {hasHostSeg ? (
          <HostSeg
            id={controlId}
            value={displayMode}
            options={options}
            onChange={setComposerToggleDisplay}
            label={msg.settingsComposerToggleTitle}
            className={css.ctrl}
          />
        ) : (
          <div
            id={controlId}
            role="radiogroup"
            aria-label={msg.settingsComposerToggleTitle}
            className={`${css.group} ${css.ctrl}`}
          >
            {options.map((opt) => {
              const active = opt.value === displayMode
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-option={opt.value}
                  className={css.opt}
                  onClick={() => {
                    if (!active) setComposerToggleDisplay(opt.value)
                  }}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
})
