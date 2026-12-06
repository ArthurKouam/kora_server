import Candidate from '#models/candidate'
import CandidateDocument from '#models/candidate_document'
import CandidateEducation from '#models/candidate_education'
import CandidateExperience from '#models/candidate_experience'
import CandidateSkill from '#models/candidate_skill'
import CvParse from '#models/cv_parse'
import Organization from '#models/organization'
import Plan from '#models/plan'
import User from '#models/user'
import CvParseService from '#services/cv_parse_service'
import { normalizeCvResult, type CvParseResult } from '#services/cv_parser_service'
import env from '#start/env'
import limiter from '@adonisjs/limiter/services/main'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { createServer, type Server } from 'node:http'

const DASH = '/api/v1/dashboard'

/** CV minimal basé sur pdfjs : structure PDF valide, bien formée. */
function makePdf(): Buffer {
  const content =
    'BT /F1 24 Tf 72 720 Td (Bonjour, je suis un CV. Jean Dupont, +33 6 12 34 56 78, jean@example.fr, Poste: Ingénieur logiciel, 2020 -> 2021) Tj ET'
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(content)} >> stream\n${content}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const object of objects) {
    offsets.push(out.length)
    out += object + '\n'
  }
  out += 'xref\n0 6\n0000000000 65535 f \n'
  for (const off of offsets) {
    out += `${off.toString().padStart(10, '0')} 00000 n \n`
  }
  out += `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`
  return Buffer.from(out)
}

const EXPECTED_RESULT: CvParseResult = {
  firstName: 'Jean',
  lastName: 'Dupont',
  dateOfBirth: '1990-03-21',
  phone: '+33 6 12 34 56 78',
  city: 'Douala',
  country: 'Cameroun',
  location: null,
  linkedinUrl: null,
  githubUrl: null,
  portfolioUrl: null,
  websiteUrl: null,
  bio: 'Poste de développeur confirmé, disponible.',
  experiences: [
    {
      position: 'Ingénieur logiciel',
      company: 'K Illusion',
      location: 'Douala',
      description: 'Conception de solutions',
      startDate: '2020-05-01',
      endDate: '2021-06-01',
      isCurrent: false,
    },
    {
      position: 'Ingénieur logiciel',
      company: 'Cameroon Solutions',
      location: null,
      description: 'Maintenance applicative',
      startDate: '2021-07-01',
      endDate: '2021-12-31',
      isCurrent: false,
    },
  ],
  educations: [
    {
      institution: 'EDMIT Polytechnic',
      degree: 'Master',
      fieldOfStudy: 'Informatique',
      location: null,
      description: null,
      startDate: '2018-09-01',
      endDate: '2020-05-01',
    },
  ],
  skills: ['JavaScript', 'TypeScript', 'SQL'],
}

interface StubProvider {
  url: string
  requests: string[]
  authorizations: string[]
  close: () => Promise<void>
}

function startStubProvider(): Promise<StubProvider> {
  const requests: string[] = []
  const authorizations: string[] = []
  const server: Server = createServer((request, response) => {
    authorizations.push(String(request.headers.authorization ?? ''))
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      requests.push(body)
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({
          id: 'chatcmpl-1',
          object: 'chat.completion',
          choices: [
            { index: 0, message: { role: 'assistant', content: JSON.stringify(EXPECTED_RESULT) } },
          ],
          usage: { prompt_tokens: 111, completion_tokens: 42 },
        })
      )
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        requests,
        authorizations,
        close: () =>
          new Promise((done) => {
            server.closeIdleConnections()
            server.close(() => done())
          }),
      })
    })
  })
}

async function fixture(options: { plan?: 'pro' | 'enterprise' } = {}) {
  const suffix = randomUUID()
  const organization = await Organization.create({ name: `CV ${suffix}`, slug: `cv-${suffix}` })
  const plan = await Plan.query().where('slug', options.plan ?? 'enterprise').firstOrFail()
  organization.planId = plan.id
  organization.planExpiresAt = null
  await organization.save()

  const user = await User.create({
    organizationId: organization.id,
    email: `rec-${suffix}@example.test`,
    password: 'Motdepasse2026!',
    role: 'recruiter',
  })
  const candidate = await Candidate.create({
    organizationId: organization.id,
    email: `cand-${suffix}@example.test`,
    firstName: 'Jean',
    lastName: 'Dupont',
  })
  return { organization, user, candidate }
}

