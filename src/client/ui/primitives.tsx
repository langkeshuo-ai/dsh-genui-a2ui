import type {
  ButtonVariant,
  JsonTreeLabels,
  MarkdownLabels,
  MenuItem,
  SegmentedControlOption,
  SegmentedTab,
  TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import * as HostPrimitives from '@deepseek-ai/dsh-client-ui-primitives'
import {
  type ButtonHTMLAttributes,
  cloneElement,
  Fragment,
  forwardRef,
  type InputHTMLAttributes,
  isValidElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { RUNTIME_MESSAGES, type UiLocale } from '../../shared/i18n.ts'
import { escapeCurrencyDollarsForMarkdown } from '../../shared/markdown-currency.ts'
import {
  copyTextToClipboard,
  useAutoDismissTimer,
  useDialogFocus,
  useEscapeKey,
  usePortalPopover,
  useTransientFlag,
} from '../dom-hooks.ts'
import { useRuntimeMessages, useUiLocale } from '../i18n.ts'
import { useDarkTheme } from '../theme.ts'

export type {
  ButtonVariant,
  JsonTreeLabels,
  MarkdownLabels,
  MenuItem,
  SegmentedControlOption,
  SegmentedTab,
  TagTone,
}

export function getJsonTreeLabels(locale: UiLocale): JsonTreeLabels {
  const msg = RUNTIME_MESSAGES[locale]
  return {
    copyValue: msg.copyValue,
    copyJson: msg.copyJson,
    copyPath: msg.copyPath,
    copyPrettyJson: msg.copyPrettyJson,
    copyCompactJson: msg.copyCompactJson,
    copied: msg.copied,
    copyFailed: msg.copyFailed,
    collapseNode: msg.collapseNode,
    expandNode: msg.expandNode,
    copyButtonTitle: msg.moreCopyOptions,
  }
}

export function getMarkdownLabels(locale: UiLocale): MarkdownLabels {
  const msg = RUNTIME_MESSAGES[locale]
  return {
    code: {
      copyLabel: msg.copy,
      copiedLabel: msg.copied,
      toolbarLabels: {
        codeLabel: msg.codeLabel,
        wrapLabel: msg.wrapLabel,
        unwrapLabel: msg.unwrapLabel,
      },
    },
    footnotes: msg.footnotes,
  }
}

export const DEFAULT_JSON_TREE_LABELS: JsonTreeLabels = /* @__PURE__ */ getJsonTreeLabels('zh')
export const DEFAULT_MARKDOWN_LABELS: MarkdownLabels = /* @__PURE__ */ getMarkdownLabels('zh')

function hasComponent(candidate: unknown): boolean {
  return typeof candidate === 'function' || (typeof candidate === 'object' && candidate !== null)
}

const raw = HostPrimitives as Record<string, unknown>

const FallbackButton = forwardRef<
  HTMLButtonElement,
  {
    variant?: ButtonVariant
    size?: 'md' | 'sm'
    icon?: ReactNode
    className?: string | undefined
    children?: ReactNode
  } & ButtonHTMLAttributes<HTMLButtonElement>
>(function FallbackButton(
  { variant = 'outline', size = 'md', icon, className, children, style, ...rest },
  ref,
) {
  const isPrimary = variant === 'primary'
  const isGhost = variant === 'ghost'
  return (
    <button
      ref={ref}
      type="button"
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: size === 'sm' ? 28 : 36,
        height: 'auto',
        padding: size === 'sm' ? '4px 10px' : '6px 14px',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        maxWidth: '100%',
        boxSizing: 'border-box',
        borderRadius: size === 'sm' ? 'var(--dsw-radius-sm, 8px)' : 'var(--dsw-radius-md, 10px)',
        border:
          isPrimary || isGhost
            ? 'none'
            : '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.28))',
        background: isPrimary
          ? 'var(--dsw-alias-button-primary-fill, #3b82f6)'
          : isGhost
            ? 'transparent'
            : 'var(--dsw-alias-bg-layer-2, transparent)',
        color: isPrimary
          ? 'var(--dsw-alias-label-primary-inverted, #ffffff)'
          : 'var(--dsw-alias-label-primary, inherit)',
        fontSize: 13,
        fontWeight: 500,
        cursor: rest.disabled ? 'not-allowed' : 'pointer',
        opacity: rest.disabled ? 0.5 : 1,
        ...style,
      }}
      {...rest}
    >
      {icon}
      {children}
    </button>
  )
})

export const DshButton = hasComponent(raw.Button) ? HostPrimitives.Button : FallbackButton

export function DshCheckbox(props: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
  title?: string | undefined
  className?: string | undefined
}) {
  if (hasComponent(raw.Checkbox)) {
    return <HostPrimitives.Checkbox {...props} />
  }
  return (
    <label
      title={props.title}
      className={props.className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        cursor: props.disabled ? 'not-allowed' : 'pointer',
      }}
    >
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>{props.label}</span>
    </label>
  )
}

