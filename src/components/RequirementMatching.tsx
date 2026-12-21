import { useEffect, useMemo, useState } from 'react'
import { profilePrefix } from '../backend/cloudStore'
import { downloadCsv, spreadsheet } from '../engine/deliverable'
import { dcDestinations, dcDistanceTitle } from '../engine/dcDestinations'
import { matchMatrix, matchStatus, topPairs, type Profile } from '../engine/requirements'
import { sitePlace } from '../engine/addressLots'
import { jstDate } from '../format'
import { tr } from '../i18n'
import { readProfiles, writeProfile } from '../requirementStorage'
import { text, type SavedSite, type Lang } from '../types'
import { CandidateFactsEditor, candidateFactsTitle, ProfileEditor } from './RequirementEditors'
import { Modal } from './ui'
import './requirementMatching.css'

type Pair = ReturnType<typeof matchMatrix>[number]['pairs'][number]
type Destinations = Awaited<ReturnType<typeof dcDestinations>>
type Selection = { type: 'profile'; profile?: Profile }
  | { type: 'facts' | 'destinations'; siteId: string }
  | { type: 'pair'; siteId: string; profileId: string }

const namePair = (site: SavedSite, profile: Profile, lang: Lang) => `${site.site.name[lang]} × ${profile.name}`
const siteLabel = text('候補地', 'Candidate')
const matrixLabel = text('要件マトリクス', 'Requirement matrix')
const countText = ({ fails, unknowns }: Pair, lang: Lang) => text(`不適合 ${fails}・要確認 ${unknowns}`, `${fails} fail · ${unknowns} confirm`)[lang]
const chipColor = { pass: 'ok', fail: 'ng', unknown: 'conditional' }

function PairState({ pair, lang }: { pair: Pair; lang: Lang }) {
  return <><span className={`outcome-chip ${chipColor[pair.status]}`}>{matchStatus[pair.status][lang]}</span>
    <small>{countText(pair, lang)}</small></>
}