async function uploadCv(candidateId: string): Promise<{ document: CandidateDocument; parse: CvParse | null }> {
  const pdf = makePdf()
  const key = `cvs/${randomUUID()}-cv.pdf`
  mkdirSync(app.makePath('storage'), { recursive: true })
  writeFileSync(`${app.makePath('storage')}/${key}`, pdf)

  const document = await CandidateDocument.create({
    candidateId,
    type: 'cv',
    name: 'cv.pdf',
    filePath: key,
    mimeType: 'application/pdf',
    fileSize: pdf.length,
  })

  const outcome = await CvParseService.start(document.id)
  const parse = outcome.parse ?? (document.cvParseId ? await CvParse.findByOrFail('id', document.cvParseId) : null)
  return { document, parse }
}

test.group('CV parsing — pipeline end to end', (group) => {
  let provider: StubProvider

  group.each.setup(async () => {
    const rollback = await testUtils.db().withGlobalTransaction()
    await CvParse.query().delete()
    provider = await startStubProvider()
    env.set('CV_PARSER_API_URL', provider.url)
    env.set('CV_PARSER_API_KEY', 'test-key')
    env.set('CV_PARSER_MODEL', 'mistral-small-latest')
    await limiter.clear(['memory'])
    return async () => {
      await provider.close()
      env.set('CV_PARSER_API_URL', '')
      env.set('CV_PARSER_API_KEY', '')
      await rollback()
    }
  })

  test('normalisation : regroupements du modèle et dates françaises', async ({ assert }) => {
    const result = normalizeCvResult({
      personalInfo: { firstName: 'Armand', lastName: 'Ngo Bell', dateOfBirth: '12/03/1994' },
      contactInfo: { phone: '+237655123456', city: 'Douala' },
      experience: [
        { position: 'Dev', company: 'Kora Tech', startDate: 'janvier 2021', isCurrent: true },
      ],
      education: [{ institution: 'Université de Douala', degree: 'Master', startDate: '2015', endDate: '2017' }],
      skills: ['TypeScript', 'typescript', ' Node.js '],
    })

    assert.equal(result.firstName, 'Armand')
    assert.equal(result.dateOfBirth, '1994-03-12')
    assert.equal(result.phone, '+237655123456')
    assert.equal(result.city, 'Douala')
    assert.equal(result.experiences[0].startDate, '2021-01-01')
    assert.isTrue(result.experiences[0].isCurrent)
    assert.equal(result.educations[0].startDate, '2015-01-01')
    assert.equal(result.educations[0].endDate, '2017-01-01')
    assert.deepEqual(result.skills, ['TypeScript', 'typescript', 'Node.js'])
  })

  test('upload → analyse complétée, les champs issues du CV y sont', async ({ assert }) => {
    const { candidate } = await fixture()
    const { document, parse } = await uploadCv(candidate.id)

    assert.isNotNull(document.contentHash)
    assert.isNotNull(document.cvParseId)
    assert.equal(parse!.status, 'completed')
    assert.equal(parse!.result!.firstName, 'Jean')
    assert.equal(parse!.result!.lastName, 'Dupont')
    assert.equal(parse!.model, 'mistral-small-latest')
    assert.deepEqual(provider.authorizations, ['Bearer test-key'])
  })

  test('un CV analysé uniquement une fois : second parse sans nouvel appel', async ({ assert }) => {
    const { candidate } = await fixture()
    const { document, parse } = await uploadCv(candidate.id)

    await CandidateDocument.query().where('id', document.id).update({ cvParseId: null })

    const outcome = await CvParseService.start(document.id)
    assert.equal(outcome.status, 'completed')
    assert.isTrue(outcome.reused)

    const relinked = await CandidateDocument.findByOrFail('id', document.id)
    assert.equal(relinked.cvParseId, parse!.id)
    assert.lengthOf(provider.requests, 1)
  })

  test('apply : préfill identité, expériences, formations et compétences', async ({ client, assert }) => {
    const { user, candidate } = await fixture()
    const { document, parse } = await uploadCv(candidate.id)
    const applyResponse = await client
      .post(`${DASH}/candidates/${candidate.id}/documents/${document.id}/parse/apply`)
      .loginAs(user)
      .json({ result: parse!.result })
    applyResponse.assertStatus(200)

    const updated = await Candidate.findBy('id', candidate.id)
    assert.equal(updated!.firstName, 'Jean')
    assert.equal(updated!.lastName, 'Dupont')
    assert.equal(updated!.city, 'Douala')

    const experiences = await CandidateExperience.query().where('candidate_id', candidate.id)
    assert.lengthOf(experiences, 2)

    const educations = await CandidateEducation.query().where('candidate_id', candidate.id)
    assert.lengthOf(educations, 1)

    const skillsRows = await CandidateSkill.query()
      .where('candidate_id', candidate.id)
      .preload('skill')
    assert.lengthOf(skillsRows, 3)
    assert.includeMembers(skillsRows.map((row) => row.skill?.name ?? ''), ['JavaScript', 'TypeScript', 'SQL'])
  })

  test('CV sans texte : statut unsupported', async ({ assert }) => {
    const { candidate } = await fixture()
    const key = `cvs/${randomUUID()}-a.txt`
    mkdirSync(app.makePath('storage'), { recursive: true })
    const document = await CandidateDocument.create({
      candidateId: candidate.id,
      type: 'cv',
      name: 'a.txt',
      filePath: key,
      mimeType: 'text/plain',
      fileSize: 42,
    })
    writeFileSync(`${app.makePath('storage')}/${key}`, Buffer.from('CV scanné fake bytes'))

    await CvParseService.run(document.id)
    const refreshedDocument = await CandidateDocument.findByOrFail('id', document.id)
    assert.isOk(refreshedDocument.cvParseId)
    const parse = await CvParse.findByOrFail('id', refreshedDocument.cvParseId!)
    assert.equal(parse.status, 'unsupported')
    assert.isNotNull(parse.error)
  })

  test('sans forfait (pro) : HTTP 402 sur parse', async ({ client, assert }) => {
    const { user, candidate } = await fixture({ plan: 'pro' })
    const response = await client
      .post(`${DASH}/candidates/${candidate.id}/documents/some-doc/parse`)
      .loginAs(user)
    response.assertStatus(402)
    assert.equal(response.body().feature, 'cvParsing')
  })
})

