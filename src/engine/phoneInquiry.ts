import { sitePlace } from './addressLots'
import { text, type Lang, type Site, type Text } from '../types'

export const fiberQuestions = [
  text('この場所で10Gまたは100Gの光回線を利用できますか。', 'Can this site get 10G or 100G fiber?'),
  text('別々の経路を2本引けますか。', 'Can you provide two separate routes?'),
  text('引き込みにかかる期間と費用の目安はどれくらいですか。', 'How long would installation take and roughly what would it cost?'),
]
export const surveyOffices = {
  hazards: { topic: text('地域のハザード', 'Local hazards'), office: text('市町村の防災担当','Municipal disaster office'), questions: [
    text('浸水や土砂災害の想定区域に入りますか。','Is the site in a flood or landslide hazard area?'),
    text('最新のハザードマップを確認できますか。','Where can we check the latest hazard maps?')] },
  heritage: { topic: text('埋蔵文化財', 'Buried cultural property'), office: text('市町村の教育委員会・文化財担当', 'Municipal education board or heritage office'), questions: [
    text('周知の埋蔵文化財包蔵地に入りますか。', 'Is this a known buried cultural property site?'),
    text('工事前に届出や試掘が必要ですか。', 'Do we need notification or trial excavation before construction?')] },
  river: { topic: text('特定都市河川の流域', 'Designated urban river basin'), office: text('河川管理者・都道府県の河川担当', 'River administrator or prefectural river office'), questions: [
    text('この敷地は特定都市河川の指定流域に入りますか。', 'Is this parcel in a designated urban river basin?')] },
  fill: { topic: text('盛土規制区域', 'Fill regulation zones'), office: text('都道府県または指定市の盛土規制担当', 'Prefectural or designated city fill permit office'), questions: [
    text('宅地造成等工事規制区域に入りますか。', 'Is this within a residential land development regulation zone?'),
    text('特定盛土等規制区域に入りますか。', 'Is this within a specific embankment regulation zone?')] },
  services: { topic: text('上下水道・ガスの敷設', 'Water, sewer and gas mains'), office: text('水道担当・下水道担当・ガス事業者', 'Water office, sewer office and gas provider'), questions: [
    text('前面道路の配水本管の位置・口径（mm）と引き込みの可否を教えてください。管路図を閲覧する方法も伺えますか。', 'Where is the main along the frontage road, what is its diameter in mm, and can we connect? How can we view the mains map?'),
    text('下水道の敷設と接続先を教えてください。', 'Is there a sewer and where can we connect?'),
    text('ガス管の位置と引き込みの可否を教えてください。', 'Where is the gas main and can we connect?')] },
}
const offices = {
  ...surveyOffices,
  services: {
    topic: surveyOffices.services.topic,
    questions: [
      text('水道本管の位置と口径、引き込みの可否を教えてください。', "Where is the main, what's its diameter, and can we connect?"),
      ...surveyOffices.services.questions.slice(1),
    ],
  },
  fire: {
    topic: text('設備の火災対策', 'fire safety'),
    questions: [
      text('蓄電池の設置には届出が必要ですか。', 'Do we need to report the battery installation?'),
      text('蓄電池は建物からどれだけ離せばよいですか。', 'How far should the batteries be from buildings?'),
      text('発電機を置く前に届出が必要ですか。', 'Do we need to notify you before installing generators?'),
    ],
  },
  fuel: {
    topic: text('燃料の保管方法', 'fuel storage'),
    questions: [
      text('許可が必要になるのはどのくらいの量からですか。', 'How much fuel can we store without a permit?'),
      text('別々のタンクの燃料も合計しますか。', 'Does fuel in separate tanks count together?'),
      text('タンクは隣の土地からどれだけ離しますか。', 'How far from neighboring land should tanks be?'),
    ],
  },
  planning: {
    topic: text('この土地の使い方', 'how this land can be used'),
    questions: [
      text('ここにデータセンターを建てられますか。', 'Can we build a data center here?'),
      text('敷地のどこまで建物に使えますか。', 'How much of the land can buildings cover?'),
      text('都市計画道路や公園が敷地にかかりますか。', 'Do planned roads or parks cross the site?'),
    ],
  },
  building: {
    topic: text('建物の条件', 'the building requirements'),
    questions: [
      text('データセンターはどの種類の建物になりますか。', 'What kind of building does a data center count as?'),
      text('敷地はどんな道路に面している必要がありますか。', 'What road access does the site need?'),
      text('建築の申請はどこで受け付けていますか。', 'Which office reviews the building plans?'),
    ],
  },
  development: {
    topic: text('開発の手続き', 'what permission we need to develop the land'),
    questions: [
      text('この土地の開発には許可が必要ですか。', 'Do we need a permit to develop this land?'),
      text('工事を計画する前に相談が必要ですか。', 'Should we meet with you before planning the work?'),
      text('最初の相談には何を用意すればよいですか。', 'What should we bring to the first meeting?'),
    ],
  },
  earthwork: {
    topic: text('土地を平らにする工事', 'the rules for leveling the land'),
    questions: [
      text('ここで土を削ったり盛ったりするには許可が要りますか。', 'Do we need permission to remove or add soil here?'),
      text('土を動かす高さはどこから測りますか。', 'Where should we measure the change in ground height from?'),
      text('開発の許可があればこの工事もできますか。', 'Would a development permit cover this work?'),
    ],
  },
  ordinance: {
    topic: text('自治体独自の決まり', 'local rules'),
    questions: [
      text('この計画に関係する市町村独自の決まりはありますか。', 'Are there local rules for a project of this size here?'),
      text('決まりの名前と担当課を教えていただけますか。', 'What are they called, and which office handles them?'),
    ],
  },
  forest: {
    topic: text('森林の区域', 'forest boundaries'),
    questions: [
      text('この土地は地域の森林計画に入る民有林ですか。', 'Is this private woodland covered by the regional forest plan?'),
      text('保護のために指定された森林ですか。', 'Is it designated as protected forest?'),
    ],
  },
  farmland: {
    topic: text('農地としての扱い', 'whether farmland rules apply'),
    questions: [
      text('この土地は農地として登録されていますか。', 'Is this land registered as farmland?'),
      text('ここは農業のために守られている区域ですか。', 'Is this area protected for farming?'),
      text('農地を別の用途に使うにはどんな手続きが要りますか。', 'What steps would let us use it for something else?'),
    ],
  },
  water: {
    topic: text('冷却に使う水', 'the water supply for cooling'),
    questions: [
      text('近くの水道管につなげますか。', 'Can we connect to a nearby water main?'),
      text('一番水が必要な時にどれだけ使えますか。', 'How much water is available at peak times?'),
      text('水道を引く工事はいくらかかりそうですか。', 'What might the connection cost?'),
    ],
  },
  utility: {
    topic: text('電気の供給', 'the power supply'),
    questions: [
      text('ここではどれだけの電力を使えますか。', 'How much power could you supply here?'),
      text('いつから電気を使えそうですか。', 'When could we start using it?'),
      text('接続工事でこちらが負担する費用はいくらですか。', 'What might we pay for the connection?'),
    ],
  },
  fiber: { topic: text('光回線', 'fiber service'), questions: fiberQuestions },
  lots: {
    topic: text('土地の境界と所有者', 'land boundaries and ownership'),
    questions: [
      text('この敷地はいくつの土地に分かれていますか。', 'How many separate lots make up the site?'),
      text('土地の境界はどの地図で確認できますか。', 'Which map shows the lot boundaries?'),
      text('それぞれの土地の所有者はどう調べられますか。', 'How can we find the owners of each lot?'),
    ],
  },
} satisfies Record<string, { topic: Text; questions: Text[] }>

