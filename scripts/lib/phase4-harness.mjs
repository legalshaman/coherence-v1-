/**
 * Phase 4 harness — mirrors src/lib/lawyerLoop.ts for Node tests.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(__dirname, '../..')

export function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))
}

export function fileContains(rel, needles) {
  const text = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  return needles.every((n) => text.includes(n))
}

export function computeReviewSummary(corrections) {
  const summary = {
    total: corrections.length,
    accepted: 0,
    edited: 0,
    rejected: 0,
    pending: 0,
    edit_distance: 0,
  }
  for (const c of corrections) {
    if (c.mark === 'accepted') summary.accepted++
    else if (c.mark === 'edited') summary.edited++
    else if (c.mark === 'rejected') summary.rejected++
    else summary.pending++
  }
  const decided = summary.accepted + summary.edited + summary.rejected
  summary.edit_distance = decided === 0 ? 0 : (summary.edited + summary.rejected) / decided
  return summary
}

export function seedReviewFromBrief(brief) {
  const corrections = []
  corrections.push({
    field_id: 'client_goal',
    kind: 'client_goal',
    mark: 'pending',
    proposed_value: brief.client_goal.stated,
    final_value: brief.client_goal.stated,
  })
  corrections.push({
    field_id: 'matter_summary',
    kind: 'matter_summary',
    mark: 'pending',
    proposed_value: brief.matter_summary_plain,
    final_value: brief.matter_summary_plain,
  })
  for (const row of brief.timeline || []) {
    corrections.push({
      field_id: `timeline:${row.order}`,
      kind: 'timeline_event',
      mark: 'pending',
      proposed_value: row.event,
      final_value: row.event,
    })
  }
  for (const issue of brief.issues || []) {
    const proposed = `${issue.plain_label} — ${(issue.why_this_frame || []).join('; ')}`
    corrections.push({
      field_id: `issue:${issue.id}`,
      kind: 'issue',
      mark: 'pending',
      proposed_value: proposed,
      final_value: proposed,
    })
  }
  for (const [i, c] of (brief.conflicts_detected || []).entries()) {
    corrections.push({
      field_id: `conflict:${i}`,
      kind: 'conflict',
      mark: 'pending',
      proposed_value: c.description,
      final_value: c.description,
    })
  }
  for (const issue of brief.issues || []) {
    for (const [si, src] of (issue.candidate_sources || []).entries()) {
      corrections.push({
        field_id: `source:${issue.id}:${si}`,
        kind: 'candidate_source',
        mark: 'pending',
        proposed_value: `${src.title} (${src.url_or_id})`,
        final_value: `${src.title} (${src.url_or_id})`,
      })
    }
  }
  const created = new Date().toISOString()
  return {
    schema_version: 'c1.lawyer_review.v0',
    brief_id: brief.brief_id,
    created_at: created,
    updated_at: created,
    corrections,
    summary: computeReviewSummary(corrections),
  }
}

export function setFieldMark(review, fieldId, mark, opts = {}) {
  const corrections = review.corrections.map((c) => {
    if (c.field_id !== fieldId) return c
    const final_value =
      mark === 'rejected'
        ? ''
        : opts.final_value !== undefined
          ? opts.final_value
          : mark === 'accepted'
            ? c.proposed_value
            : c.final_value || c.proposed_value
    return {
      ...c,
      mark,
      final_value,
      note: opts.note ?? c.note,
      reviewed_at: new Date().toISOString(),
    }
  })
  return {
    ...review,
    updated_at: new Date().toISOString(),
    corrections,
    summary: computeReviewSummary(corrections),
  }
}

export function applyReviewToBrief(brief, review) {
  const byId = new Map(review.corrections.map((c) => [c.field_id, c]))
  const goalMark = byId.get('client_goal')
  const summaryMark = byId.get('matter_summary')

  const timeline = (brief.timeline || [])
    .map((row) => {
      const mark = byId.get(`timeline:${row.order}`)
      if (!mark || mark.mark === 'pending' || mark.mark === 'accepted') return row
      if (mark.mark === 'rejected') return null
      return { ...row, event: mark.final_value || row.event }
    })
    .filter(Boolean)
    .map((row, i) => ({ ...row, order: i + 1 }))

  const issues = (brief.issues || [])
    .map((issue) => {
      const mark = byId.get(`issue:${issue.id}`)
      if (mark?.mark === 'rejected') return null
      let next = { ...issue }
      if (mark?.mark === 'edited' && mark.final_value) {
        const parts = mark.final_value.split(' — ')
        next = {
          ...next,
          plain_label: parts[0]?.trim() || issue.plain_label,
          why_this_frame: parts.slice(1).join(' — ').trim()
            ? [parts.slice(1).join(' — ').trim()]
            : issue.why_this_frame,
        }
      }
      const sources = (issue.candidate_sources || []).filter((_, si) => {
        const sm = byId.get(`source:${issue.id}:${si}`)
        return !sm || sm.mark !== 'rejected'
      })
      return { ...next, candidate_sources: sources }
    })
    .filter(Boolean)
    .map((issue, i) => ({
      ...issue,
      rank: i === 0 ? 'primary' : 'alternative',
    }))

  const conflicts_detected = (brief.conflicts_detected || [])
    .map((c, i) => {
      const mark = byId.get(`conflict:${i}`)
      if (mark?.mark === 'rejected') return null
      if (mark?.mark === 'edited' && mark.final_value) {
        return { ...c, description: mark.final_value }
      }
      return c
    })
    .filter(Boolean)

  return {
    ...brief,
    client_goal: {
      ...brief.client_goal,
      stated:
        goalMark?.mark === 'edited' && goalMark.final_value
          ? goalMark.final_value
          : brief.client_goal.stated,
    },
    matter_summary_plain:
      summaryMark?.mark === 'edited' && summaryMark.final_value
        ? summaryMark.final_value
        : brief.matter_summary_plain,
    timeline,
    issues,
    conflicts_detected,
    lawyer_review: {
      ...review,
      brief_id: brief.brief_id,
      summary: computeReviewSummary(review.corrections),
    },
  }
}

export function extractGoldRows(review) {
  const captured_at = new Date().toISOString()
  return review.corrections
    .filter((c) => c.mark === 'accepted' || c.mark === 'edited' || c.mark === 'rejected')
    .map((c) => ({
      brief_id: review.brief_id,
      field_id: c.field_id,
      kind: c.kind,
      mark: c.mark,
      proposed_value: c.proposed_value,
      final_value: c.final_value,
      note: c.note,
      captured_at,
    }))
}

export function mergeGoldRows(store, rows) {
  const key = (r) => `${r.brief_id}::${r.field_id}`
  const map = new Map((store.rows || []).map((r) => [key(r), r]))
  for (const row of rows) map.set(key(row), row)
  return {
    schema_version: 'c1.lawyer_gold.v0',
    updated_at: new Date().toISOString(),
    rows: [...map.values()],
  }
}

export function goldEditDistance(store) {
  if (!store.rows?.length) return 0
  const touched = store.rows.filter((r) => r.mark === 'edited' || r.mark === 'rejected').length
  return touched / store.rows.length
}

export function validateLawyerReviewShape(review) {
  const errors = []
  if (!review || typeof review !== 'object') return ['review is not an object']
  if (review.schema_version !== 'c1.lawyer_review.v0') {
    errors.push('schema_version must be c1.lawyer_review.v0')
  }
  if (typeof review.brief_id !== 'string' || !review.brief_id) errors.push('brief_id required')
  if (!Array.isArray(review.corrections)) errors.push('corrections must be an array')
  else {
    for (const [i, c] of review.corrections.entries()) {
      if (!c.field_id) errors.push(`corrections[${i}].field_id missing`)
      if (!['accepted', 'edited', 'rejected', 'pending'].includes(String(c.mark))) {
        errors.push(`corrections[${i}].mark invalid`)
      }
    }
  }
  return errors
}
