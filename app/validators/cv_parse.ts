import vine from '@vinejs/vine'

const text = vine.string().trim().maxLength(120)

/** Résultat révisé de relecture — envoyé sous `{ result }`. */
export const cvParseApplyValidator = vine.create({
  result: vine.object({
    firstName: text.nullable().optional(),
    lastName: text.nullable().optional(),
    dateOfBirth: vine.string().trim().maxLength(10).nullable().optional(),
    phone: vine.string().trim().maxLength(30).nullable().optional(),
    city: text.nullable().optional(),
    country: text.nullable().optional(),
    location: vine.string().trim().maxLength(160).nullable().optional(),
    linkedinUrl: vine.string().trim().maxLength(300).nullable().optional(),
    githubUrl: vine.string().trim().maxLength(300).nullable().optional(),
    portfolioUrl: vine.string().trim().maxLength(300).nullable().optional(),
    websiteUrl: vine.string().trim().maxLength(300).nullable().optional(),
    bio: vine.string().trim().maxLength(2000).nullable().optional(),
    experiences: vine
      .array(
        vine.object({
          position: vine.string().trim().maxLength(200).nullable().optional(),
          company: vine.string().trim().maxLength(200).nullable().optional(),
          location: vine.string().trim().maxLength(160).nullable().optional(),
          description: vine.string().trim().maxLength(1500).nullable().optional(),
          startDate: vine.string().trim().maxLength(10).nullable().optional(),
          endDate: vine.string().trim().maxLength(10).nullable().optional(),
          isCurrent: vine.boolean().optional(),
        })
      )
      .maxLength(50)
      .optional(),
    educations: vine
      .array(
        vine.object({
          institution: vine.string().trim().maxLength(200).nullable().optional(),
          degree: vine.string().trim().maxLength(200).nullable().optional(),
          fieldOfStudy: vine.string().trim().maxLength(200).nullable().optional(),
          location: vine.string().trim().maxLength(160).nullable().optional(),
          description: vine.string().trim().maxLength(1500).nullable().optional(),
          startDate: vine.string().trim().maxLength(10).nullable().optional(),
          endDate: vine.string().trim().maxLength(10).nullable().optional(),
        })
      )
      .maxLength(50)
      .optional(),
    skills: vine.array(vine.string().trim().maxLength(80)).maxLength(200).optional(),
  }),
})
