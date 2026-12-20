import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Remet `plans.features` en accord avec ce qui est réellement livré.
 *
 * `defined: false` signifie « capacité pas encore dans le produit » et le
 * frontend l'affiche « (à définir) ». Or plusieurs capacités sont déjà
 * livrées et leur périmètre est déjà tranché : les laisser dans un forfait
 * qui ne les inclut pas les présente à tort comme « à définir ».
 *
 * - `cvParsing` : livré (analyse des CV), capacité Enterprise (cf. commit
 *   d0218f3). Retiré de Plus et Pro qui ne l'incluent pas.
 * - `api` (Pro+), `talentPool` (Pro+), `interviewTools` (Pro+),
 *   `prioritySupport` (Pro+), `contractSupport` et `sla` (Enterprise) :
 *   retirés du forfait Plus. `contractSupport` et `sla` sont aussi retirés de
 *   Pro (Enterprise uniquement).
 *
 * Reste `permissions` sur Pro (« Renforcés si disponibles »), réellement non
 * défini : c'est le seul `defined: false` qui subsiste et il fait l'objet du
 * rapport envoyé à l'équipe produit.
 */
export default class extends BaseSchema {
  protected tableName = 'plans'

  async up() {
    for (const key of [
      'api',
      'talentPool',
      'interviewTools',
      'prioritySupport',
      'contractSupport',
      'sla',
      'cvParsing',
    ]) {
      await this.raw(`UPDATE ${this.tableName} SET features = features - ? WHERE slug = 'plus'`, [
        key,
      ])
    }

    for (const key of ['contractSupport', 'sla', 'cvParsing']) {
      await this.raw(`UPDATE ${this.tableName} SET features = features - ? WHERE slug = 'pro'`, [
        key,
      ])
    }

    // Enterprise inclut déjà toutes ces capacités : on s'assure que le parsing
    // des CV y reste marqué comme livré.
    await this.raw(
      `UPDATE ${this.tableName}
          SET features = jsonb_set(
            features,
            '{cvParsing}',
            COALESCE(features->'cvParsing', '{}'::jsonb) || '{"defined":true}'::jsonb
          )
        WHERE slug = 'enterprise'`
    )
  }

  async down() {
    const restored: Record<string, Record<string, { label: string; defined: boolean }>> = {
      plus: {
        api: { label: 'API et intégrations', defined: false },
        talentPool: { label: 'Vivier de talents', defined: false },
        interviewTools: { label: 'Outils avancés', defined: false },
        prioritySupport: { label: 'Support prioritaire', defined: false },
        contractSupport: { label: 'Support contractuel', defined: false },
        sla: { label: 'SLA', defined: false },
        cvParsing: { label: 'Parsing des CV', defined: false },
      },
      pro: {
        contractSupport: { label: 'Support contractuel', defined: false },
        sla: { label: 'SLA', defined: false },
        cvParsing: { label: 'Parsing des CV', defined: false },
      },
    }

    for (const [slug, features] of Object.entries(restored)) {
      for (const [key, feature] of Object.entries(features)) {
        await this.raw(
          `UPDATE ${this.tableName}
              SET features = features || ?::jsonb
            WHERE slug = ? AND NOT jsonb_exists(features, ?)`,
          [JSON.stringify({ [key]: feature }), slug, key]
        )
      }
    }
  }
}
