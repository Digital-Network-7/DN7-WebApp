import { useId } from 'react'
import { useLocale } from '../ui/locale'
import './names.css'

export function NameField({
  label,
  disabled,
  initial = '',
}: {
  label: string
  disabled: boolean
  initial?: string
}) {
  const id = useId()
  const { t } = useLocale()
  return (
    <div className="name-field">
      <label htmlFor={id}>{label}</label>
      <div className="dn7-prefix">
        <input
          id={id}
          name="name"
          defaultValue={initial}
          required
          maxLength={32}
          disabled={disabled}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={id + '-hint'}
          placeholder="name"
        />
        <span>@dn7.cn</span>
      </div>
      <p id={id + '-hint'} className="hint">
        {t(
          '3–32 位英文字母、数字或 . _ -，首尾为字母或数字，不能连续使用句点。',
          'Use 3–32 letters, numbers, dots, underscores or hyphens. Start and end with a letter or number. No consecutive dots.',
        )}
      </p>
    </div>
  )
}
