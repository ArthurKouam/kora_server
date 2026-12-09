import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * L'API externe (gestion des clés + endpoints en lecture) est incluse à
 * partir du forfait Pro, à 20 000 XAF/mois. Elle reste réservée aux forfaits
 * supérieurs côté données : la capacité est lue dans `plans.features.api`,
 * jamais déduite du prix.
 */
export default class extends BaseSchema {
  protected tableName = 'plans'

  async up() {
    await this.raw(
      `UPDATE ${this.tableName}
          SET features = jsonb_set(
            features,
            '{api}',
            COALESCE(features->'api', '{}'::jsonb)
              || '{"label":"API et intégrations","defined":true}'::jsonb
          )
        WHERE slug = ?`,
      ['pro']
    )
  }

  async down() {
    await this.raw(
      `UPDATE ${this.tableName}
          SET features = jsonb_set(
            features,
            '{api}',
            COALESCE(features->'api', '{}'::jsonb) || '{"defined":false}'::jsonb
          )
        WHERE slug = ?`,
      ['pro']
    )
  }
}
