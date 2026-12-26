import JobSkill from '#models/job_skill'
import Skill from '#models/skill'

function slugifySkill(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'competence'
  )
}

export default class JobSkillService {
  /**
   * Remplace les compétences du poste par la liste fournie. Les noms sont
   * dédoublonnés sans tenir compte de la casse ; une compétence inconnue est
   * créée dans le référentiel global.
   */
  static async sync(jobId: string, names: string[]): Promise<void> {
    await JobSkill.query().where('job_id', jobId).delete()

    const unique = new Map<string, string>()
    for (const raw of names) {
      const name = raw.trim()
      if (!name) continue
      const key = name.toLocaleLowerCase('fr')
      if (!unique.has(key)) unique.set(key, name)
    }

    for (const name of unique.values()) {
      let skill = await Skill.query().whereRaw('lower(name) = ?', [name.toLowerCase()]).first()
      if (!skill) {
        const baseSlug = slugifySkill(name)
        let slug = baseSlug
        let suffix = 2
        while (await Skill.query().where('slug', slug).first()) {
          slug = `${baseSlug}-${suffix}`
          suffix += 1
        }
        skill = await Skill.create({ name, slug })
      }

      await JobSkill.create({
        jobId,
        skillId: skill.id,
        required: true,
      })
    }
  }
}
