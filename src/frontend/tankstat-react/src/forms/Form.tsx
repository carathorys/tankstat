import { useEffect, useMemo, useRef, useState, type FormEvent, type FormHTMLAttributes, type ReactNode, type Ref } from 'react'
import { useErrorText } from '../i18n/errors.ts'
import { FormContext, type FieldHandle, type FieldRefusal, type FormRegistry } from './formContext.ts'
import { fieldsOf, refusalOf } from './refusals.ts'

/**
 * A form that checks its Fields the way the browser does (required, e-mail, each Field's own checks) before `onSubmit` runs: a bad field
 * shows its message, the first one takes the focus, and nothing is sent. The browser's own bubbles never show (`noValidate`). `refusal`:
 * what the server answered the last submit with; when it is about one field the form holds (a check the page makes too, whose limit the
 * server may have moved: `refusals.ts`), that field says it and takes the focus, and an `ErrorMessage` of the same error inside the form
 * says nothing.
 */
export function Form({
  onSubmit,
  refusal,
  ref,
  children,
  ...rest
}: Omit<FormHTMLAttributes<HTMLFormElement>, 'onSubmit' | 'noValidate'> & {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  refusal?: unknown
  ref?: Ref<HTMLFormElement>
  children: ReactNode
}) {
  const errorText = useErrorText()
  const handles = useRef<Map<Element, FieldHandle>>(null)
  handles.current ??= new Map()
  const handleOf = (name: string) => [...handles.current!].find(([control]) => control.getAttribute('name') === name)?.[1]
  // The first of the fields the refusal may be about that this form holds (a form without any keeps it under the form). A field registers
  // only once it holds its control, a commit after its first render: one that came with the refusal (a form opened with it) is found when
  // it registers, below, and the form renders again so it says the refusal.
  // oxlint-disable-next-line react/refs -- the registry is read while rendering on purpose: a field that registers renders the form again (recheck)
  const field = fieldsOf(refusal).find((name) => handleOf(name) !== undefined)
  const text = field === undefined ? undefined : errorText(refusal)
  // Kept while the refusal and its words are the same, so the registry (and every field's registration) does not change on each render.
  const said = useMemo<FieldRefusal | undefined>(
    () => (field === undefined || text === undefined ? undefined : { text, args: refusalOf(refusal)?.args ?? {}, token: refusal }),
    [field, text, refusal],
  )
  const [, recheck] = useState(0)
  const latestRefusal = useRef(refusal)
  // oxlint-disable-next-line react/refs -- the latest refusal for the focus after a commit, kept without a render of its own
  latestRefusal.current = refusal
  // The refusal whose field took the focus: once per refusal, whether its field was there when it came or registered after it.
  const focusedFor = useRef<unknown>(undefined)
  const focusRefused = () => {
    const now = latestRefusal.current
    if (now === undefined || focusedFor.current === now) return
    const name = fieldsOf(now).find((n) => handleOf(n) !== undefined)
    if (name === undefined) return
    focusedFor.current = now
    handleOf(name)!.focus()
    recheck((n) => n + 1) // its field may have registered only now: render again so it says the refusal
  }
  const registry = useMemo<FormRegistry>(
    () => ({
      register: (control, handle) => {
        handles.current!.set(control, handle)
        focusRefused()
        return () => void handles.current!.delete(control)
      },
      refusalFor: (name) => (name === field ? said : undefined),
      says: (error) => error !== undefined && error === refusal && field !== undefined && handleOf(field) !== undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handleOf reads the registry's own map
    [field, said, refusal],
  )
  // A refusal about one field moves the focus there, as the form's own checks do for the first bad field.
  useEffect(() => {
    focusRefused()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per refusal
  }, [refusal])

  function submit(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget
    for (const handle of handles.current!.values()) handle.refresh() // a photo may have changed a value without any event
    if (!form.checkValidity()) {
      // checkValidity fired `invalid` on each bad control, so their messages show; the first one gets the focus.
      event.preventDefault()
      const first = [...form.elements].find((element) => 'validity' in element && !(element as HTMLInputElement).validity.valid)
      if (first) (handles.current!.get(first)?.focus ?? (() => (first as HTMLElement).focus()))()
      return
    }
    onSubmit(event)
  }

  return (
    <FormContext.Provider value={registry}>
      <form ref={ref} noValidate onSubmit={submit} {...rest}>
        {children}
      </form>
    </FormContext.Provider>
  )
}
