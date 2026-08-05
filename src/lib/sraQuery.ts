import type { SessionState } from '../types'
import type { LegalFrame } from './frames'

export type SraSearchPayload = {
  locationHint: string
  matterType: string
  query: string
  limit: number
  wantCar: boolean
  wantConsumer: boolean
  wantHousing: boolean
  wantEmployment: boolean
  wantImmigration: boolean
}

function storyBlob(session: SessionState, frames: LegalFrame[] = []): string {
  return [
    ...session.rawInputs,
    session.whatHappened,
    session.howCaused,
    session.goal,
    ...session.events.map((e) => `${e.label} ${e.rawSpan ?? ''}`),
    session.matterType,
    ...frames.map((f) => f.id),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

/** Build a matter-aware SRA search payload from intake session + frames. */
export function buildSraSearchPayload(
  session: SessionState,
  frames: LegalFrame[] = [],
  limit = 5,
): SraSearchPayload {
  const text = storyBlob(session, frames)
  const matter = session.matterType

  const wantImmigration =
    matter === 'immigration' ||
    /\bilr\b|visa|asylum|home office|deport|immigration|settlement/.test(text)
  const wantConsumer =
    matter === 'consumer' ||
    frames.some((f) => f.id.startsWith('cons-')) ||
    /\bconsumer\b|refund|faulty|warranty|trader|goods|guarantee/.test(text)
  const wantCar =
    /\bcar\b|vehicle|dealer|garage|mot\b|battery|fault codes?|used car|motor\b/.test(text)
  const wantHousing =
    matter === 'housing' ||
    frames.some((f) => f.id.startsWith('hous-')) ||
    /landlord|tenant|evict|homeless|disrepair|mould|deposit/.test(text)
  const wantEmployment =
    matter === 'employment' ||
    frames.some((f) => f.id.startsWith('emp-')) ||
    /employer|dismiss|fired|wages|tribunal|redundan/.test(text)

  return {
    locationHint: session.locationHint || '',
    matterType: matter,
    query: text.slice(0, 500),
    limit,
    wantCar,
    wantConsumer,
    wantHousing,
    wantEmployment,
    wantImmigration,
  }
}

const RELEVANT_AREA_HINTS: Record<string, RegExp> = {
  consumer: /consumer|sale of goods|trader|commercial(?!.*corporate)/i,
  car: /consumer|motor|vehicle|litigation|dispute/i,
  housing: /housing|landlord|tenant|property.residential|disrepair/i,
  employment: /employment|workplace|tribunal|discriminat/i,
  immigration: /immigration|asylum|nationality/i,
}

/** Pick work areas to show on a firm card for this matter. */
export function relevantWorkAreas(workAreaRaw: string, matterType: string, wantCar: boolean): string[] {
  const areas = workAreaRaw
    .replace(/[\[\]"]/g, '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  const hint =
    wantCar || matterType === 'consumer'
      ? RELEVANT_AREA_HINTS.car
      : matterType === 'housing'
        ? RELEVANT_AREA_HINTS.housing
        : matterType === 'employment'
          ? RELEVANT_AREA_HINTS.employment
          : matterType === 'immigration'
            ? RELEVANT_AREA_HINTS.immigration
            : RELEVANT_AREA_HINTS.consumer

  const matched = areas.filter((a) => hint.test(a))
  if (matched.length) return matched.slice(0, 4)
  return areas.slice(0, 3)
}

export function sraMatchReason(
  workAreaRaw: string,
  payload: Pick<SraSearchPayload, 'matterType' | 'wantCar' | 'wantConsumer'>,
): string {
  const areas = relevantWorkAreas(workAreaRaw, payload.matterType, payload.wantCar)
  if (payload.wantCar && areas.some((a) => /consumer/i.test(a))) {
    return 'Listed for Consumer work — check they take motor / faulty-goods disputes'
  }
  if (payload.wantConsumer && areas.some((a) => /consumer/i.test(a))) {
    return 'Listed for Consumer work on the SRA register'
  }
  if (areas.length) return `Relevant SRA work areas: ${areas.join(', ')}`
  return 'Matched from SRA register — verify specialism on their profile'
}