export function DshSwitch(props: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
  title?: string | undefined
  className?: string | undefined
}) {
  if (hasComponent(raw.Switch)) {
    return <HostPrimitives.Switch {...props} />
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      title={props.title}
      disabled={props.disabled}
      className={props.className}
      onClick={() => {
        if (!props.disabled) props.onChange(!props.checked)
      }}
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        width: 38,
        height: 22,
        padding: 2,
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.28))',
        background: props.checked
          ? 'var(--dsw-alias-state-business-primary, #3b82f6)'
          : 'var(--dsw-alias-bg-layer-3, rgba(128,128,128,0.2))',
        cursor: props.disabled ? 'not-allowed' : 'pointer',
        opacity: props.disabled ? 0.5 : 1,
        flexShrink: 0,
      }}
    >
      <span
        style={{
          width: 16,
          height: 16,
          borderRadius: '50%',
          background: '#ffffff',
          transform: props.checked ? 'translateX(16px)' : 'translateX(0px)',
          transition: 'transform 0.16s ease',
        }}
      />
    </button>
  )
}

const FallbackInput = /* @__PURE__ */ forwardRef<
  HTMLInputElement,
  { icon?: ReactNode; className?: string } & InputHTMLAttributes<HTMLInputElement>
>(function FallbackInput({ icon, className, style, ...rest }, ref) {
  return (
    <span
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        width: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
      }}
    >
      {icon}
      <input
        ref={ref}
        style={{
          flex: 1,
          minWidth: 0,
          width: '100%',
          boxSizing: 'border-box',
          height: 34,
          padding: '0 10px',
          borderRadius: 'var(--dsw-radius-sm, 8px)',
          border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.28))',
          background: 'var(--dsw-alias-bg-layer-1, transparent)',
          color: 'var(--dsw-alias-label-primary, inherit)',
          fontSize: 13,
          ...style,
        }}
        {...rest}
      />
    </span>
  )
})

export const DshInput = /* @__PURE__ */ (() =>
  hasComponent(raw.Input) ? HostPrimitives.Input : FallbackInput)()

export function DshPill(
  props: {
    active?: boolean
    className?: string | undefined
    children?: ReactNode
  } & ButtonHTMLAttributes<HTMLButtonElement>,
) {
  if (hasComponent(raw.Pill)) {
    return <HostPrimitives.Pill {...props} />
  }
  const { active, children, style, ...rest } = props
  return (
    <button
      type="button"
      style={{
        padding: '4px 10px',
        borderRadius: 999,
        fontSize: 12,
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.28))',
        background: active ? 'var(--dsw-alias-state-business-primary, #3b82f6)' : 'transparent',
        color: active ? 'var(--dsw-alias-label-primary-inverted, #fff)' : 'inherit',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        ...style,
      }}
      {...rest}
    >
      {children}
    </button>
  )
}

export function DshTag(props: {
  tone?: TagTone
  className?: string | undefined
  children?: ReactNode
}) {
  if (hasComponent(raw.Tag)) {
    return <HostPrimitives.Tag {...props} />
  }
  return (
    <span
      className={props.className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '2px 8px',
        borderRadius: 6,
        fontSize: 12,
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.28))',
      }}
    >
      {props.children}
    </span>
  )
}

function nextRovingIndex(
  key: string,
  cur: number,
  len: number,
  axis: 'h' | 'v' | 'both',
): number | null {
  if (len <= 0) return null
  if (key === 'Home') return 0
  if (key === 'End') return len - 1
  const isNext = (axis !== 'v' && key === 'ArrowRight') || (axis !== 'h' && key === 'ArrowDown')
  const isPrev = (axis !== 'v' && key === 'ArrowLeft') || (axis !== 'h' && key === 'ArrowUp')
  if (isNext) return cur < 0 ? 0 : (cur + 1) % len
  if (isPrev) return cur < 0 ? len - 1 : (cur - 1 + len) % len
  return null
}

