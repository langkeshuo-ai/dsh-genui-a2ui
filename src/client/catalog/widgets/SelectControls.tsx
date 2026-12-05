import { useCallback, useContext, useDeferredValue, useId, useMemo, useRef, useState } from 'react'
import { SegmentedApi, SelectApi, SwitchApi } from '../../../shared/catalog-schema.ts'
import { useHorizontalScrollEdges } from '../../dom-hooks.ts'
import { useRuntimeMessages } from '../../i18n.ts'
import { useDarkTheme } from '../../theme.ts'
import {
  DshCheckIcon,
  DshChevronDownIcon,
  DshInput,
  DshMenu,
  DshSearchIcon,
  DshSegmentedControl,
  DshSwitch,
} from '../../ui/primitives.tsx'
import css from '../Catalog.module.css'
import { computeSegmentedLayout, normalizeSelectOptions } from '../v3-helpers.ts'
import {
  computeDropdownSide,
  defineComponent,
  handleHorizontalArrowKey,
  PortalPopoverShell,
  parseBooleanValue,
  SurfaceReadOnlyContext,
  SurfaceValidationContext,
  usePickerPopover,
  useWritablePropState,
  weightStyle,
} from '../widget-helpers.tsx'

const SEARCH_ICON_14 = <DshSearchIcon size={14} />
const CHEVRON_DOWN_14 = <DshChevronDownIcon size={14} />
const CHECK_ICON_12 = <DshCheckIcon size={12} />

export function DshSelectView({
  props,
  context,
}: {
  props: {
    label?: unknown
    options?: unknown
    value?: unknown
    setValue?: (next: string) => void
    placeholder?: unknown
    searchable?: boolean
    isValid?: boolean
    validationErrors?: readonly string[]
    weight?: number
  }
  context?: unknown
}) {
  const fieldId = useId()
  const listboxId = useId()
  const msg = useRuntimeMessages()
  const dark = useDarkTheme()
  const readOnly = useContext(SurfaceReadOnlyContext)
  const { submitAttempted } = useContext(SurfaceValidationContext)
  const [touched, setTouched] = useState(false)
  const [menuSide, setMenuSide] = useState<'top' | 'bottom'>('bottom')
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [rawVal, commitValue] = useWritablePropState(context, 'value', props.value, props.setValue)

  const options = useMemo(() => normalizeSelectOptions(props.options), [props.options])
  const selectedVal = rawVal === undefined || rawVal === null ? '' : String(rawVal)
  const activeOption = useMemo(
    () => options.find((opt) => opt.value === selectedVal),
    [options, selectedVal],
  )
  const hasDescriptions = useMemo(() => options.some((opt) => Boolean(opt.description)), [options])
  const searchable = Boolean(props.searchable)
  const useCustomPopover = searchable || hasDescriptions
  const onBeforeClose = useCallback(() => {
    setQuery('')
    setTouched(true)
  }, [])
  const {
    setOpen,
    effectiveOpen,
    popoverBox: resolvedPopoverBox,
    triggerRef,
    popoverRef,
    closePopover,
    toggleOpen: handleOpenToggle,
  } = usePickerPopover<HTMLButtonElement>({
    readOnly,
    minWidth: 180,
    estHeight: Math.min(280, options.length * 40 + (searchable ? 52 : 12)),
    portalEnabled: useCustomPopover,
    onBeforeClose,
    onHostOpen: (trigger) => {
      const estHeight = Math.min(280, options.length * 34 + 16)
      setMenuSide(computeDropdownSide(trigger.getBoundingClientRect(), estHeight))
    },
  })

  const filteredOptions = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase()
    if (!searchable || q === '') return options
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.description ? opt.description.toLowerCase().includes(q) : false),
    )
  }, [options, searchable, deferredQuery])

  const menuItems = useMemo(
    () => options.map((opt) => ({ id: opt.value, label: opt.label })),
    [options],
  )

  const label = props.label ? String(props.label) : ''
  const placeholder = props.placeholder ? String(props.placeholder) : msg.selectPlaceholder
  const showError = !readOnly && (touched || submitAttempted) && props.isValid === false
  const err = showError ? props.validationErrors?.[0] : undefined

  const commitSelect = (val: string) => {
    if (readOnly) return
    setTouched(true)
    commitValue(val)
    setOpen(false)
    setQuery('')
  }

  const triggerButton = (
    <button
      ref={triggerRef}
      id={fieldId}
      type="button"
      className={css.selectTrigger}
      disabled={readOnly}
      aria-haspopup="listbox"
      aria-controls={effectiveOpen && useCustomPopover ? listboxId : undefined}
      aria-expanded={effectiveOpen}
      aria-invalid={showError || undefined}
      onClick={handleOpenToggle}
      onKeyDown={(e) => {
        if (!effectiveOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault()
          handleOpenToggle()
        }
      }}
      data-placeholder={activeOption || selectedVal ? 'false' : 'true'}
    >
      <span className={css.selectTriggerText}>
        {activeOption ? activeOption.label : selectedVal || placeholder}
      </span>
      <span className={css.selectTriggerChevron} aria-hidden="true">
        {CHEVRON_DOWN_14}
      </span>
    </button>
  )

  return (
    <div className={css.field} style={weightStyle(props.weight, 160)} data-a2ui-select="">
      {label || err ? (
        <div className={css.fieldHeader}>
          {label ? (
            <label htmlFor={fieldId} className={css.label}>
              {label}
            </label>
          ) : (
            <span />
          )}
          {err ? <span className={css.errorText}>{err}</span> : null}
        </div>
      ) : null}

      {useCustomPopover ? (
        <>
          {triggerButton}
          <PortalPopoverShell
            open={effectiveOpen}
            box={resolvedPopoverBox}
            dark={dark}
            popoverRef={popoverRef}
            onClose={closePopover}
          >
            {searchable ? (
              <div className={css.selectSearchRow}>
                <DshInput
                  autoFocus
                  icon={SEARCH_ICON_14}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={msg.selectSearchPlaceholder}
                  aria-label={msg.selectSearchPlaceholder}
                />
              </div>
            ) : null}
            <div
              id={listboxId}
              role="listbox"
              aria-label={label || placeholder}
              className={css.selectOptionList}
            >
              {filteredOptions.length === 0 ? (
                <div className={css.selectEmpty}>{msg.selectNoResults}</div>
              ) : (
                filteredOptions.map((opt) => {
                  const isSelected = opt.value === selectedVal
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={css.selectOptionBtn}
                      data-selected={isSelected ? 'true' : 'false'}
                      onClick={() => commitSelect(opt.value)}
                    >
                      <span className={css.selectOptionCopy}>
                        <span className={css.selectOptionLabel}>{opt.label}</span>
                        {opt.description ? (
                          <span className={css.selectOptionDesc}>{opt.description}</span>
                        ) : null}
                      </span>
                      {isSelected ? (
                        <span className={css.selectOptionCheck}>{CHECK_ICON_12}</span>
                      ) : null}
                    </button>
                  )
                })
              )}
            </div>
          </PortalPopoverShell>
        </>
      ) : (
        <div className={css.selectMenuHost}>
          <DshMenu
            open={effectiveOpen}
            items={menuItems}
            selectedId={selectedVal}
            side={menuSide}
            onSelect={commitSelect}
            onClose={closePopover}
            anchor={triggerButton}
          />
        </div>
      )}
    </div>
  )
}

