import { useEffect, useRef } from 'react'
import { useLocale } from '../../i18n/LocaleContext'
import { Field } from '../ui/Field'
import styles from './OptionalNote.module.css'

/**
 * The optional note for Gaby. In /buy it is a closed disclosure inside each ornament. With `open` (QR form) it is
 * a plain field at the end of the form: visible, labelled in words and with an example of what to write.
 */
export function OptionalNote({ id, value, onChange, error, announceError = true, open = false, label, placeholder }: {
  id: string; value: string; onChange: (value: string) => void; error?: string; announceError?: boolean;
  open?: boolean; label?: string; placeholder?: string;
}) {
  const { t } = useLocale()
  const root = useRef<HTMLDetailsElement>(null)
  useEffect(() => { if (error && root.current) root.current.open = true }, [error])
  if (open) return <Field label={label ?? t('optionalNote')} htmlFor={id} error={error} announceError={announceError}><textarea id={id} className={styles.area} maxLength={1000} placeholder={placeholder} value={value} onChange={event => onChange(event.target.value)} /></Field>
  return <details ref={root} className={styles.note}><summary>{t('optionalNote')}</summary><Field className={styles.field} label={t('note')} htmlFor={id} error={error} announceError={announceError}><textarea id={id} maxLength={1000} value={value} onChange={event => onChange(event.target.value)} /></Field></details>
}