export function DshSegmentedTabs<Value extends string = string>(props: {
  items: readonly [SegmentedTab<Value>, ...SegmentedTab<Value>[]]
  value: Value
  onChange: (value: Value) => void
  label: string
  className?: string | undefined
  size?: 'sm' | 'md' | undefined
}) {
  if (hasComponent(raw.SegmentedTabs)) {
    const HostTabs = HostPrimitives.SegmentedTabs
    return <HostTabs {...props} />
  }
  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const curIdx = props.items.findIndex((i) => i.value === props.value)
    const nextIdx = nextRovingIndex(e.key, curIdx, props.items.length, 'h')
    if (nextIdx === null) return
    e.preventDefault()
    const nextItem = props.items[nextIdx]
    if (!nextItem) return
    props.onChange(nextItem.value)
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx]?.focus()
  }
  return (
    <div
      role="tablist"
      aria-label={props.label}
      className={props.className}
      onKeyDown={handleTabKeyDown}
      style={{
        display: 'flex',
        gap: 4,
        overflowX: 'auto',
        maxWidth: '100%',
        padding: 3,
        boxSizing: 'border-box',
        borderRadius: 'var(--dsw-radius-md, 10px)',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.1))',
      }}
    >
      {props.items.map((item, idx) => {
        const hasMatch = props.items.some((it) => it.value === props.value)
        const selected = item.value === props.value
        return (
          <button
            key={item.value}
            id={item.id}
            role="tab"
            type="button"
            tabIndex={selected || (!hasMatch && idx === 0) ? 0 : -1}
            aria-selected={selected}
            aria-controls={item.panelId}
            onClick={() => props.onChange(item.value)}
            style={{
              whiteSpace: 'nowrap',
              flexShrink: 0,
              padding: props.size === 'sm' ? '4px 10px' : '6px 12px',
              borderRadius: 'var(--dsw-radius-sm, 7px)',
              border: 'none',
              fontSize: props.size === 'sm' ? 12 : 13,
              fontWeight: selected ? 600 : 400,
              background: selected
                ? 'var(--dsw-alias-bg-layer-1, light-dark(#ffffff, #2a2d36))'
                : 'transparent',
              color: selected
                ? 'var(--dsw-alias-label-primary, inherit)'
                : 'var(--dsw-alias-label-secondary, inherit)',
              cursor: 'pointer',
            }}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

export function DshSegmentedControl<Value extends string = string>(props: {
  id: string
  value: Value
  options: readonly SegmentedControlOption<Value>[]
  onChange: (next: Value) => void
  label: string
  disabled?: boolean
  className?: string | undefined
}) {
  if (hasComponent(raw.SegmentedControl)) {
    return <HostPrimitives.SegmentedControl {...props} />
  }
  const hasSelected = props.options.some(
    (opt) => opt.value === props.value && !(props.disabled || opt.disabled),
  )
  const firstEnabledIdx = props.options.findIndex((opt) => !(props.disabled || opt.disabled))
  const handleRadioKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (props.disabled) return
    const enabled = props.options
      .map((opt, idx) => ({ opt, idx }))
      .filter((entry) => !entry.opt.disabled)
    const curPos = enabled.findIndex((entry) => entry.opt.value === props.value)
    const nextPos = nextRovingIndex(e.key, curPos, enabled.length, 'both')
    if (nextPos === null) return
    e.preventDefault()
    const target = enabled[nextPos]
    if (!target) return
    props.onChange(target.opt.value)
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[target.idx]?.focus()
  }
  return (
    <div
      id={props.id}
      role="radiogroup"
      aria-label={props.label}
      className={props.className}
      onKeyDown={handleRadioKeyDown}
      style={{
        display: 'inline-grid',
        gridAutoFlow: 'column',
        gridAutoColumns: 'minmax(0, 1fr)',
        gap: 4,
        width: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
        padding: 3,
        borderRadius: 'var(--dsw-radius-md, 10px)',
        background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.12))',
        border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.2))',
      }}
    >
      {props.options.map((opt, idx) => {
        const active = opt.value === props.value
        const isDisabled = Boolean(props.disabled || opt.disabled)
        const tabIdx = isDisabled
          ? -1
          : active || (!hasSelected && idx === firstEnabledIdx)
            ? 0
            : -1
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            tabIndex={tabIdx}
            aria-checked={active}
            disabled={isDisabled}
            title={opt.title ?? opt.label}
            onClick={() => {
              if (!isDisabled) props.onChange(opt.value)
            }}
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              padding: '5px 10px',
              borderRadius: 'var(--dsw-radius-sm, 7px)',
              border: 'none',
              fontSize: 12,
              fontWeight: active ? 600 : 400,
              background: active
                ? 'var(--dsw-alias-state-business-primary, #3b82f6)'
                : 'transparent',
              color: active
                ? 'var(--a2ui-on-accent, light-dark(#ffffff, #0b1220))'
                : 'var(--dsw-alias-label-secondary, inherit)',
              cursor: isDisabled ? 'not-allowed' : 'pointer',
              opacity: isDisabled ? 0.5 : 1,
            }}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function DshModal(props: {
  open: boolean
  onClose: () => void
  title: string
  closeLabel: string
  children?: ReactNode
  footer?: ReactNode
}) {
  const hasHostModal = hasComponent(raw.Modal)
  const dark = useDarkTheme()
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const backdropDownRef = useRef(false)
  useEscapeKey(!hasHostModal && props.open, props.onClose)
  useDialogFocus(!hasHostModal && props.open, dialogRef)
  if (hasHostModal) {
    const HostModal = HostPrimitives.Modal
    const themeCls = dark ? 'a2ui-dark' : 'a2ui-light'
    return (
      <HostModal
        {...props}
        footer={
          props.footer !== undefined ? (
            <div data-a2ui-overlay="" className={themeCls} style={{ display: 'contents' }}>
              {props.footer}
            </div>
          ) : undefined
        }
      >
        <div data-a2ui-overlay="" className={themeCls} style={{ display: 'contents' }}>
          {props.children}
        </div>
      </HostModal>
    )
  }
  if (!props.open || typeof document === 'undefined') return null
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={props.title}
      data-a2ui-overlay=""
      data-a2ui-managed-overlay=""
      className={dark ? 'a2ui-dark' : 'a2ui-light'}
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        e.stopPropagation()
        if (backdropDownRef.current && e.target === e.currentTarget) {
          props.onClose()
        }
        backdropDownRef.current = false
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 'var(--a2ui-z-modal, 1000)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--dsw-alias-bg-mask-1, rgba(0,0,0,0.45))',
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="a2ui-surface"
        onClick={(e) => e.stopPropagation()}
        style={{
          minWidth: 'min(320px, 92vw)',
          maxWidth: 'min(560px, 92vw)',
          maxHeight: '85vh',
          overflow: 'auto',
          boxSizing: 'border-box',
          containerType: 'inline-size',
          padding: 20,
          borderRadius: 'var(--dsw-radius-xl, 16px)',
          background: 'var(--dsw-alias-bg-base, light-dark(#ffffff, #18191e))',
          color: 'var(--dsw-alias-label-primary, inherit)',
          border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25))',
          outline: 'none',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
          }}
        >
          <strong style={{ fontSize: 15 }}>{props.title}</strong>
          <DshButton
            variant="ghost"
            size="sm"
            onClick={props.onClose}
            aria-label={props.closeLabel}
          >
            ✕
          </DshButton>
        </div>
        <div>{props.children}</div>
        {props.footer ? <div style={{ marginTop: 16 }}>{props.footer}</div> : null}
      </div>
    </div>,
    document.body,
  )
}

