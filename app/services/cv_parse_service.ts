import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import Candidate from '#models/candidate'
import CandidateDocument from '#models/candidate_document'
import CandidateEducation from '#models/candidate_education'
import CandidateExperience from '#models/candidate_experience'
import CandidateSkill from '#models/candidate_skill'
import CvParse from '#models/cv_parse'
import Skill from '#models/skill'
import {
  extractCvText,
  hashFile,
  parseCvText,
  type CvExperienceDto,
  type CvEducationDto,
  type CvParseResult,
} from '#services/cv_parser_service'

export const CV_PARSE_MAX_ATTEMPTS = 4

/**
 * Analyse d'un CV — pipeline : hash du fichier → relecture → écran de
 * confirmation → préfill de la fiche candidat.
 *
 * Le hash SHA-256 (`document_hash`) est une clé content-addressed : une
 * analyse est faite une seule fois pour un contenu donné, donc un CV
 * analysé deux fois ne paie pas deux extractions.
 */
export default class CvParseService {
  /**
   * Démarre (ou relance) l'analyse d'un document : lit le fichier, met à
   * jour le hash du document, et répartit :
   *  - completed/processing/pending → complet ou en cours, sans nouvel appel
   *  - unsupported → Statut sans travail
   *  - failed → ré-dispatch si possible
   *  - default → nouvelle analyse dispatchée
   */
  static async start(
    documentId: string
  ): Promise<{ parse: CvParse | null; status: string; reused: boolean }> {
    const document = await CandidateDocument.findByOrFail('id', documentId)
    const bytes = await drive.use().getBytes(document.filePath)
    const hash = hashFile(bytes)
    const parse = await CvParse.findBy('document_hash', hash)
    await document.merge({ contentHash: hash }).save()

    if (parse && ['completed', 'processing', 'pending', 'unsupported'].includes(parse.status)) {
      await this.link(document, parse)
      return { parse, status: parse.status, reused: true }
    }
    if (parse && parse.status === 'failed' && parse.attempts >= CV_PARSE_MAX_ATTEMPTS) {
      await this.link(document, parse)
      return { parse, status: 'failed', reused: true }
    }

    await this.dispatch(document.id)
    const refreshed = await CvParse.findBy('document_hash', hash)
    return { parse: refreshed, status: refreshed ? refreshed.status : 'pending', reused: false }
  }

  /** Relie un document à une analyse existante (cache content-addressed). */
  private static async link(document: CandidateDocument, parse: CvParse): Promise<void> {
    if (document.cvParseId === parse.id) return
    await document.merge({ cvParseId: parse.id }).save()
  }

  /** Dispatch l'analyse sur la queue Redis (ou exécute en sync). */
  private static async dispatch(documentId: string): Promise<void> {
    const { default: ParseCandidateDocument } = await import('#jobs/parse_candidate_document')
    await ParseCandidateDocument.dispatch({ documentId })
  }

  private static async refresh(parseId: string): Promise<CvParse> {
    return (await CvParse.find(parseId))!
  }

  /** `true` si l'analyse est bien en attente de traitement. */
  static async claimForProcessing(parseId: string): Promise<CvParse | null> {
    const updated = await CvParse.query()
      .where('id', parseId)
      .whereIn('status', ['pending', 'failed'])
      .where('attempts', '<', CV_PARSE_MAX_ATTEMPTS)
      .update({
        status: 'processing',
        attempts: db.raw('attempts + 1'),
        startedAt: DateTime.now(),
        error: null,
      })
    if (!updated) return null
    return this.refresh(parseId)
  }

  /** Exécute l'analyse : extraction + provider. Appelé par le job. */
  static async run(documentId: string): Promise<void> {
    const document = await CandidateDocument.findByOrFail('id', documentId)
    const bytes = await drive.use().getBytes(document.filePath)
    const hash = hashFile(bytes)

    // Création/relecture de la ligne par hash — unique en base : si deux
    // jobs passent en même temps, l'un attend l'autre et voit son résultat.
    let parse = await CvParse.findBy('document_hash', hash)
    if (!parse) {
      try {
        parse = await CvParse.create({ documentHash: hash, status: 'pending' })
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === '23505' || String(error).includes('already exists')) {
          parse = (await CvParse.findBy('document_hash', hash)) ?? null
        } else {
          throw error
        }
      }
    }
    if (!parse || parse.status === 'completed') return

    await document.merge({ cvParseId: parse.id }).save()

    const claimed = await this.claimForProcessing(parse.id)
    if (!claimed) return

