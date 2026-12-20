import vine from '@vinejs/vine'
import { PERMISSIONS } from '#services/authorization'

const currentPassword = () => vine.string()

export const updateProfileValidator = vine.create({
  firstName: vine.string().trim().minLength(1).maxLength(100),
  lastName: vine.string().trim().minLength(1).maxLength(100),
  phone: vine.string().trim().maxLength(50).nullable().optional(),
})

export const updatePasswordValidator = vine.create({
  currentPassword: currentPassword(),
  password: vine.string().minLength(8).maxLength(32),
  passwordConfirmation: vine.string().minLength(8).maxLength(32).sameAs('password'),
})

export const createApiKeyValidator = vine.create({
  name: vine.string().trim().minLength(2).maxLength(80),
})

export const updateOrganizationValidator = vine.create({
  name: vine.string().trim().minLength(2).maxLength(200),
  about: vine.string().trim().maxLength(3000).nullable().optional(),
  website: vine.string().trim().maxLength(255).nullable().optional(),
  industry: vine.string().trim().maxLength(100).nullable().optional(),
  size: vine.string().trim().maxLength(50).nullable().optional(),
  email: vine.string().trim().email().maxLength(254).nullable().optional(),
  phone: vine.string().trim().maxLength(50).nullable().optional(),
  address: vine.string().trim().maxLength(255).nullable().optional(),
  city: vine.string().trim().maxLength(100).nullable().optional(),
  country: vine.string().trim().maxLength(100).nullable().optional(),
})

export const organizationRoleValidator = vine.create({
  name: vine.string().trim().minLength(2).maxLength(80),
  description: vine.string().trim().maxLength(255).nullable().optional(),
  permissions: vine.array(vine.enum(PERMISSIONS)).minLength(1).maxLength(PERMISSIONS.length),
})

export const auditLogIndexValidator = vine.create({
  page: vine.number().min(1).optional(),
  limit: vine.number().min(1).max(100).optional(),
  search: vine.string().trim().maxLength(120).nullable().optional(),
  action: vine.string().trim().maxLength(80).nullable().optional(),
})