export function DshTooltip(props: { label: string; disabled?: boolean; children: ReactElement }) {
  if (props.disabled || props.label.trim() === '') return props.children
  if (hasComponent(raw.Tooltip)) {
    return (
      <HostPrimitives.Tooltip label={props.label} side="top" portal={true}>
        {props.children}
      </HostPrimitives.Tooltip>
    )
  }
  if (isValidElement(props.children) && props.children.type !== Fragment) {
    return cloneElement(props.children as ReactElement<{ title?: string }>, {
      title: props.label,
    })
  }
  return (
    <span title={props.label} style={{ display: 'contents' }}>
      {props.children}
    </span>
  )
}

export function DshMarkdown(props: {
  text: string
  variant?: 'body' | 'compact'
  streaming?: boolean
}) {
  const locale = useUiLocale()
  if (hasComponent(raw.MarkdownText)) {
    return (
      <HostPrimitives.MarkdownText
        text={escapeCurrencyDollarsForMarkdown(props.text)}
        variant={props.variant ?? 'compact'}
        streaming={props.streaming}
        omitHtml={true}
        labels={getMarkdownLabels(locale)}
      />
    )
  }
  return <div style={{ whiteSpace: 'pre-wrap' }}>{props.text}</div>
}

export function DshCodeBlock(props: { code: string; lang?: string; lineNumbers?: boolean }) {
  const locale = useUiLocale()
  const mdLabels = getMarkdownLabels(locale)
  if (hasComponent(raw.CodeBlock)) {
    return (
      <HostPrimitives.CodeBlock
        code={props.code}
        lang={props.lang}
        lineNumbers={props.lineNumbers}
        copyLabel={mdLabels.code.copyLabel}
        copiedLabel={mdLabels.code.copiedLabel}
        toolbarLabels={mdLabels.code.toolbarLabels}
      />
    )
  }
  return (
    <pre style={{ overflow: 'auto', padding: 12, borderRadius: 8, fontSize: 12 }}>
      <code>{props.code}</code>
    </pre>
  )
}

function FallbackJsonNode(props: {
  name?: string
  value: unknown
  depth: number
  expandedDepth: number
  copyable: boolean
  copyLabel: string
  expandLabel: string
  collapseLabel: string
}) {
  const { name, value, depth, expandedDepth, copyable, copyLabel, expandLabel, collapseLabel } =
    props
  const [open, setOpen] = useState(depth < expandedDepth)
  const [copied, markCopied] = useTransientFlag(1200)

  const handleCopy = (text: string) => {
    copyTextToClipboard(text, markCopied)
  }

  if (value === null || typeof value !== 'object') {
    const formatted = typeof value === 'string' ? JSON.stringify(value) : String(value)
    const color =
      typeof value === 'string'
        ? 'var(--dsw-alias-state-success-primary, #10b981)'
        : typeof value === 'number'
          ? 'var(--dsw-alias-state-business-primary, #3b82f6)'
          : typeof value === 'boolean'
            ? 'var(--dsw-alias-state-warn-primary, #f59e0b)'
            : 'var(--dsw-alias-label-tertiary, #9ca3af)'
    return (
      <div
        role="treeitem"
        aria-level={depth + 1}
        style={{
          display: 'flex',
          alignItems: 'baseline',
          gap: 6,
          paddingLeft: depth * 14,
          lineHeight: 1.6,
        }}
      >
        {name !== undefined ? (
          <span style={{ color: 'var(--dsw-alias-label-secondary, inherit)' }}>{name}:</span>
        ) : null}
        <span style={{ color, wordBreak: 'break-all' }}>{formatted}</span>
        {copyable ? (
          <button
            type="button"
            onClick={() => handleCopy(typeof value === 'string' ? value : formatted)}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,0.8))',
              fontSize: 11,
              cursor: 'pointer',
              padding: '0 4px',
            }}
          >
            {copied ? '✓' : copyLabel}
          </button>
        ) : null}
      </div>
    )
  }

  const isArr = Array.isArray(value)
  const entries = isArr
    ? value.map((item, idx) => [String(idx), item] as const)
    : Object.entries(value as Record<string, unknown>)
  const summary = isArr ? `Array(${entries.length})` : `{${entries.length}}`

  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={open}
      style={{
        fontFamily: 'var(--dsw-font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
        fontSize: 12,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          paddingLeft: depth * 14,
          lineHeight: 1.6,
        }}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-label={
            name !== undefined
              ? `${open ? collapseLabel : expandLabel} ${name}`
              : open
                ? collapseLabel
                : expandLabel
          }
          onClick={() => setOpen((v) => !v)}
          style={{
            border: 'none',
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary, inherit)',
            cursor: 'pointer',
            padding: 0,
            fontFamily: 'inherit',
            fontSize: 11,
          }}
        >
          {open ? '▾' : '▸'}
        </button>
        {name !== undefined ? (
          <span style={{ color: 'var(--dsw-alias-label-primary, inherit)', fontWeight: 500 }}>
            {name}:
          </span>
        ) : null}
        <span style={{ color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,0.85))' }}>
          {open ? (isArr ? '[' : '{') : summary}
        </span>
      </div>
      {open ? (
        <div role="group">
          {entries.map(([k, v]) => (
            <FallbackJsonNode
              key={k}
              name={isArr ? undefined : k}
              value={v}
              depth={depth + 1}
              expandedDepth={expandedDepth}
              copyable={copyable}
              copyLabel={copyLabel}
              expandLabel={expandLabel}
              collapseLabel={collapseLabel}
            />
          ))}
          <div
            style={{
              paddingLeft: depth * 14,
              color: 'var(--dsw-alias-label-tertiary, rgba(128,128,128,0.85))',
            }}
          >
            {isArr ? ']' : '}'}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function DshJsonTree(props: {
  data: unknown
  label: string
  expandedDepth?: number | undefined
  copyable?: boolean | undefined
  className?: string | undefined
}) {
  const locale = useUiLocale()
  const msg = useRuntimeMessages()
  const expandedDepth = props.expandedDepth ?? 2
  const copyable = props.copyable ?? true
  if (hasComponent(raw.JsonTree) && typeof props.data === 'object' && props.data !== null) {
    return (
      <HostPrimitives.JsonTree
        data={props.data as object | unknown[]}
        label={props.label}
        copyable={copyable}
        expandTopLevel={expandedDepth >= 1}
        collapsedStringLines={6}
        labels={getJsonTreeLabels(locale)}
        className={props.className}
      />
    )
  }
  return (
    <div role="tree" aria-label={props.label} className={props.className}>
      <FallbackJsonNode
        value={props.data}
        depth={0}
        expandedDepth={expandedDepth}
        copyable={copyable}
        copyLabel={msg.copy}
        expandLabel={msg.expandNode}
        collapseLabel={msg.collapseNode}
      />
    </div>
  )
}

function SvgIcon16(props: { size: number; className?: string | undefined; children: ReactNode }) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={props.className}
    >
      {props.children}
    </svg>
  )
}

