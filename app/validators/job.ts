import vine from '@vinejs/vine'

/**
 * Validator for creating a new job
 */
export const createJobValidator = vine.create({
  title: vine.string().trim().minLength(1).maxLength(255),

  slug: vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(255)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),

  description: vine.string().trim().minLength(1),

  location: vine.string().nullable(),
  city: vine.string().nullable(),
  country: vine.string().nullable(),

  employmentType: vine.enum([
    'full_time',
    'part_time',
    'contract',
    'internship',
    'freelance',
    'temporary',
  ]),

  workplaceType: vine.enum(['onsite', 'remote', 'hybrid']),

  experienceLevel: vine.string().trim().minLength(1),

  salaryMin: vine.number().min(0).nullable(),
  salaryMax: vine.number().min(0).nullable(),

  salaryCurrency: vine.string().trim().maxLength(3).nullable(),

  showSalary: vine.boolean().optional(),

  skills: vine
    .array(vine.string().trim().minLength(1).maxLength(80))
    .maxLength(30)
    .optional(),

  headcount: vine.number().min(1),

  status: vine.enum(['draft', 'published', 'paused', 'closed', 'archived']),

  closingDate: vine.date().nullable(),

  /**
   * Équipe initiale du poste (responsable + évaluateurs). Ignorée si le
   * créateur n'a pas les droits de gestion d'équipe : le créateur devient
   * alors lui-même responsable du poste.
   */
  team: vine
    .array(
      vine.object({
        userId: vine.string().trim().uuid(),
        role: vine.enum(['manager', 'evaluator']),
        description: vine.string().trim().maxLength(255).nullable().optional(),
      })
    )
    .optional(),
})

/**
 * Validator for updating a job
 */
export const updateJobValidator = vine.create({
  title: vine.string().trim().minLength(1).maxLength(255).optional(),

  slug: vine
    .string()
    .trim()
    .minLength(1)
    .maxLength(255)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),

  description: vine.string().trim().minLength(1).nullable().optional(),

  location: vine.string().nullable().optional(),
  city: vine.string().nullable().optional(),
  country: vine.string().nullable().optional(),

  employmentType: vine
    .enum(['full_time', 'part_time', 'contract', 'internship', 'freelance', 'temporary'])
    .nullable()
    .optional(),

  workplaceType: vine.enum(['onsite', 'remote', 'hybrid']).nullable().optional(),

  experienceLevel: vine.string().trim().minLength(1).nullable().optional(),

  salaryMin: vine.number().min(0).nullable().optional(),

  salaryMax: vine.number().min(0).nullable().optional(),

  salaryCurrency: vine.string().trim().maxLength(3).nullable().optional(),

  showSalary: vine.boolean().optional(),

  skills: vine
    .array(vine.string().trim().minLength(1).maxLength(80))
    .maxLength(30)
    .optional(),

  headcount: vine.number().min(1).optional(),

  status: vine.enum(['draft', 'published', 'paused', 'closed', 'archived']).nullable().optional(),

  closingDate: vine.date().nullable().optional(),
})

/**
 * Copie d'un formulaire depuis un autre poste comme brouillon du poste cible.
 *
 * `sourceVersionId` est optionnel : par défaut on prend la version publiée du
 * poste source, sinon sa plus récente version.
 */
export const duplicateJobFormValidator = vine.create({
  sourceJobId: vine.string().uuid(),
  sourceVersionId: vine.string().uuid().optional(),
})
