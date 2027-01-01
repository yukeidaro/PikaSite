import type { Feature, FeatureCollection, Geometry, Polygon, Position } from 'geojson'
import type tileLayers from '../shared/tile-layers.json'

export type Lang = 'ja' | 'en'
export type Text = { ja: string; en: string }
export const text = (ja: string, en: string): Text => ({ ja, en })
export type Verdict = 'pass' | 'caution' | 'fail' | 'unknown'
export type Confidence = 'measured' | 'estimated' | 'unknown'
export type PowerAnswer = { capacityKw?: number; energizationDate?: string; utility?: string; answeredOn?: string; lines?: 1 | 2; beforeBoundary?: boolean }
export type PoleNumbers = { line1?: string; line2?: string }
export type Site = { registryRetrievedAt?:string; registryParts?: import('./engine/lotSearch').RegistryLot[]; addressFromFile?: boolean; addressText?: string; lotText?: string; id: string; name: Text; location: Text; polygon: Feature<Polygon>; parentSiteId?: string; boundaryBasis?: Text; municipality?: Text; municipalityCode?: string; localityVerified?: boolean; reverseLocality?: string; utilityArea?: UtilityArea; ocean?: boolean; powerAnswer?: PowerAnswer; poleNumbers?: PoleNumbers; importNotes?: string }
export type FacilityType = 'campus' | 'small' | 'container'
export type ModuleSpec = { heightM?: number; /** Operating weight per module (t), from the vendor sheet. */ weightT?: number; manufacturer?: string; model?: string; id: string; name: Text; lengthM: number; widthM: number; itKw: number; clearanceM: number; cooling: 'air' | 'water' }
export type Sample = { id: string; region: string; center: number[]; width: number; height: number; ja: string; en: string; locationJa: string; locationEn: string; coordinates?: Position[]; rings?: Position[][]; boundaryBasis?: string; roadCrossing?: boolean; kind?: string }
export type Assumptions = {
  /** Rough rent per IT kW per month (JPY), entered by the user, for an indicative revenue figure only. */
  rentYenPerKwMonth?: number
  powerAnswerMaxMonths?: number
  residenceSeparationM?: number
  scoringPriority?: 'standard' | 'power' | 'hazards'
  facilityType: FacilityType
  modules: ModuleSpec[]
  moduleId: string
  designId?: string
  coolingPlant?: { model: 'air' | 'water' | '30RB060' | '30RB120'; count: number }
  coolingType: 'air' | 'water'
  batteryBuildingM: number
  batteryBoundaryM: number
  fuelBuildingM: number
  fuelBoundaryM: number
  batteryKwh?: number
  fuelLitres?: number
  cutHeightM?: number
  fillHeightM?: number
  minAreaHa: number
  maxPowerKm: number
  faultRadiusKm: number
  coverage: number
  setbackM: number
  floors: number
  floorHeightM: number
  substationHeightM: number
  generatorHeightM: number
  coolingHeightM: number
  adminHeightM: number
  roadSurfaceM: number
  whiteSpace: number
  rackAreaM2: number
  rackKw: number
  pue: number
  powerFactor: number
  generatorMw: number
  transformerMva: number
  routeFactor: number
  roadWidthM: number
  hallShare: number
  generatorAreaM2: number
  transformerAreaM2: number
  switchgearM2PerMw: number
  coolingM2PerMw: number
  targetMw: number
  /** True only when the user typed or stated a target; the default is not a stated target. */
  targetStated?: boolean
  supplyDate: string
  phasing: string
}
export type AssetProperties = Record<string, unknown> & { power?: string; voltage?: string; name?: string; operator?: string; highway?: string }
export type Assets = FeatureCollection<Geometry, AssetProperties>
export type UtilityArea = 'hokkaido' | 'tohoku' | 'kanto' | 'chubu' | 'hokuriku' | 'kansai' | 'chugoku' | 'shikoku' | 'kyushu' | 'okinawa'
export type Region = { id: string; utilityArea?: UtilityArea; bbox: number[]; file: string; roadFiles?: { file: string; bbox: number[] }[]; featureFiles?: { file: string; bbox: number[]; retrievedAt: string }[]; retrievedAt: string; osmBase: string; counts: Record<string, number>; endpoint: string }
export type PowerData = { failure?: string; gsiRetrievedAt?: string; gsiLineKm?: number | null; gsiFailed?: boolean; assets: Assets; region?: Region; retrievedAt: string; state: 'bundled' | 'live' | 'unavailable'; reason?: Text; roadsUnknown?: boolean; roadsPending?: boolean; roadReason?: Text; featuresUnknown?: boolean; featureReason?: Text }
export type TileRecord = { url: string; status: number; retrievedAt: string; path?: string; error?: string }
export type TileManifest = { retrievedAt: string; catalog: string; tiles: Record<string, TileRecord> }
export type PixelSample = { rgba?: ArrayLike<number>; status: 'ok' | 'outside' | 'error' }
export type RasterStats = {
  state: 'ok' | 'outside' | 'partial' | 'error'
  total: number
  known: number
  classified: number
  outside: number
  unknown: number
  affected: number
  severe: number
  unclassified: number
  depthBands?: {lower:number; upper:number|null}[]
  materialDepthSamples?: number
  maxLower: number | null
  maxUpper: number | null
  meanLower: number | null
  meanUpper: number | null
  urls: string[]
  retrievedAt: string
  reason?: Text
}
export type TerrainPoint = { x: number; y: number; elevation: number | null }
export type TerrainStats = {
  slopeShares?: number[]
  points?: (TerrainPoint & { location: Position })[]
  noData?: number
  mean: number | null
  relief: number | null
  meanSlope: number | null
  maxSlope: number | null
  count: number
  requested: number
  urls: string[]
  retrievedAt: string
}
export type HazardKey = keyof typeof tileLayers.hazards
export type ZoningData = { features: FeatureCollection; retrievedAt: string; vintage: string; source: string; reason?: Text }
export type Evidence = { planning?: Evaluation["planning"]; bathy?: import('./bathymetry').BathyStats; power: PowerData; hazards: Record<HazardKey, RasterStats>; terrain: TerrainStats; zoning: ZoningData; sampledAt: string; pending?: string[] }
export type Metric = { surveyValue?: Text;
  id: string
  label: Text
  value: Text
  verdict: Verdict
  detail: Text
  source: Text
  sourceUrl: string
  retrievedAt: string
  formula: Text
  confidence: Confidence
  partial?: boolean
  knownFraction?: number
  affectedFraction?: number
  knownVerdict?: Verdict
  scored?: boolean
  decisive?: boolean
  reportValue?: Text
}
export type CategoryKey = 'power' | 'hazards' | 'site' | 'regulation' | 'surroundings' | 'connectivity'
export type Category = { id: CategoryKey; label?: Text; score: number; weight: number; verdict: Verdict; metrics: Metric[] }
export type Nearest = { power?: string; registeredName?: string | null; name: string; id: string; km: number; voltage: number | null; voltages?: number[]; maxVoltage?: number | null; coordinates: Position; operator?: string; outsideGuide?: boolean }
export type Discipline = 'all' | 'power' | 'cooling' | 'building' | 'civil' | 'access'
export type LayoutProperties = { id: string; role: 'hall' | 'substation' | 'generator' | 'cooling' | 'admin' | 'road' | 'battery' | 'fuel'; discipline: Discipline; height: number; color: string; units?: number; moduleId?: string; itKw?: number }
export type FindingCode = 'low-land' | 'no-fit' | 'flood' | 'surge' | 'tsunami' | 'landslide' | 'area' | 'residential' | 'grid-unconfirmed' | 'hazards-insufficient' | 'land-unverified' | 'grading-unverified' | 'zoning-unknown' | 'pending'
export type Finding = Text & { code?: FindingCode; category?: CategoryKey; metricId?: string; summary?: Text }
export type TestFit = {
  features: FeatureCollection<Polygon, LayoutProperties>
  hallFootprintM2: number
  floorAreaM2: number
  footprintM2: number
  innerAreaM2: number
  itMw: number
  mva: number
  supplyKw: number
  voltage: string
  transformers: number
  generators: number
  requiredAreaM2: number | null
  targetFits: boolean
  reason?: Text
  angle: number
  rackPotentialMw: number
  equipmentLimitMw: number
  requiredParcel: Feature<Polygon> | null
  platformWarning?: Text
  accessWarning?: Text
  edited?: boolean
  option?: 'A' | 'B' | 'C'
  shapeEfficiency?: number
  buildable?: Feature<Polygon | import('geojson').MultiPolygon> | null
  moduleCount?: number
}
export type LayoutInput = { option: 'A' | 'B' | 'C'; rotation: number; features?: TestFit['features']; edited: boolean }
export type ExistingFeatures = {
  state: 'known' | 'unknown'
  crossings: { id: string; kind: 'road' | 'railway' | 'waterway'; class: string; lengthM: number; widthM: number }[]
  buildings: Assets
  buildingAreaM2: number
  corridorAreaM2: number
  corridors: Feature<Polygon | import('geojson').MultiPolygon> | null
  available: Feature<Polygon | import('geojson').MultiPolygon> | null
  reason?: Text
}
export type Evaluation = {
  powerAnswer?: PowerAnswer
  separation?: { minimumM: number; nearestM: number | null; verdict: Verdict; source?: 'zoning' | 'osm' }
  /** Highest sampled flood depth bounds and whether every sampled point was classified. */
  floodDepth?: { lower: number; upper: number | null; complete: boolean }
  zoningNames?: Text
  planning?: import("./engine/planningData").PlanningResult
  landUse?: import("./engine/landUseData").LandResult
  fill?: import("./engine/fillRegulation").FillResult
  siteLots?: import('./engine/lots').LotResult
  routeLots?: import('./engine/lots').LotResult[]
  candidates?: import('./engine/roadRoute').GridEstimate[]
  gridEstimate?: import('./engine/roadRoute').GridEstimate
  residentialOverlap?: boolean
  farmland?: { state: 'detected' | 'unknown'; areaM2: number }
  earthworkLikely?: boolean
  earthwork?: import('./engine/earthwork').Earthwork | null
  mountainous?: boolean
  score: number
  verdict: Verdict
  completeness: number
  knockouts: Finding[]
  categories: Category[]
  fit: TestFit
  nearest66: Nearest | null
  nearest154: Nearest | null
  nearestLine: Nearest | null
  nearestDc: Nearest | null
  nearestSupply: Nearest | null
  hazardCompleteness: number
  evidenceWarnings: Finding[]
  areaM2: number
  evaluatedAt: string
  existing?: ExistingFeatures
  zoningLimits?: { coverage?: number; far?: number }
  envelopeLimits?: { coverage?: number; far?: number }
  farmlandChecked?: boolean
  powerFailed?: boolean
  gsiRetrievedAt?: string
  gsiLineKm?: number | null
  gsiFailed?: boolean
  towerFromBoundary?: boolean
  nearestTower?: Nearest | null
  nearestRoad?: Nearest | null
  ocean?: import('./engine/ocean').OceanInfo
}
export type InquiryStatus = 'not-asked' | 'asked' | 'answered' | 'blocked'
export type AnswerComparison = 'matches' | 'differs' | 'new_info'
export type AgentAnswer = { questionId: string; question: string; answer: string; comparison: AnswerComparison; note: string }
export type InquiryQuestion = { id: string; text: string; prediction: string | null }
export type CallTranscriptEntry = { speaker: 'agent' | 'office'; text: string; t: number }
export type InquiryCall = { id: string; date: string; completedAt?: string; summary: string; nextSteps: string[]; transcript: CallTranscriptEntry[]; answers: AgentAnswer[]; error: string | null; questions?: InquiryQuestion[] }
/** What the office concluded, kept apart from whether we have asked yet. */
export type InquiryOutcome = 'ok' | 'conditional' | 'ng'
/** A second authority for the same topic: the prefecture can say yes while the city says no. */
export type LevelReply = { outcome?: InquiryOutcome; date: string; who: string; note: string }
export type InquiryEvent = { at: string; kind: 'email' | 'call' | 'reply' | 'received' | 'status'; text: string }
/** One question put to an office and what it said. An empty answer means the office has not answered that question yet. */
export type QuestionReply = { q: string; a: string }
export type InquiryMail = { replyAt?: string; to: string; subject: string; body: string }
export type WaterCheck = {
  supplier: string
  main: '' | 'yes' | 'no'
  position: string
  diameter: string
  connection: '' | 'yes' | 'no' | 'conditional'
}
/** Manually checked sources, independent of any office reply or suitability score. */
export type MapCheck = { date: string; source: string; memo: string; water?: WaterCheck }
export type InquiryRecord = { mapCheck?: MapCheck; mailAgent?: boolean; mailDraft?: InquiryMail; sentMail?: InquiryMail; askedDate?: string; replies?: QuestionReply[]; /** When a follow-up for the unanswered questions went out. Cleared once more of the reply is recorded. */ reAskedAt?: string; outcome?: InquiryOutcome; nextAction?: string; dueDate?: string; prefecture?: LevelReply; history?: InquiryEvent[]; sentRecipient?: string; mailThreadId?: string; mailMessageId?: string; mailFrom?: string; mailReply?: { at: string; from: string; snippet: string }; mailBounced?: boolean; mailCheckedAt?: string; registryChecked?: boolean; appliesTo?: number[]; beforeBoundary?: boolean; reason?: string; /** Links or notes that back the reply: an email, a call memo, a file. */ evidence?: string; lots?: string; owners?: string; status: InquiryStatus; date: string; who: string; answer: string; gap: string; capacityKva: string; energizationDate: string; contributionYen: string; comparison?: AnswerComparison; agentCalls?: InquiryCall[] }
export type InquiryRecords = Record<string, InquiryRecord>
export type RegulatorySource = { url: string; title: string; section: string; quotes: string[]; retrievedAt: string }
export type MunicipalRule = { id: string; topic: string; excerpt: Text; sources: RegulatorySource[] }
export type MunicipalOffice = { id: string; name: string; division: string; url: string; phone?: string; email?: string; sources: RegulatorySource[] }
export type MunicipalData = { municipality: string; retrievedAt: string; offices: MunicipalOffice[]; rules: MunicipalRule[] }
export type CandidateMatchFacts = {
  powerMw?: number
  fiberGbps?: number
  powerLines?: number
  fiberRoutes?: number
  residenceM?: number
}
export type SavedSite = { site: Site; assumptions: Assumptions; evaluation: Evaluation; savedAt: string; layout?: LayoutInput; inquiries?: InquiryRecords; matchFacts?: CandidateMatchFacts }