export function DshSearchIcon({ size = 14 }: { size?: number }) {
  if (hasComponent(raw.IconSearchOutlineRegular)) {
    return <HostPrimitives.IconSearchOutlineRegular size={size} />
  }
  return (
    <SvgIcon16 size={size}>
      <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M10.5 10.5L13.5 13.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </SvgIcon16>
  )
}

export function DshChevronDownIcon({ size = 14 }: { size?: number }) {
  if (hasComponent(raw.IconChevronDownOutlineRegular)) {
    return <HostPrimitives.IconChevronDownOutlineRegular size={size} />
  }
  return (
    <SvgIcon16 size={size}>
      <path
        d="M4 6.2L8 10.2L12 6.2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </SvgIcon16>
  )
}

export function DshChevronUpIcon({ size = 14 }: { size?: number }) {
  if (hasComponent(raw.IconChevronUpOutlineRegular)) {
    return <HostPrimitives.IconChevronUpOutlineRegular size={size} />
  }
  return (
    <SvgIcon16 size={size}>
      <path
        d="M4 9.8L8 5.8L12 9.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </SvgIcon16>
  )
}

export function DshCheckIcon({ size = 13 }: { size?: number }) {
  if (hasComponent(raw.IconCheckOutlineRegular)) {
    return <HostPrimitives.IconCheckOutlineRegular size={size} />
  }
  return (
    <SvgIcon16 size={size}>
      <path
        d="M3.2 8.4L6.4 11.6L12.8 4.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </SvgIcon16>
  )
}

export function DshWarningIcon({ size = 15 }: { size?: number }) {
  if (hasComponent(raw.IconWarningOutlineRegular)) {
    return <HostPrimitives.IconWarningOutlineRegular size={size} />
  }
  return (
    <SvgIcon16 size={size}>
      <path
        d="M8 2.4L14 13H2L8 2.4Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M8 6.4V9.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="8" cy="11.2" r="0.7" fill="currentColor" />
    </SvgIcon16>
  )
}

function FallbackToast(props: {
  text: string
  tone?: 'success' | undefined
  icon?: ReactNode
  holdMs?: number | undefined
  onDone: () => void
}) {
  const dark = useDarkTheme()
  useAutoDismissTimer(props.holdMs ?? 3000, props.onDone)

  if (typeof document === 'undefined') {
    return (
      <span role="status" data-a2ui-toast={props.tone ?? 'default'}>
        {props.text}
      </span>
    )
  }

  return createPortal(
    <div
      role="alert"
      data-a2ui-toast={props.tone ?? 'default'}
      className={dark ? 'a2ui-dark' : 'a2ui-light'}
      style={{
        position: 'fixed',
        top: 40,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 'var(--a2ui-z-toast, 1300)',
        pointerEvents: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        maxWidth: 'min(640px, calc(100vw - 48px))',
        padding: '12px 16px',
        borderRadius: 'var(--dsw-radius-lg, 12px)',
        background:
          'var(--dsw-alias-toast-bg, var(--dsw-alias-bg-layer-2, light-dark(#ffffff, #1f2329)))',
        color:
          'var(--dsw-alias-toast-label, var(--dsw-alias-label-primary, light-dark(#18191e, #ffffff)))',
        fontSize: 14,
        lineHeight: '22px',
        boxShadow: 'var(--dsw-shadow-lv3, 0 8px 24px rgba(0,0,0,0.24))',
      }}
    >
      {props.tone === 'success' ? (
        <span
          style={{
            display: 'grid',
            placeItems: 'center',
            color: 'var(--dsw-alias-state-success-primary, #10b981)',
          }}
          aria-hidden="true"
        >
          <DshCheckIcon size={15} />
        </span>
      ) : props.icon !== undefined ? (
        <span
          style={{
            display: 'grid',
            placeItems: 'center',
            color: 'var(--dsw-alias-state-warn-label, #f59e0b)',
          }}
          aria-hidden="true"
        >
          {props.icon}
        </span>
      ) : null}
      <span>{props.text}</span>
    </div>,
    document.body,
  )
}

