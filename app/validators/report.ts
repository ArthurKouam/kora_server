import vine from '@vinejs/vine'

/** Periode du tableau de bord Rapports (jours glissants, aujourd'hui inclus). */
export const reportQueryValidator = vine.create({
  days: vine.number().in([7, 30, 90]).optional(),
})