export type PhoneOffice = keyof typeof offices
export const inquiryTopics = () => Object.entries(offices).map(([id, { topic }]) => [id, topic] as const)

export function phoneInquiry(id: PhoneOffice, site: Site, lang: Lang, ai = false, override?:Text[]) {
  const office = offices[id]
  const clean = (name?: string) => name?.replace(/\([^)]*\)|（[^）]*）/g, '').trim()
  const place = (site.addressText && sitePlace(site,lang)) || [lang === 'en' && clean(site.location.en), clean(sitePlace(site,lang)), clean(site.municipality?.[lang]), clean(site.reverseLocality)]
    .find((name): name is string => typeof name === 'string' && !!name && name.length <= 50 && !/^(Lat\b|緯度)|unverified|unknown|未確認|[／/]/i.test(name))
  const where = !place ? 'in your area' : /^(near|off|in) /i.test(place) ? place[0].toLowerCase() + place.slice(1) : `in ${place}`
  const topic = office.topic[lang]
  const greeting = ai
    ? text('こんにちは、データセンター開発会社の用地企画担当のAIアシスタントです。', 'Hello, I’m an AI assistant for a data center developer’s site planning team.')[lang]
    : text('こんにちは、データセンター開発会社で用地の企画を担当しています。', 'Hello, I work on the site planning team for a data center developer.')[lang]
  const purpose = text(`${place || 'そちらの地域'}でデータセンターを検討しており、先に${topic}について伺いたいです。`, `We’re considering a data center ${where} and want to check ${topic} before we go further.`)[lang]
  const questions = (override ?? office.questions).map(question => question[lang])
  const closing = text('お時間をいただき、ありがとうございます。', 'Thank you for your time.')[lang]
  return { greeting, purpose, questions, closing, topic, script: [greeting, purpose, ...questions, closing].join('\n') }
}