export function DshToast(props: {
  text: string
  tone?: 'success' | undefined
  icon?: ReactNode
  holdMs?: number | undefined
  onDone: () => void
}) {
  if (hasComponent(raw.Toast)) {
    return (
      <HostPrimitives.Toast
        text={props.text}
        tone={props.tone}
        icon={props.icon}
        holdMs={props.holdMs}
        onDone={props.onDone}
      />
    )
  }
  return <FallbackToast {...props} />
}

function computeFallbackMenuBox(
  anchorEl: HTMLElement | null,
  side: 'top' | 'bottom',
): {
  left: number
  top?: number
  bottom?: number
  maxHeight: number
  minWidth: number
  maxWidth: number
} {
  if (typeof window === 'undefined' || !anchorEl) {
    return { left: 16, top: 64, maxHeight: 280, minWidth: 180, maxWidth: 340 }
  }
  const rect = anchorEl.getBoundingClientRect()
  const vw = window.innerWidth || 1024
  const vh = window.innerHeight || 768
  const maxAllowedW = Math.max(160, Math.min(360, vw - 16))
  const menuW = Math.min(maxAllowedW, Math.max(180, Math.round(rect.width)))
  const left = Math.max(8, Math.min(Math.round(rect.left), vw - menuW - 8))
  const maxWidth = Math.max(160, Math.min(maxAllowedW, vw - left - 8))
  const spaceBelow = Math.max(0, vh - rect.bottom - 12)
  const spaceAbove = Math.max(0, rect.top - 12)
  const preferTop =
    side === 'top'
      ? spaceAbove >= 180 || spaceAbove >= spaceBelow
      : spaceBelow < 180 && spaceAbove > spaceBelow
  if (preferTop && spaceAbove >= 80) {
    return {
      left,
      bottom: Math.max(8, Math.round(vh - rect.top + 6)),
      maxHeight: Math.min(280, Math.floor(spaceAbove)),
      minWidth: menuW,
      maxWidth,
    }
  }
  return {
    left,
    top: Math.max(8, Math.min(vh - 80, Math.round(rect.bottom + 6))),
    maxHeight: Math.max(80, Math.min(280, Math.floor(spaceBelow))),
    minWidth: menuW,
    maxWidth,
  }
}