function PairDetail({ candidate, pair, onClose, lang }: { candidate: SavedSite; pair: Pair; onClose: () => void; lang: Lang }) {
  return <Modal title={namePair(candidate, pair.profile, lang)} lang={lang} onClose={onClose} className="match-dialog">
    <div className="dialog-content match-detail">
      <p className="match-pair-summary"><PairState pair={pair} lang={lang} /></p>
      <table className="match-table">
        <thead><tr>
          <th>{text('項目', 'Criterion')[lang]}</th><th>{text('要件', 'Requirement')[lang]}</th>
          <th>{text('判定', 'Result')[lang]}</th><th>{text('根拠', 'Evidence')[lang]}</th>
        </tr></thead>
        <tbody>{pair.criteria.map((criterion, index) => <tr key={index}>
          <th scope="row">{criterion.label[lang]}</th><td>{criterion.target[lang]}</td>
          <td><span className={`outcome-chip ${chipColor[criterion.status]}`}>{matchStatus[criterion.status][lang]}</span></td><td>{criterion.reason[lang]}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </Modal>
}

function DestinationsDialog({ candidate, today, onClose, lang }: { candidate: SavedSite; today: string; onClose: () => void; lang: Lang }) {
  const [data, setData] = useState<Destinations>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    void dcDestinations(candidate, today).then(result => { if (active) setData(result) }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [candidate, today, attempt])
  const dcRow = (dc?: Destinations['nearest'][number]) => !dc ? matchStatus.unknown[lang] : <>
    {/^(node|way|relation)\/\d+$/.test(dc.id)
      ? <a href={`https://www.openstreetmap.org/${dc.id}`} target="_blank" rel="noreferrer">{dc.label[lang]}</a> : dc.label[lang]}
    <span className="match-km"> · {dc.km < .1 ? '< 0.1' : dc.km.toFixed(1)} km</span>
    <small>OSM · {jstDate(dc.retrievedAt, lang)}</small>
  </>
  return <Modal title={dcDistanceTitle[lang]} lang={lang} onClose={onClose} className="match-dialog">
    <div className="dialog-content match-detail">
      <h3>{candidate.site.name[lang]}</h3>
      <p className="small muted">{text('敷地の中心から同梱OSMの収録地点まで。実際の接続先・回線経路は要確認。', 'From the parcel centroid to bundled OSM records. Actual destinations and routes need confirmation.')[lang]}</p>
      {(failed || data?.incomplete) && <div className="notice warning" role="status">
        {text('収録データを一部または全部読み込めませんでした。', 'Some or all bundled records could not be loaded.')[lang]}{' '}
        <button type="button" className="button secondary small-button" onClick={() => { setData(undefined); setFailed(false); retry(n => n + 1) }}>{text('再試行', 'Retry')[lang]}</button>
      </div>}
      {!data && !failed && <p role="status">{tr('loadingView', lang)}</p>}
      {data && <div className="match-fields">
        <section>
          <h3>{text('収録地点のうち近い順', 'Closest mapped records')[lang]}</h3>
          {data.nearest.length ? <ol className="match-dc-list">{data.nearest.map(dc => <li key={dc.id}>{dcRow(dc)}</li>)}</ol> : <p>{matchStatus.unknown[lang]}</p>}
        </section>
        <section>
          <h3>{text('エリア別の最寄り', 'Closest by area')[lang]}</h3>
          <dl className="match-metros">{data.metros.map(metro => <div key={metro.label.en}><dt>{metro.label[lang]}</dt><dd>{dcRow(metro.nearest)}</dd></div>)}</dl>
        </section>
      </div>}
      <p className="small muted"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></p>
    </div>
  </Modal>
}

export default function RequirementMatching({ saved, onMatchFacts, lang }: {
  saved: SavedSite[]; onMatchFacts: (candidate: SavedSite) => boolean; lang: Lang
}) {
  const [stored, setStored] = useState(readProfiles)
  const [selected, setSelected] = useState<Selection>()
  const today = jstDate(new Date().toISOString())
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent<string>).detail?.startsWith(profilePrefix)) setStored(readProfiles())
    }
    const refreshLocal = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(profilePrefix)) setStored(readProfiles())
    }
    window.addEventListener('pika:projects', refresh)
    window.addEventListener('storage', refreshLocal)
    return () => {
      window.removeEventListener('pika:projects', refresh)
      window.removeEventListener('storage', refreshLocal)
    }
  }, [])
  const profiles = useMemo(() => [...stored.profiles].sort((a, b) => a.name.localeCompare(b.name, lang)), [stored.profiles, lang])
  const matrix = useMemo(() => matchMatrix(saved, profiles, today), [saved, profiles, today])
  const ranked = useMemo(() => topPairs(matrix), [matrix])
  const row = selected && 'siteId' in selected ? matrix.find(row => row.candidate.site.id === selected.siteId) : undefined
  const pair = selected?.type === 'pair' ? row?.pairs.find(pair => pair.profile.id === selected.profileId) : undefined
  const close = () => setSelected(undefined)
  function store(id: string, value: Profile | null) {
    try { writeProfile(id, value) }
    catch { return false }
    setStored(readProfiles())
    return true
  }
  function exportMatrix() {
    downloadCsv(spreadsheet([[siteLabel[lang], ...profiles.map(profile => profile.name)], ...matrix.map(({ candidate, pairs }) => [
      `${candidate.site.name[lang]} · ${sitePlace(candidate.site, lang)}`,
      ...pairs.map(pair => `${matchStatus[pair.status][lang]} · ${countText(pair, lang)}`),
    ])]), `${matrixLabel[lang]}_${today.replaceAll('-', '')}.csv`)
  }
  return <section className="dialog-content requirement-matching">
    <div className="match-toolbar">
      <h3>{matrixLabel[lang]}</h3>
      <button className="button secondary" onClick={exportMatrix} disabled={!saved.length || !profiles.length}>{text('CSVで書き出す', 'Export CSV')[lang]}</button>
      <button className="button primary" onClick={() => setSelected({ type: 'profile' })}>{text('要件プロファイルを追加', 'Add requirement profile')[lang]}</button>
    </div>
    {stored.error && <p role="alert" className="notice warning">{tr('storageError', lang)}</p>}
    {(!!profiles.length || !!saved.length) && <div className="match-scroll"><table className="match-table match-matrix" aria-label={matrixLabel[lang]}>
      <thead><tr><th scope="col">{siteLabel[lang]}</th>{profiles.map(profile => <th scope="col" key={profile.id}>
        <button className="text-button match-link" aria-label={`${text('要件を編集', 'Edit profile')[lang]}：${profile.name}`} onClick={() => setSelected({ type: 'profile', profile })}>{profile.name}</button>
      </th>)}</tr></thead>
      <tbody>{matrix.map(({ candidate, pairs }) => {
        const site = candidate.site
        return <tr key={site.id}><th scope="row"><strong>{site.name[lang]}</strong><small>{sitePlace(site, lang)}</small>
          <div className="match-row-actions">
            <button type="button" className="text-button match-link" onClick={() => setSelected({ type: 'facts', siteId: site.id })}>{candidateFactsTitle[lang]}</button>
            <button type="button" className="text-button match-link" onClick={() => setSelected({ type: 'destinations', siteId: site.id })}>{text('近くの既存DC', 'Nearby DCs')[lang]}</button>
          </div>
        </th>{pairs.map(pair => <td key={pair.profile.id}>
          <button type="button" className="match-cell" aria-label={`${namePair(candidate, pair.profile, lang)} · ${matchStatus[pair.status][lang]} · ${countText(pair, lang)}`}
            onClick={() => setSelected({ type: 'pair', siteId: site.id, profileId: pair.profile.id })}><PairState pair={pair} lang={lang} /></button>
        </td>)}</tr>
      })}</tbody>
    </table></div>}
    {saved.length === 0 && <p className="muted small">{tr('noSaved', lang)}</p>}
    {profiles.length === 0 && <p className="muted small">{text('要件プロファイルがありません。', 'No requirement profiles yet.')[lang]}</p>}
    {!!ranked.length && <section className="match-ranking">
      <h3>{text('優先候補の組み合わせ', 'Top pairs')[lang]}</h3>
      <ol aria-label={text('不適合が少ない順、同数なら要確認が少ない順', 'Fewest failures, then fewest unknowns')[lang]}>
        {ranked.map(pair => <li key={`${pair.candidate.site.id}:${pair.profile.id}`}><button type="button" className="text-button match-link"
          onClick={() => setSelected({ type: 'pair', siteId: pair.candidate.site.id, profileId: pair.profile.id })}>{namePair(pair.candidate, pair.profile, lang)}</button><PairState pair={pair} lang={lang} /></li>)}
      </ol>
    </section>}
    {selected?.type === 'profile' && <ProfileEditor profile={selected.profile} lang={lang} onSave={profile => store(profile.id, profile)} onDelete={id => store(id, null)} onClose={close} />}
    {selected?.type === 'facts' && row && <CandidateFactsEditor key={JSON.stringify(row.candidate.site.polygon.geometry)} name={row.candidate.site.name[lang]}
      facts={row.candidate.matchFacts} lang={lang} onSave={matchFacts => onMatchFacts({ ...row.candidate, matchFacts })} onClose={close} />}
    {selected?.type === 'destinations' && row && <DestinationsDialog candidate={row.candidate} today={today} onClose={close} lang={lang} />}
    {selected?.type === 'pair' && row && pair && <PairDetail candidate={row.candidate} pair={pair} onClose={close} lang={lang} />}
  </section>
}
