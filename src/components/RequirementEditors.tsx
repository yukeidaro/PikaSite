import { useState, type FormEvent, type ReactNode } from 'react'
import { areas, checks, countField, factFields, floodOptions, isProfile, labels, locations, maxPowerMonths, prefectures, type Profile } from '../engine/requirements'
import { tr } from '../i18n'
import { text, type CandidateMatchFacts, type Lang, type Text } from '../types'
import { Modal } from './ui'

const notSet = text('指定なし', 'Not specified')
const save = text('保存', 'Save')
const mwFields = [
  ['minMw', text('受電可能容量の下限 (MW)', 'Minimum receiving power (MW)')],
  ['maxMw', text('受電可能容量の上限 (MW)', 'Maximum receiving power (MW)')],
] as const
const profileNumberFields = ['powerMonths', 'fiberGbps', 'powerLines', 'fiberRoutes', 'residenceM'] as const
const numberValue = (form: FormData, key: string) => {
  const value = form.get(key)
  return value == null || value === '' ? undefined : Number(value)
}

function ChoiceList({ label, options, value, onChange, children, lang }: {
  label: Text; options: Map<string, Text>; value: string[]; onChange: (value: string[]) => void; children: ReactNode; lang: Lang
}) {
  return <div className="match-choices">
    <label>{label[lang]}<select value="" onChange={event => {
      if (event.target.value && !value.includes(event.target.value)) onChange([...value, event.target.value])
    }}>
      <option value="">{text('項目を追加', 'Add item')[lang]}</option>{children}
    </select></label>
    {!!value.length && <ul>{value.map(id => <li key={id}><button type="button" className="button secondary small-button"
      aria-label={`${tr('remove', lang)}：${options.get(id)?.[lang]}`}
      onClick={() => onChange(value.filter(key => key !== id))}>{options.get(id)?.[lang]} ×</button></li>)}</ul>}
  </div>
}

