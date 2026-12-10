import Application from '#models/application'
import Candidate from '#models/candidate'
import Job from '#models/job'
import Organization from '#models/organization'
import User from '#models/user'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { randomUUID } from 'node:crypto'

async function fixtures(status = 'new') {
  const suffix = randomUUID()
  const organization = await Organization.create({ name: `Org ${suffix}`, slug: `org-${suffix}` })
  const user = await User.create({
    organizationId: organization.id,
    email: `staff-${suffix}@example.test`,
    password: 'not-used-in-tests',
    role: 'recruiter',
  })
  const candidate = await Candidate.create({
    organizationId: organization.id,
    email: `candidate-${suffix}@example.test`,
    firstName: 'Jean',
    lastName: 'Candidat',
  })
  const job = await Job.create({
    organizationId: organization.id,
    createdBy: user.id,
    title: 'Développeur',
    slug: `job-${suffix}`,
    status: 'published',
    headcount: 1,
  })
  const application = await Application.create({
    jobId: job.id,
    candidateId: candidate.id,
    status,
    appliedAt: DateTime.now(),
  })
  return { organization, user, candidate, job, application }
}

function statusUrl(application: Application) {
  return `/api/v1/dashboard/applications/${application.id}/status`
}

test.group('Application status updates', (group) => {
  group.each.setup(async () => {
    const rollback = await testUtils.db().withGlobalTransaction()
    await limiter.clear(['memory'])
    return rollback
  })

  test('déplace une candidature dans le pipeline', async ({ client, assert }) => {
    const { user, application } = await fixtures('new')

    const response = await client
      .put(statusUrl(application))
      .loginAs(user)
      .json({ status: 'shortlisted' })

    response.assertStatus(200)
    const body = response.body() as { status: string }
    assert.equal(body.status, 'shortlisted')

    const refreshed = await Application.findByOrFail('id', application.id)
    assert.equal(refreshed.status, 'shortlisted')
  })

  for (const terminal of ['hired', 'rejected', 'withdrawn']) {
    test(`refuse de sortir d'un statut terminal (${terminal})`, async ({ client, assert }) => {
      const { user, application } = await fixtures(terminal)

      const response = await client
        .put(statusUrl(application))
        .loginAs(user)
        .json({ status: 'new' })

      response.assertStatus(422)
      const body = response.body() as { error: string }
      assert.equal(body.error, 'Application is in a terminal status and cannot be moved')

      const refreshed = await Application.findByOrFail('id', application.id)
      assert.equal(refreshed.status, terminal)
    })
  }

  test("refuse l'ancien statut screening", async ({ client }) => {
    const { user, application } = await fixtures('new')

    const response = await client
      .put(statusUrl(application))
      .loginAs(user)
      .json({ status: 'screening' })

    response.assertStatus(422)
  })
})
