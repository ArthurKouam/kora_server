import JobMemberService from '#services/job_member_service'
import Organization from '#models/organization'
import Plan from '#models/plan'
import User from '#models/user'
import { BaseSeeder } from '@adonisjs/lucid/seeders'
import { DateTime } from 'luxon'

export default class CreateDemoOrganizationSeeder extends BaseSeeder {
  static environment = ['development', 'testing']

  async run() {
    const existing = await Organization.findBy('slug', 'acme-corp')
    if (existing) {
      await JobMemberService.ensureJobRoles(existing.id)
      return
    }

    // Le vivier de talents est une capacité déclarée au forfait Pro
    // (`plans.features.talentPool`) : la démo doit pouvoir la montrer.
    const plan = await Plan.findBy('slug', 'pro')

    const organization = await Organization.create({
      name: 'Acme Corp',
      slug: 'acme-corp',
      description:
        "Acme Corp accompagne les entreprises européennes et africaines dans leur transformation digitale, avec des équipes produit réparties entre Paris, Douala et Dakar.",
      about:
        "Nous concevons des produits numériques utiles et durables : plateformes SaaS, outils métiers et expériences web à fort impact. Nos équipes pluridisciplinaires travaillent en mode produit, avec une forte culture de la qualité et du partage.",
      website: 'https://www.acme-corp.test',
      industry: 'Technologie',
      size: '51-200',
      email: 'contact@acme.test',
      phone: '+33 1 84 80 12 34',
      city: 'Paris',
      country: 'France',
      planId: plan?.id ?? null,
      planExpiresAt: plan ? DateTime.now().plus({ days: 30 }) : null,
    })

    await User.createMany([
      {
        firstName: 'Arthur',
        lastName: 'Kouam',
        email: 'arthur@acme.test',
        password: 'password123',
        role: 'owner',
        organizationId: organization.id,
        emailVerifiedAt: DateTime.now(),
      },
      {
        firstName: 'Nadia',
        lastName: 'Benali',
        email: 'nadia@acme.test',
        password: 'password123',
        role: 'admin',
        organizationId: organization.id,
        emailVerifiedAt: DateTime.now(),
      },
      {
        firstName: 'Sarah',
        lastName: 'Ndongo',
        email: 'sarah@acme.test',
        password: 'password123',
        role: 'recruiter',
        organizationId: organization.id,
        emailVerifiedAt: DateTime.now(),
      },
      {
        firstName: 'Marc',
        lastName: 'Laurent',
        email: 'marc@acme.test',
        password: 'password123',
        role: 'member',
        organizationId: organization.id,
        emailVerifiedAt: DateTime.now(),
      },
      {
        firstName: 'Thomas',
        lastName: 'Girard',
        email: 'thomas@acme.test',
        password: 'password123',
        role: 'member',
        organizationId: organization.id,
        emailVerifiedAt: DateTime.now(),
      },
    ])

    await JobMemberService.ensureJobRoles(organization.id)
  }
}