export function ProfileEditor({ profile, onSave, onDelete, onClose, lang }: {
  profile?: Profile; onSave: (value: Profile) => boolean; onDelete: (id: string) => boolean; onClose: () => void; lang: Lang
}) {
  const [places, setPlaces] = useState(profile?.locations ?? [])
  const [required, setRequired] = useState(profile?.checks ?? [])
  const [feedback, setFeedback] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const flood = form.get('floodLimit')
    const next: Profile = {
      id: profile?.id ?? crypto.randomUUID(), name: String(form.get('name')).trim(),
      locations: places, checks: required,
      minMw: numberValue(form, 'minMw'), maxMw: numberValue(form, 'maxMw'),
      powerMonths: numberValue(form, 'powerMonths'), fiberGbps: numberValue(form, 'fiberGbps'),
      powerLines: numberValue(form, 'powerLines'), fiberRoutes: numberValue(form, 'fiberRoutes'),
      residenceM: numberValue(form, 'residenceM'),
      floodLimit: flood === 'null' ? null : numberValue(form, 'floodLimit'),
    }
    if (next.minMw !== undefined && next.maxMw !== undefined && next.minMw > next.maxMw) {
      setFeedback(text('受電可能容量の上限は下限以上にしてください。', 'Maximum receiving power must be at least the minimum.')[lang])
    } else if (!isProfile(next)) {
      setFeedback(text('名前と、少なくとも1つの要件を入力してください。', 'Enter a name and at least one requirement.')[lang])
    } else if (onSave(next)) onClose()
    else setFeedback(tr('saveFailed', lang))
  }
  const option = ({ id, label }: { id: string; label: Text }) => <option key={id} value={id} disabled={places.includes(id)}>{label[lang]}</option>
  return <Modal title={(profile ? text('要件プロファイルを編集', 'Edit requirement profile') : text('要件プロファイルを追加', 'Add requirement profile'))[lang]}
    lang={lang} onClose={onClose} initialFocus="input[name=name]">
    <form onSubmit={submit} className="match-editor">
      <div className="dialog-content">
        <label>{text('プロファイル名', 'Profile name')[lang]}<input required maxLength={80} name="name" defaultValue={profile?.name} /></label>
        <div className="match-fields">
          {mwFields.map(([key, label]) => <label key={key}>{label[lang]}<input name={key} type="number" step="any" min={0} defaultValue={profile?.[key]} /></label>)}
          {profileNumberFields.map(key => <label key={key}>{labels[key][lang]}{countField(key)
            ? <select name={key} defaultValue={profile?.[key] ?? ''}><option value="">{notSet[lang]}</option><option value="1">1</option><option value="2">2</option></select>
            : <input name={key} type="number" step={key === 'powerMonths' ? 1 : 'any'} min={0} max={key === 'powerMonths' ? maxPowerMonths : undefined} defaultValue={profile?.[key]} />}</label>)}
          <label>{labels.floodLimit[lang]}<select name="floodLimit" defaultValue={profile?.floodLimit === undefined ? '' : String(profile.floodLimit)}>
            <option value="">{notSet[lang]}</option>{floodOptions.map(({ value, label }) => <option key={String(value)} value={String(value)}>{label[lang]}</option>)}
          </select></label>
          <ChoiceList label={labels.locations} options={locations} value={places} onChange={setPlaces} lang={lang}>
            <optgroup label={text('地方', 'Regions')[lang]}>{areas.map(option)}</optgroup>
            <optgroup label={text('都道府県', 'Prefectures')[lang]}>{prefectures.map(option)}</optgroup>
          </ChoiceList>
          <ChoiceList label={labels.checks} options={checks} value={required} onChange={setRequired} lang={lang}>
            {[...checks].map(([id, label]) => <option key={id} value={id} disabled={required.includes(id)}>{label[lang]}</option>)}
          </ChoiceList>
        </div>
        {feedback && <p role="alert" className="notice warning">{feedback}</p>}
      </div>
      <div className="dialog-footer match-footer">
        {profile && <button type="button" className="button secondary match-delete" onClick={() => {
          if (!confirmDelete) setConfirmDelete(true)
          else if (onDelete(profile.id)) onClose()
          else setFeedback(tr('saveFailed', lang))
        }}>{confirmDelete ? text('削除を確定', 'Confirm deletion')[lang] : tr('remove', lang)}</button>}
        <button type="button" className="button secondary" onClick={onClose}>{tr('cancel', lang)}</button>
        <button className="button primary">{save[lang]}</button>
      </div>
    </form>
  </Modal>
}

export const candidateFactsTitle = text('候補地の確認値', 'Candidate evidence')
export function CandidateFactsEditor({ name, facts, onSave, onClose, lang }: {
  name: string; facts?: CandidateMatchFacts; onSave: (value: CandidateMatchFacts) => boolean; onClose: () => void; lang: Lang
}) {
  const [failed, setFailed] = useState(false)
  return <Modal title={`${candidateFactsTitle[lang]} · ${name}`} lang={lang} onClose={onClose} className="match-dialog">
    <form className="match-editor" onSubmit={event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const value = Object.fromEntries(factFields.map(key => [key, numberValue(form, key)]))
      if (onSave(value)) onClose()
      else setFailed(true)
    }}>
      <div className="dialog-content">
        <p className="muted small">{text('照会や調査で得た値を入力してください。不明な項目は空欄のままにします。', 'Enter values from replies or site checks. Leave unknown values blank.')[lang]}</p>
        <div className="match-fields">
          {factFields.map(key => <label key={key}>{labels[key][lang]}<input name={key} type="number" min={0} step={countField(key) ? 1 : 'any'} defaultValue={facts?.[key]} /></label>)}
        </div>
        {failed && <p className="notice warning" role="alert">{tr('saveFailed', lang)}</p>}
      </div>
      <div className="dialog-footer match-footer">
        <button type="button" className="button secondary" onClick={onClose}>{tr('cancel', lang)}</button>
        <button className="button primary">{save[lang]}</button>
      </div>
    </form>
  </Modal>
}