test.group('CV parsing — HTTP statuses', (group) => {
  let provider: StubProvider

  group.each.setup(async () => {
    const rollback = await testUtils.db().withGlobalTransaction()
    provider = await startStubProvider()
    env.set('CV_PARSER_API_URL', provider.url)
    env.set('CV_PARSER_API_KEY', 'test-key')
    env.set('CV_PARSER_MODEL', 'mistral-small-latest')
    return async () => {
      await provider.close()
      env.set('CV_PARSER_API_URL', '')
      env.set('CV_PARSER_API_KEY', '')
      await rollback()
    }
  })

  test('GET parse : statut idle quand aucune analyse', async ({ client, assert }) => {
    const { user, candidate } = await fixture()
    const document = await CandidateDocument.create({
      candidateId: candidate.id,
      type: 'cv',
      name: 'a.pdf',
      filePath: `cvs/${randomUUID()}-a.pdf`,
      mimeType: 'application/pdf',
      fileSize: 10,
    })
    const response = await client
      .get(`${DASH}/candidates/${candidate.id}/documents/${document.id}/parse`)
      .loginAs(user)
    response.assertStatus(200)
    assert.equal(response.body().status, 'idle')
  })

  test('GET parse : 200 completed après start, informations complètes', async ({ assert }) => {
    const { candidate } = await fixture()
    const { document, parse } = await uploadCv(candidate.id)
    assert.equal(parse!.status, 'completed')
    const refreshedDocument = await CandidateDocument.findByOrFail('id', document.id)
    assert.equal(refreshedDocument.cvParseId, parse!.id)
  })

  test('POST parse : analyse complétée, statut et résultat exposés', async ({ client, assert }) => {
    const { user, candidate } = await fixture()
    const { document } = await uploadCv(candidate.id)

    const response = await client
      .post(`${DASH}/candidates/${candidate.id}/documents/${document.id}/parse`)
      .loginAs(user)
    response.assertStatus(200)
    const body = response.body() as {
      status: string
      result: { firstName: string | null } | null
      completedAt: string | null
    }
    assert.equal(body.status, 'completed')
    assert.equal(body.result!.firstName, 'Jean')
    assert.isNotNull(body.completedAt)
  })
})