    try {
      const text = await extractCvText(bytes, document.mimeType)
      if (text === null) {
        return this.markUnsupported(claimed.id, document.mimeType)
      }
      const parsed = await parseCvText(text)
      await this.markCompleted(
        claimed.id,
        parsed.result,
        parsed.model,
        parsed.promptTokens,
        parsed.completionTokens
      )
    } catch (error) {
      await this.handleFailure(claimed, error)
    }
  }

  private static async handleFailure(parse: CvParse, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)
    if (parse.attempts >= CV_PARSE_MAX_ATTEMPTS) {
      await this.markFailed(parse.id, message)
      return
    }
    // Échec transient : on revient en « failed » et on rethrow pour que le
    // retry du job passe le claim suivant.
    await CvParse.query().where('id', parse.id).update({ status: 'failed', error: message })
    throw error
  }

  static async markCompleted(
    parseId: string,
    result: CvParseResult,
    model: string,
    promptTokens: number | null = null,
    completionTokens: number | null = null
  ): Promise<void> {
    await CvParse.query().where('id', parseId).update({
      status: 'completed',
      result: result as any,
      model,
      promptTokens,
      completionTokens,
      completedAt: DateTime.now(),
      error: null,
    })
  }

  static async markFailed(parseId: string, error: string): Promise<void> {
    await CvParse.query().where('id', parseId).update({
      status: 'failed',
      error,
      completedAt: null,
    })
  }

  static async markUnsupported(parseId: string, mimeType: string | null): Promise<void> {
    const detail =
      mimeType === 'application/pdf' ? 'CV scanné ou sans texte extrait.' : 'Format non pris en charge.'
    await CvParse.query().where('id', parseId).update({
      status: 'unsupported',
      error: detail,
      completedAt: DateTime.now(),
    })
  }

  /**
   * Applique le résultat révisé par le client sur la fiche candidat.
   * - identité : complétée si vide, conservée sinon
   * - expériences/formations : créées si absentes (dédoublonnées par intitulé)
   * - compétences : créées dans la taxonomie globale si inconnues
   */
  static async applyResult(candidateId: string, result: CvParseResult): Promise<Candidate> {
    const candidate = await Candidate.findByOrFail('id', candidateId)

    const identityKeys = [
      'firstName',
      'lastName',
      'dateOfBirth',
      'phone',
      'city',
      'country',
      'location',
      'linkedinUrl',
      'githubUrl',
      'portfolioUrl',
      'websiteUrl',
      'bio',
    ] as const
    for (const key of identityKeys) {
      const value = result[key]
      if (value !== null && value !== undefined) {
        const existingValue = candidate[key]
        const existingIsEmpty =
          existingValue === null ||
          existingValue === undefined ||
          (typeof existingValue === 'string' && existingValue.trim() === '')
        const parsedIsEmpty =
          typeof value === 'string' && value.trim() === ''

        if (existingIsEmpty && !parsedIsEmpty) {
          Object.assign(candidate, { [key]: value })
        }
      }
    }
    await candidate.save()

    await this.applyExperiences(candidate.id, result.experiences ?? [])
    await this.applyEducations(candidate.id, result.educations ?? [])
    await this.applySkills(candidate.id, result.skills ?? [])

    return candidate
  }

  private static dedupeKey(position: string | null, company: string | null): string | null {
    const p = position?.trim().toLowerCase()
    const c = company?.trim().toLowerCase()
    const key = [p, c].filter(Boolean).join('|')
    return key || null
  }

  private static async applyExperiences(candidateId: string, entries: CvExperienceDto[]): Promise<void> {
    const existing = await CandidateExperience.query()
      .where('candidate_id', candidateId)
      .select('id', 'position', 'company')
    const keySet = new Set(existing.map((e) => this.dedupeKey(e.position, e.company)))

    for (const entry of entries) {
      const key = this.dedupeKey(entry.position, entry.company)
      if (!key || keySet.has(key)) continue
      keySet.add(key)
      await CandidateExperience.create({
        candidateId,
        applicationId: null,
        position: entry.position,
        company: entry.company,
        location: entry.location,
        description: entry.description,
        startDate: entry.startDate ? DateTime.fromISO(entry.startDate) : null,
        endDate: entry.endDate ? DateTime.fromISO(entry.endDate) : null,
        isCurrent: entry.isCurrent ?? null,
      })
    }
  }

  private static async applyEducations(candidateId: string, entries: CvEducationDto[]): Promise<void> {
    const existing = await CandidateEducation.query()
      .where('candidate_id', candidateId)
      .select('id', 'institution', 'degree')
    const keySet = new Set(existing.map((e) => this.dedupeKey(e.institution, e.degree)))

    for (const entry of entries) {
      const key = this.dedupeKey(entry.institution, entry.degree)
      if (!key || keySet.has(key)) continue
      keySet.add(key)
      await CandidateEducation.create({
        candidateId,
        applicationId: null,
        institution: entry.institution,
        degree: entry.degree,
        fieldOfStudy: entry.fieldOfStudy,
        location: entry.location,
        description: entry.description,
        startDate: entry.startDate ? DateTime.fromISO(entry.startDate) : null,
        endDate: entry.endDate ? DateTime.fromISO(entry.endDate) : null,
      })
    }
  }

  private static async applySkills(candidateId: string, names: string[]): Promise<void> {
    const cleaned = [...new Set(names.map((name) => name.trim().slice(0, 80)).filter(Boolean))].slice(0, 100)
    if (cleaned.length === 0) return

    const existingSkills = await Skill.query().whereIn('name', cleaned)
    const skillByName = new Map(existingSkills.map((skill) => [skill.name.trim().toLowerCase(), skill]))
    const created: Skill[] = []
    for (const name of cleaned) {
      if (skillByName.has(name.toLowerCase())) continue
      const skill = await Skill.create({ name, slug: await this.uniqueSkillSlug(name) })
      created.push(skill)
    }
    const skills = [...existingSkills, ...created]

    const linkedIds = new Set(
      (await CandidateSkill.query().where('candidate_id', candidateId).select('skill_id'))
        .map((row) => row.skillId)
    )
    for (const skill of skills) {
      if (linkedIds.has(skill.id)) continue
      await CandidateSkill.create({ candidateId, skillId: skill.id, level: null, yearsOfExperience: null })
    }
  }

  private static async uniqueSkillSlug(name: string): Promise<string> {
    const base = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
    let candidate = base || 'cv-skill'
    let suffix = 1
    for (;;) {
      const taken = await Skill.query().where('slug', candidate).select('id').first()
      if (!taken) return candidate
      candidate = `${base}-${suffix}`
      suffix += 1
    }
  }
}