export const DshSelectImpl = defineComponent<{
  label?: unknown
  options?: unknown
  value?: unknown
  setValue?: (next: string) => void
  placeholder?: unknown
  searchable?: boolean
  isValid?: boolean
  validationErrors?: readonly string[]
  weight?: number
}>(SelectApi, DshSelectView)

export function DshSegmentedView({
  props,
  context,
}: {
  props: {
    label?: unknown
    options?: unknown
    value?: unknown
    setValue?: (next: string) => void
    isValid?: boolean
    validationErrors?: readonly string[]
    weight?: number
  }
  context?: unknown
}) {
  const segId = useId()
  const msg = useRuntimeMessages()
  const readOnly = useContext(SurfaceReadOnlyContext)
  const { submitAttempted } = useContext(SurfaceValidationContext)
  const [touched, setTouched] = useState(false)
  const [rawSegVal, commitValue] = useWritablePropState(
    context,
    'value',
    props.value,
    props.setValue,
  )

  const options = useMemo(() => normalizeSelectOptions(props.options), [props.options])
  const segOptions = useMemo(
    () => options.map((opt) => ({ value: opt.value, label: opt.label, title: opt.description })),
    [options],
  )
  const rawVal = rawSegVal === undefined || rawSegVal === null ? '' : String(rawSegVal)
  const activeVal = options.some((opt) => opt.value === rawVal) ? rawVal : ''

  const label = props.label ? String(props.label) : ''
  const showError = !readOnly && (touched || submitAttempted) && props.isValid === false
  const err = showError ? props.validationErrors?.[0] : undefined

  const { segMinW, useWrapGrid } = useMemo(
    () => computeSegmentedLayout(segOptions.map((opt) => opt.label)),
    [segOptions],
  )
  const segScrollRef = useRef<HTMLDivElement | null>(null)
  const segScrollEdges = useHorizontalScrollEdges(
    segScrollRef,
    `${segOptions.length}:${useWrapGrid ? 1 : 0}:${segOptions.map((opt) => opt.label).join('\u0000')}`,
  )

  if (segOptions.length === 0) return null

  return (
    <div
      className={css.field}
      style={weightStyle(props.weight, segMinW)}
      data-a2ui-segmented=""
      data-segmented-layout={useWrapGrid ? 'wrap' : 'row'}
    >
      {label || err ? (
        <div className={css.fieldHeader}>
          {label ? <span className={css.label}>{label}</span> : <span />}
          {err ? <span className={css.errorText}>{err}</span> : null}
        </div>
      ) : null}
      {useWrapGrid ? (
        <div className={css.segmentedWrapOuter}>
          <div
            id={segId}
            role="radiogroup"
            aria-label={label || msg.segmentedAria}
            aria-invalid={showError || undefined}
            className={css.segmentedWrapGroup}
            data-disabled={readOnly ? 'true' : 'false'}
            onKeyDown={(e) => {
              if (readOnly) return
              handleHorizontalArrowKey(e, e.currentTarget, '[role="radio"]', (idx) => {
                const next = segOptions[idx]
                if (!next) return
                setTouched(true)
                commitValue(next.value)
              })
            }}
          >
            {segOptions.map((opt, idx) => {
              const active = opt.value === activeVal
              const tabIdx = readOnly ? -1 : active || (activeVal === '' && idx === 0) ? 0 : -1
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  tabIndex={tabIdx}
                  aria-checked={active}
                  disabled={readOnly}
                  title={opt.title ?? opt.label}
                  className={css.segmentedWrapBtn}
                  data-active={active ? 'true' : 'false'}
                  onClick={() => {
                    if (readOnly) return
                    setTouched(true)
                    commitValue(opt.value)
                  }}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <div
          ref={segScrollRef}
          className={css.segmentedHostWrap}
          data-scroll-left={segScrollEdges.canScrollLeft ? 'true' : undefined}
          data-scroll-right={segScrollEdges.canScrollRight ? 'true' : undefined}
          aria-invalid={showError || undefined}
        >
          <DshSegmentedControl
            id={segId}
            value={activeVal}
            options={segOptions}
            label={label || msg.segmentedAria}
            disabled={readOnly}
            onChange={(next) => {
              if (readOnly) return
              setTouched(true)
              commitValue(next)
            }}
          />
        </div>
      )}
    </div>
  )
}

export const DshSegmentedImpl = defineComponent<{
  label?: unknown
  options?: unknown
  value?: unknown
  setValue?: (next: string) => void
  isValid?: boolean
  validationErrors?: readonly string[]
  weight?: number
}>(SegmentedApi, DshSegmentedView)

export function DshSwitchView({
  props,
  context,
}: {
  props: {
    label?: unknown
    value?: unknown
    setValue?: (next: boolean) => void
    description?: unknown
    isValid?: boolean
    validationErrors?: readonly string[]
    weight?: number
  }
  context?: unknown
}) {
  const readOnly = useContext(SurfaceReadOnlyContext)
  const { submitAttempted } = useContext(SurfaceValidationContext)
  const [touched, setTouched] = useState(false)
  const [rawVal, commitValue] = useWritablePropState(context, 'value', props.value, props.setValue)

  const label = props.label ? String(props.label) : ''
  const description =
    props.description !== undefined &&
    props.description !== null &&
    String(props.description) !== ''
      ? String(props.description)
      : ''
  const checked = parseBooleanValue(rawVal)
  const showError = !readOnly && (touched || submitAttempted) && props.isValid === false
  const err = showError ? props.validationErrors?.[0] : undefined

  const handleToggle = (next: boolean) => {
    if (readOnly) return
    setTouched(true)
    commitValue(next)
  }

  return (
    <div
      className={css.switchCard}
      style={weightStyle(props.weight, 240)}
      data-a2ui-switch=""
      aria-invalid={showError || undefined}
    >
      <div className={css.switchMainRow}>
        <div
          className={css.switchLabelBlock}
          onClick={() => handleToggle(!checked)}
          data-disabled={readOnly ? 'true' : 'false'}
        >
          <span className={css.switchLabelText}>{label}</span>
          {description ? <span className={css.switchDescText}>{description}</span> : null}
        </div>
        <DshSwitch checked={checked} disabled={readOnly} label={label} onChange={handleToggle} />
      </div>
      {err ? <span className={css.errorText}>{err}</span> : null}
    </div>
  )
}

export const DshSwitchImpl = defineComponent<{
  label?: unknown
  value?: unknown
  setValue?: (next: boolean) => void
  description?: unknown
  isValid?: boolean
  validationErrors?: readonly string[]
  weight?: number
}>(SwitchApi, DshSwitchView)