export function DshMenu(props: {
  open: boolean
  items: readonly MenuItem[]
  selectedId?: string
  onSelect: (id: string) => void
  onClose: () => void
  side?: 'top' | 'bottom'
  anchor: ReactElement
}) {
  const hasHostMenu = hasComponent(raw.Menu)
  const dark = useDarkTheme()
  const anchorWrapRef = useRef<HTMLSpanElement | null>(null)
  const menuPopoverRef = useRef<HTMLDivElement | null>(null)
  const resolvedSide = props.side ?? 'top'
  const [menuBox, setMenuBox] = useState<ReturnType<typeof computeFallbackMenuBox> | null>(null)
  const [prevOpen, setPrevOpen] = useState(false)
  if (props.open !== prevOpen) {
    setPrevOpen(props.open)
    if (!props.open) setMenuBox(null)
  }

  const repositionMenu = useCallback(() => {
    setMenuBox(computeFallbackMenuBox(anchorWrapRef.current, resolvedSide))
  }, [resolvedSide])

  usePortalPopover({
    open: !hasHostMenu && props.open,
    triggerRef: anchorWrapRef,
    popoverRef: menuPopoverRef,
    onClose: props.onClose,
    onReposition: repositionMenu,
  })

  if (hasHostMenu) {
    return (
      <HostPrimitives.Menu
        open={props.open}
        items={props.items}
        selectedId={props.selectedId}
        onSelect={props.onSelect}
        onClose={props.onClose}
        side={resolvedSide}
        portal={true}
        anchor={props.anchor}
      />
    )
  }

  const menuStyle = props.open
    ? (menuBox ?? computeFallbackMenuBox(anchorWrapRef.current, resolvedSide))
    : null

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuPopoverRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not(:disabled)',
      ) ?? [],
    )
    const curIdx = items.indexOf(document.activeElement as HTMLButtonElement)
    const nextIdx = nextRovingIndex(e.key, curIdx, items.length, 'v')
    if (nextIdx === null) return
    e.preventDefault()
    items[nextIdx]?.focus()
  }

  return (
    <span ref={anchorWrapRef} style={{ position: 'relative', display: 'inline-flex' }}>
      {props.anchor}
      {props.open && menuStyle !== null && typeof document !== 'undefined'
        ? createPortal(
            <div
              role="presentation"
              data-a2ui-portal-popover=""
              className={dark ? 'a2ui-dark' : 'a2ui-light'}
              onClick={(e) => {
                e.stopPropagation()
                props.onClose()
              }}
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 'var(--a2ui-z-popover, 1100)',
              }}
            >
              <div
                ref={menuPopoverRef}
                role="menu"
                data-a2ui-managed-overlay=""
                onClick={(e) => e.stopPropagation()}
                onKeyDown={handleMenuKeyDown}
                style={{
                  position: 'fixed',
                  ...menuStyle,
                  zIndex: 1,
                  overflowY: 'auto',
                  padding: 4,
                  borderRadius: 'var(--dsw-radius-md, 10px)',
                  background:
                    'var(--dsw-specific-menu, var(--dsw-alias-bg-layer-2, light-dark(#ffffff, #1f2329)))',
                  boxShadow: 'var(--dsw-elevation-panel, 0 8px 24px rgba(0,0,0,0.22))',
                  border: '0.5px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.25))',
                }}
              >
                {props.items.map((item) => (
                  <button
                    key={item.id}
                    role="menuitem"
                    type="button"
                    disabled={item.disabled}
                    onClick={() => props.onSelect(item.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      width: '100%',
                      padding: '6px 10px',
                      border: 'none',
                      borderRadius: 6,
                      background:
                        item.id === props.selectedId
                          ? 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.14))'
                          : 'transparent',
                      color: 'var(--dsw-alias-label-primary, inherit)',
                      fontSize: 13,
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      style={{
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.label}
                    </span>
                    {item.id === props.selectedId ? <DshCheckIcon size={12} /> : null}
                  </button>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </span>
  )
}

interface FallbackDisclosureRowProps {
  readonly icon?: ReactNode
  readonly title: ReactNode
  readonly running?: boolean
  readonly open?: boolean
  readonly expandable?: boolean
  readonly expandOnRowClick?: boolean
  readonly keepContentWhenOpen?: boolean
  readonly onToggle?: () => void
  readonly collapsedContent?: ReactNode
  readonly children?: ReactNode
}

function FallbackDisclosureRow(props: FallbackDisclosureRowProps) {
  const canToggle = Boolean(props.expandable && props.onToggle)
  const isOpen = Boolean(props.open && props.expandable)
  return (
    <div data-a2ui-disclosure="" data-open={isOpen || undefined}>
      <button
        type="button"
        disabled={!canToggle}
        aria-expanded={canToggle ? isOpen : undefined}
        onClick={canToggle ? props.onToggle : undefined}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          width: '100%',
          padding: '4px 6px',
          border: 'none',
          background: 'transparent',
          color: 'var(--dsw-alias-label-secondary, inherit)',
          fontSize: 12,
          textAlign: 'left',
          cursor: canToggle ? 'pointer' : 'default',
        }}
      >
        {props.icon}
        <span style={{ fontWeight: 500 }}>{props.title}</span>
        {(!isOpen || props.keepContentWhenOpen) && props.collapsedContent ? (
          <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', display: 'flex' }}>
            {props.collapsedContent}
          </span>
        ) : null}
      </button>
      {isOpen && props.children ? (
        <div style={{ padding: '6px 0 2px' }}>{props.children}</div>
      ) : null}
    </div>
  )
}

export const DshDisclosureRow = hasComponent(raw.DisclosureRow)
  ? HostPrimitives.DisclosureRow
  : (FallbackDisclosureRow as typeof HostPrimitives.DisclosureRow)

export function DshAppsIcon({ size = 14 }: { size?: number }) {
  if (hasComponent(raw.IconAppsAddOutlineRegular)) {
    return <HostPrimitives.IconAppsAddOutlineRegular size={size} />
  }
  return (
    <SvgIcon16 size={size}>
      <rect
        x="2.2"
        y="2.2"
        width="4.6"
        height="4.6"
        rx="1.1"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <rect
        x="9.2"
        y="2.2"
        width="4.6"
        height="4.6"
        rx="1.1"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <rect
        x="2.2"
        y="9.2"
        width="4.6"
        height="4.6"
        rx="1.1"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <path
        d="M11.5 9.2V13.8M9.2 11.5H13.8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </SvgIcon16>
  )
}

const STATE_DOT_BG: Record<string, string> = {
  done: 'var(--dsw-alias-state-success-primary, #10b981)',
  warning: 'var(--dsw-alias-state-warn-primary, #f59e0b)',
  error: 'var(--dsw-alias-state-error-primary, #ef4444)',
  ongoing: 'var(--dsw-alias-brand-primary, #4d6bfe)',
  pending: 'var(--dsw-alias-label-tertiary, #9ca3af)',
}

export function DshStateDot(props: {
  state: 'done' | 'ongoing' | 'warning' | 'error' | 'pending'
  size?: number | undefined
  appearance?: 'dot' | 'step' | undefined
  className?: string | undefined
}) {
  if (props.state !== 'warning' && hasComponent(raw.StateDot)) {
    return (
      <HostPrimitives.StateDot
        state={props.state}
        size={props.size}
        appearance={props.appearance}
        className={props.className}
      />
    )
  }
  const sz = props.size ?? 8
  return (
    <span
      className={props.className}
      data-state={props.state}
      aria-hidden="true"
      style={{
        display: 'inline-block',
        width: sz,
        height: sz,
        borderRadius: '50%',
        background: STATE_DOT_BG[props.state] ?? STATE_DOT_BG.pending,
        flexShrink: 0,
      }}
    />
  )
}

export function DshHoverCardGroup({ children }: { children: ReactNode }) {
  if (hasComponent(raw.HoverCardGroup)) {
    return <HostPrimitives.HoverCardGroup>{children}</HostPrimitives.HoverCardGroup>
  }
  return <>{children}</>
}

export function DshHoverCard(props: {
  anchor: ReactElement
  content: ReactNode
  openDelayMs?: number | undefined
  grouped?: boolean | undefined
  inline?: boolean | undefined
  fitContent?: boolean | undefined
  fallbackTitle?: string | undefined
}) {
  if (hasComponent(raw.HoverCard)) {
    return (
      <HostPrimitives.HoverCard
        anchor={props.anchor}
        content={props.content}
        openDelayMs={props.openDelayMs ?? 80}
        grouped={props.grouped}
        inline={props.inline}
        fitContent={props.fitContent ?? true}
        variant="compact"
      />
    )
  }
  if (!props.fallbackTitle) return props.anchor
  if (isValidElement(props.anchor) && props.anchor.type !== Fragment) {
    return cloneElement(props.anchor as ReactElement<{ title?: string }>, {
      title: props.fallbackTitle,
    })
  }
  return (
    <span title={props.fallbackTitle} style={{ display: 'contents' }}>
      {props.anchor}
    </span>
  )
}

export function DshImageLightbox(props: {
  open: boolean
  src: string
  alt: string
  dialogLabel: string
  closeLabel: string
  onClose: () => void
}) {
  const hasHostLightbox = hasComponent(raw.ImageLightbox)
  const dark = useDarkTheme()
  const dialogRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(!hasHostLightbox && props.open, props.onClose)
  useDialogFocus(!hasHostLightbox && props.open, dialogRef)
  if (!props.open || typeof document === 'undefined') return null
  if (hasHostLightbox) {
    return (
      <HostPrimitives.ImageLightbox
        src={props.src}
        alt={props.alt}
        labels={{ dialog: props.dialogLabel, close: props.closeLabel }}
        onClose={props.onClose}
      />
    )
  }
  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={props.dialogLabel}
      data-a2ui-overlay=""
      data-a2ui-managed-overlay=""
      className={dark ? 'a2ui-dark' : 'a2ui-light'}
      onClick={(e) => {
        e.stopPropagation()
        props.onClose()
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 'var(--a2ui-z-fullscreen, 1200)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: 'var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.72))',
        outline: 'none',
      }}
    >
      <button
        type="button"
        aria-label={props.closeLabel}
        onClick={(e) => {
          e.stopPropagation()
          props.onClose()
        }}
        style={{
          position: 'fixed',
          top: 16,
          right: 16,
          width: 34,
          height: 34,
          borderRadius: 999,
          border: '1px solid rgba(255,255,255,0.28)',
          background: 'rgba(15, 23, 42, 0.72)',
          color: '#ffffff',
          fontSize: 16,
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        ✕
      </button>
      <img
        src={props.src}
        alt={props.alt}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: 10, objectFit: 'contain' }}
      />
    </div>,
    document.body,
  )
}

