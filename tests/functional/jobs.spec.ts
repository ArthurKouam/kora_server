import Application from '#models/application'
import Candidate from '#models/candidate'
import Job from '#models/job'
import Organization from '#models/organization'
import User from '#models/user'
import testUtils from '@adonisjs/core/services/test_utils'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { randomUUID } from 'node:crypto'

type ApplicationStatus =
  | 'new'
  | 'shortlisted'
  | 'interview'
  | 'offer'
  | 'hired'
  | 'rejected'
  | 'withdrawn'

async function createApplication(
  job: Job,
  organizationId: string,
  status: ApplicationStatus
): Promise<void> {
  const suffix = randomUUID()
  const candidate = await Candidate.create({
    organizationId,
    email: `candidate-${suffix}@example.test`,
    firstName: 'Marie',
    lastName: 'Dupont',
  })

  await Application.create({
    jobId: job.id,
    candidateId: candidate.id,
    status,
    source: 'career_page',
    appliedAt: DateTime.now(),
  })
}

test.group('Postes — liste', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('expose le pipeline par statut pour chaque poste', async ({ client, assert }) => {
    const suffix = randomUUID()
    const organization = await Organization.create({
      name: `Org ${suffix}`,
      slug: `org-${suffix}`,
    })
    const user = await User.create({
      organizationId: organization.id,
      email: `owner-${suffix}@example.test`,
      password: 'Motdepasse2026!',
      role: 'owner',
      firstName: 'Awa',
      lastName: 'Recruteur',
    })
    const job = await Job.create({
      organizationId: organization.id,
      createdBy: user.id,
      title: `Développeur ${suffix.slice(0, 8)}`,
      slug: `job-${suffix}`,
      status: 'published',
      headcount: 1,
      publishedAt: DateTime.now(),
    })

    await createApplication(job, organization.id, 'new')
    await createApplication(job, organization.id, 'new')
    await createApplication(job, organization.id, 'interview')
    await createApplication(job, organization.id, 'hired')

    const response = await client.get('/api/v1/dashboard/jobs').loginAs(user)
    response.assertStatus(200)

    const body = response.body() as unknown as {
      data: Array<{
        id: string
        pipeline: { total: number; byStatus: Record<string, number> }
      }>
    }
    const row = body.data.find((item) => item.id === job.id)

    assert.exists(row)
    assert.equal(row!.pipeline.total, 4)
    assert.equal(row!.pipeline.byStatus.new, 2)
    assert.equal(row!.pipeline.byStatus.interview, 1)
    assert.equal(row!.pipeline.byStatus.hired, 1)
    assert.equal(row!.pipeline.byStatus.shortlisted, 0)
    assert.equal(row!.pipeline.byStatus.rejected, 0)
    assert.equal(row!.pipeline.byStatus.withdrawn, 0)
  })
})