export function DshFileTypeIcon(props: { path: string; size?: number; className?: string }) {
  if (hasComponent(raw.FileTypeIcon)) {
    return (
      <HostPrimitives.FileTypeIcon
        path={props.path}
        size={props.size ?? 14}
        className={props.className}
      />
    )
  }
  return (
    <SvgIcon16 size={props.size ?? 14} className={props.className}>
      <path
        d="M3.5 2.5H9.5L12.5 5.5V13.5H3.5V2.5ZM9 2.5V6H12.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </SvgIcon16>
  )
}

export function DshPathLabel(props: { path: string; className?: string }) {
  if (hasComponent(raw.PathLabel)) {
    return <HostPrimitives.PathLabel path={props.path} className={props.className} />
  }
  return (
    <span className={props.className} title={props.path}>
      {props.path}
    </span>
  )
}

export function DshLinkIcon(props: { href?: string; size?: number; className?: string }) {
  if (hasComponent(raw.LinkIconRegular)) {
    return (
      <HostPrimitives.LinkIconRegular
        kind="url"
        href={props.href}
        size={props.size ?? 14}
        className={props.className}
      />
    )
  }
  return (
    <SvgIcon16 size={props.size ?? 14} className={props.className}>
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M2.5 8H13.5M8 2.2C9.6 3.9 9.6 12.1 8 13.8C6.4 12.1 6.4 3.9 8 2.2Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </SvgIcon16>
  )
}

export function DshTextShimmer(props: {
  children: ReactNode
  active?: boolean
  className?: string
}) {
  if (hasComponent(raw.TextShimmer)) {
    return (
      <HostPrimitives.TextShimmer active={props.active ?? true} className={props.className}>
        {props.children}
      </HostPrimitives.TextShimmer>
    )
  }
  return <span className={props.className}>{props.children}</span>
}
