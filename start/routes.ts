/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| The routes file is used for defining the HTTP routes.
|
*/

import { middleware } from '#start/kernel'
import {
  careerApplyThrottle,
  careerListThrottle,
  externalApiThrottle,
  informationRequestGetIpThrottle,
  informationRequestGetTokenThrottle,
  informationRequestPostIpThrottle,
  informationRequestPostTokenThrottle,
  forgotPasswordThrottle,
  jobSeekerApplyThrottle,
  jobSeekerForgotThrottle,
  jobSeekerListThrottle,
  jobSeekerLoginThrottle,
  jobSeekerResendThrottle,
  jobSeekerResetThrottle,
  jobSeekerSignupThrottle,
  jobSeekerVerifyThrottle,
  loginThrottle,
  otpResendThrottle,
  otpVerifyThrottle,
  passwordResetThrottle,
  signupThrottle,
  teamInvitationGetIpThrottle,
  teamInvitationGetTokenThrottle,
  teamInvitationPostIpThrottle,
  teamInvitationPostTokenThrottle,
} from '#start/limiter'
import router from '@adonisjs/core/services/router'
import { controllers } from '#generated/controllers'
import { healthChecks } from '#start/health'

const InformationRequestsController = () => import('#controllers/information_requests_controller')

/**
 * Sonde Tenkai / load balancer : 200 si l'app et PostgreSQL répondent, 503 sinon.
 */
router.get('/health', async ({ response }) => {
  const report = await healthChecks.run()
  return report.isHealthy ? response.ok(report) : response.serviceUnavailable(report)
})

router
  .group(() => {
    router
      .group(() => {
        router.post('signup', [controllers.NewAccount, 'store']).use([signupThrottle])
        router.post('login', [controllers.Sessions, 'login']).use([loginThrottle])

        // Mot de passe oublié - public, l'utilisateur ayant perdu ses accès.
        router
          .post('forgot-password', [controllers.PasswordReset, 'forgot'])
          .use([forgotPasswordThrottle])
        router
          .get('reset-password/:token', [controllers.PasswordReset, 'show'])
          .use([passwordResetThrottle])
        router
          .post('reset-password/:token', [controllers.PasswordReset, 'update'])
          .use([passwordResetThrottle])
      })
      .prefix('auth')
      .as('auth')

    router
      .group(() => {
        router.get('profile', [controllers.Profile, 'show'])
        router.put('profile', [controllers.Profile, 'update'])
        router.put('password', [controllers.Profile, 'updatePassword'])
        router
          .put('organization', [controllers.Profile, 'updateOrganization'])
          .use(middleware.permission({ permission: ['settings.org'] }))
        router.post('logout', [controllers.Sessions, 'destroy'])
      })
      .prefix('account')
      .as('profile')
      .use(middleware.auth())

    /**
     * Clés d'API - capacité Enterprise.
     *
     * Le verrou de forfait passe avant le RBAC (comme pour le vivier) : inutile
     * de laisser deviner une fonctionnalité absente du forfait. La création et
     * la révocation restent réservées à owner/admin via `settings.org`, car une
     * clé donne accès à toutes les données de l'organisation.
     */
    router
      .group(() => {
        router.get('api-keys', [controllers.ApiKeys, 'index'])
        router.post('api-keys', [controllers.ApiKeys, 'store'])
        router.delete('api-keys/:id', [controllers.ApiKeys, 'destroy'])
      })
      .prefix('settings')
      .use([
        middleware.auth(),
        middleware.requireOrganization(),
        middleware.planFeature({ feature: 'api', label: 'API et intégrations' }),
        middleware.permission({ permission: ['settings.org'] }),
      ])

    /**
     * Rôles personnalisés (forfait Pro+) et journal d'audit.
     *
     * Le verrou de forfait reste distinct de `settings.org` : un administrateur
     * sans la capacité voit un 402 explicite plutôt qu'un écran vide.
     */
    router
      .group(() => {
        router.get('roles', [controllers.OrganizationRoles, 'index'])
        router.post('roles', [controllers.OrganizationRoles, 'store'])
        router.put('roles/:id', [controllers.OrganizationRoles, 'update'])
        router.delete('roles/:id', [controllers.OrganizationRoles, 'destroy'])
      })
      .prefix('settings')
      .use([
        middleware.auth(),
        middleware.requireOrganization(),
        middleware.planFeature({ feature: 'permissions', label: 'rôles personnalisés' }),
        middleware.permission({ permission: ['settings.org'] }),
      ])

    router
      .group(() => {
        router.get('audit-logs', [controllers.AuditLogs, 'index'])
      })
      .prefix('settings')
      .use([
        middleware.auth(),
        middleware.requireOrganization(),
        middleware.planFeature({ feature: 'audit', label: "journal d'audit" }),
        middleware.permission({ permission: ['settings.org'] }),
      ])

    /**
     * Facturation - plans, abonnement, paiement Mobile Money.
     *
     * `/plans` est public : la page tarifs doit s'afficher sans compte.
     * Le webhook est hors du groupe authentifié (la confiance vient de la
     * signature HMAC) mais reste protégé par `auth_middleware` : aucune
     * donnée du tenant n'y est lu, seul le statut d'un paiement.
     *
     * `export` n'est volontairement PAS soumis à `activeSubscription` :
     * une organisation expirée doit pouvoir récupérer ses candidatures.
     */
    router
      .group(() => {
        router.get('plans', [controllers.Billing, 'plans'])
      })
      .prefix('billing')

    router
      .group(() => {
        router.post('webhooks/notchpay', [controllers.BillingWebhook, 'handle'])
      })
      .prefix('billing')

    router
      .group(() => {
        router.get('subscription', [controllers.Billing, 'subscription'])
      })
      .prefix('billing')
      .use(middleware.auth())

    /**
     * Tout ce qui engage l'organisation (paiements, checkout, export global)
     * est réservé aux owner/admin via `billing.manage`. `/subscription` reste
     * hors de ce groupe : la sidebar et le vivier de talents en ont besoin
     * pour tous les rôles.
     */
    router
      .group(() => {
        router.get('payments', [controllers.Billing, 'payments'])
        router.get('payments/:reference', [controllers.Billing, 'showPayment'])
        router.get('applications/export', [controllers.Billing, 'exportApplications'])
        router.post('checkout', [controllers.Billing, 'checkout'])
        router.post('confirm', [controllers.Billing, 'confirm'])
      })
      .prefix('billing')
      .use(middleware.auth())
      .use(middleware.permission({ permission: ['billing.manage'] }))

    router
      .group(() => {
        router
          .get('orgs/:orgSlug/jobs', [controllers.CareerJobs, 'index'])
          .use([careerListThrottle])
        router.get('orgs/:orgSlug/jobs/:jobSlug', [controllers.CareerJobs, 'show'])
        router
          .post('orgs/:orgSlug/jobs/:jobSlug/apply', [controllers.CareerApplications, 'apply'])
          .use([careerApplyThrottle])
        router
          .post('orgs/:orgSlug/jobs/:jobSlug/verify', [controllers.CareerApplications, 'verify'])
          .use([otpVerifyThrottle])
        router
          .post('orgs/:orgSlug/jobs/:jobSlug/verify/resend', [
            controllers.CareerApplications,
            'resendOtp',
          ])
          .use([otpResendThrottle])
        router.get('interview-slots/:token', [controllers.CareerInterviews, 'showSlotRequest'])
        router.get('interview-invitations/:token', [controllers.CareerInterviews, 'showInvitation'])
        router.post('interview-slots/:token', [controllers.CareerInterviews, 'submitSlots'])
        router.post('interview-confirmations/:token', [
          controllers.CareerInterviews,
          'respondToInvitation',
        ])
        router
          .get('information-requests/:token', [InformationRequestsController, 'publicShow'])
          .use([informationRequestGetIpThrottle, informationRequestGetTokenThrottle])
        router
          .post('information-requests/:token', [InformationRequestsController, 'publicSubmit'])
          .use([informationRequestPostIpThrottle, informationRequestPostTokenThrottle])
        router
          .get('team-invitations/:token', [controllers.TeamInvitations, 'publicShow'])
          .use([teamInvitationGetIpThrottle, teamInvitationGetTokenThrottle])
        router
          .post('team-invitations/:token/accept', [controllers.TeamInvitations, 'publicAccept'])
          .as('team_invitations.accept')
          .use([teamInvitationPostIpThrottle, teamInvitationPostTokenThrottle])
        router
          .post('team-invitations/:token', [controllers.TeamInvitations, 'publicAccept'])
          .as('team_invitations.accept_legacy')
          .use([teamInvitationPostIpThrottle, teamInvitationPostTokenThrottle])
        router
          .get('invitations/:token', [controllers.TeamInvitations, 'publicShow'])
          .as('team_invitations.public_show_alias')
          .use([teamInvitationGetIpThrottle, teamInvitationGetTokenThrottle])
        router
          .post('invitations/:token/accept', [controllers.TeamInvitations, 'publicAccept'])
          .as('team_invitations.accept_alias')
          .use([teamInvitationPostIpThrottle, teamInvitationPostTokenThrottle])
        router
          .post('invitations/:token', [controllers.TeamInvitations, 'publicAccept'])
          .as('team_invitations.accept_legacy_alias')
          .use([teamInvitationPostIpThrottle, teamInvitationPostTokenThrottle])
      })
      .prefix('career')

    /**
     * ── Portail candidat (Job Seeker) ──────────────────────────────────
     *
     * Authentification séparée du staff : guard `job_seeker_web`, compteurs de
     * rate limiting dédiés. Aucune route de ce groupe ne donne accès aux
     * données d'une organisation tant que le candidat n'a pas postulé.
     */
    router
      .group(() => {
        router
          .post('auth/signup', [controllers.JobSeekerAuth, 'signup'])
          .use([jobSeekerSignupThrottle])
        router
          .post('auth/login', [controllers.JobSeekerAuth, 'login'])
          .use([jobSeekerLoginThrottle])
        router
          .post('auth/verify-email', [controllers.JobSeekerAuth, 'verifyEmail'])
          .use([jobSeekerVerifyThrottle])
        router
          .post('auth/resend-verification', [controllers.JobSeekerAuth, 'resendVerification'])
          .use([jobSeekerResendThrottle])
        router
          .post('auth/forgot-password', [controllers.JobSeekerAuth, 'forgotPassword'])
          .use([jobSeekerForgotThrottle])
        router
          .post('auth/reset-password', [controllers.JobSeekerAuth, 'resetPassword'])
          .use([jobSeekerResetThrottle])
      })
      .prefix('job-seeker')

    router
      .group(() => {
        router.post('auth/logout', [controllers.JobSeekerAuth, 'logout'])
        router.get('me', [controllers.JobSeekerAuth, 'me'])

        router.get('profile', [controllers.JobSeekerProfile, 'show'])
        router.put('profile', [controllers.JobSeekerProfile, 'update'])
        router.put('password', [controllers.JobSeekerProfile, 'updatePassword'])
        router.delete('account', [controllers.JobSeekerProfile, 'destroy'])

        router.post('experiences', [controllers.JobSeekerProfile, 'storeExperience'])
        router.put('experiences/:id', [controllers.JobSeekerProfile, 'updateExperience'])
        router.delete('experiences/:id', [controllers.JobSeekerProfile, 'destroyExperience'])

        router.post('educations', [controllers.JobSeekerProfile, 'storeEducation'])
        router.put('educations/:id', [controllers.JobSeekerProfile, 'updateEducation'])
        router.delete('educations/:id', [controllers.JobSeekerProfile, 'destroyEducation'])

        router.get('skills/catalog', [controllers.JobSeekerProfile, 'skillsCatalog'])
        router.put('skills', [controllers.JobSeekerProfile, 'setSkills'])

        router.get('documents', [controllers.JobSeekerDocuments, 'index'])
        router.post('documents', [controllers.JobSeekerDocuments, 'store'])
        router.post('documents/:id/default', [controllers.JobSeekerDocuments, 'setDefault'])
        router.delete('documents/:id', [controllers.JobSeekerDocuments, 'destroy'])
        router.get('documents/:id/download', [controllers.JobSeekerDocuments, 'download'])

        router.get('jobs', [controllers.JobSeekerJobs, 'index']).use([jobSeekerListThrottle])
        router.get('jobs/:jobId', [controllers.JobSeekerJobs, 'show'])
        router
          .post('jobs/:jobId/apply', [controllers.JobSeekerJobs, 'apply'])
          .use([jobSeekerApplyThrottle])

        router.get('applications', [controllers.JobSeekerApplications, 'index'])
        router.get('applications/:id', [controllers.JobSeekerApplications, 'show'])
        router.get('applications/:id/cv', [controllers.JobSeekerApplications, 'downloadCv'])
        router.post('applications/:id/withdraw', [controllers.JobSeekerApplications, 'withdraw'])
      })
      .prefix('job-seeker')
      .use(middleware.auth({ guards: ['job_seeker_web'] }))

    router
      .group(() => {
        router.get('stats', [controllers.Dashboard, 'stats'])
        router.get('upcoming-interviews', [controllers.Dashboard, 'upcomingInterviews'])
        router.get('application-status-stats', [controllers.Dashboard, 'applicationStatusStats'])
        router.get('job-status-stats', [controllers.Dashboard, 'jobStatusStats'])
        router.get('reports', [controllers.Reports, 'index'])

        router
          .group(() => {
            router.get('members', [controllers.TeamInvitations, 'members'])
            router.get('invitations', [controllers.TeamInvitations, 'index'])
            router.get('invitations/:id', [controllers.TeamInvitations, 'show'])
            router
              .post('invitations', [controllers.TeamInvitations, 'store'])
              .use(middleware.permission({ permission: ['team.invite'] }))
            router
              .post('invitations/:id/resend', [controllers.TeamInvitations, 'resend'])
              .use(middleware.permission({ permission: ['team.invite'] }))
            router
              .post('invitations/:id/cancel', [controllers.TeamInvitations, 'cancel'])
              .use(middleware.permission({ permission: ['team.invite'] }))
            router
              .put('members/:id/role', [controllers.TeamInvitations, 'updateMemberRole'])
              .use(middleware.permission({ permission: ['team.invite'] }))
            router
              .delete('members/:id', [controllers.TeamInvitations, 'removeMember'])
              .use(middleware.permission({ permission: ['team.invite'] }))
          })
          .prefix('team')

        router.get('candidates', [controllers.Candidates, 'index'])
        router.get('candidates/:id', [controllers.Candidates, 'show'])

        /**
         * Analyse des CV - capacité Enterprise (`plans.features.cvParsing`).
         * Upload → extraction → relecture humaine → préfill de la fiche.
         */
        router
          .group(() => {
            router.post('candidates/:id/documents', [controllers.CandidateDocuments, 'store'])
            router.get('candidates/:id/documents/:documentId/parse', [
              controllers.CandidateDocuments,
              'getParse',
            ])
            router.post('candidates/:id/documents/:documentId/parse', [
              controllers.CandidateDocuments,
              'parse',
            ])
            router.post('candidates/:id/documents/:documentId/parse/apply', [
              controllers.CandidateDocuments,
              'applyParsedData',
            ])
          })
          .use([
            middleware.planFeature({ feature: 'cvParsing', label: 'Parsing des CV' }),
            middleware.permission({ permission: ['candidates.manage'] }),
            middleware.requireOrganization(),
          ])

        /**
         * Vivier de talents - capacité payante réservée aux forfaits ≥ 20 000 XAF.
         *
         * Le verrou de forfait (`planFeature`) passe avant le RBAC : inutile de
         * découvrir l'existence d'une fonctionnalité qu'on ne peut pas avoir.
         */
        router
          .group(() => {
            router.get('/', [controllers.TalentPool, 'index'])
            router.get('/tags', [controllers.TalentPool, 'tags'])
            router.get('/:id', [controllers.TalentPool, 'show'])
            router.get('/:id/documents/:documentId', [controllers.TalentPool, 'downloadDocument'])
          })
          .prefix('talent-pool')
          .use([
            middleware.requireOrganization(),
            middleware.planFeature({ feature: 'talentPool', label: 'vivier de talents' }),
            middleware.permission({ permission: ['talent_pool.read'] }),
          ])

        router
          .group(() => {
            router.post('/', [controllers.TalentPool, 'store'])
            router.post('/from-application', [controllers.TalentPool, 'storeFromApplication'])
            router.post('/tags', [controllers.TalentPool, 'createTag'])
            router.post('/:id/restore', [controllers.TalentPool, 'restore'])
            router.post('/:id/notes', [controllers.TalentPool, 'addNote'])
            router.put('/:id/notes/:noteId', [controllers.TalentPool, 'updateNote'])
            router.delete('/:id/notes/:noteId', [controllers.TalentPool, 'destroyNote'])
            router.put('/:id/tags', [controllers.TalentPool, 'setTags'])
            router.post('/:id/attach', [controllers.TalentPool, 'attachToJob'])
            router.delete('/:id', [controllers.TalentPool, 'destroy'])
            router.delete('/:id/purge', [controllers.TalentPool, 'purge'])
          })
          .prefix('talent-pool')
          .use([
            middleware.planFeature({ feature: 'talentPool', label: 'vivier de talents' }),
            middleware.permission({ permission: ['talent_pool.manage'] }),
            middleware.activeSubscription({ write: ['talent_pool.manage'] }),
            middleware.requireOrganization(),
          ])

        router.get('applications/:id', [controllers.Applications, 'show'])
        router.get('applications/:id/documents/:documentId', [
          controllers.Applications,
          'downloadDocument',
        ])
        router
          .put('applications/:id/status', [controllers.Applications, 'updateStatus'])
          .use([
            middleware.permission({ permission: ['applications.pipeline'] }),
            middleware.activeSubscription({ write: ['applications.pipeline'] }),
          ])

        /**
         * La lecture reste ouverte à tout membre de l'organisation : un
         * interviewer a besoin de ce contexte pour préparer l'entretien, et la
         * fiche candidature charge ces données au rendu. Seules les actions
         * (création, relance, annulation) exigent la permission dédiée.
         */
        router
          .group(() => {
            router
              .post('/', [InformationRequestsController, 'create'])
              .use([
                middleware.permission({ permission: ['applications.request_information'] }),
                middleware.activeSubscription({ write: ['applications.request_information'] }),
              ])
            router.get('/', [InformationRequestsController, 'list'])
            router.get('/:requestId', [InformationRequestsController, 'show'])
            router
              .post('/:requestId/resend', [InformationRequestsController, 'resend'])
              .use([
                middleware.permission({ permission: ['applications.request_information'] }),
                middleware.activeSubscription({ write: ['applications.request_information'] }),
              ])
            router
              .post('/:requestId/cancel', [InformationRequestsController, 'cancel'])
              .use([
                middleware.permission({ permission: ['applications.request_information'] }),
                middleware.activeSubscription({ write: ['applications.request_information'] }),
              ])
            router.get('/:requestId/documents/:documentId', [
              InformationRequestsController,
              'downloadDocument',
            ])
          })
          .prefix('applications/:id/information-requests')

        router
          .group(() => {
            router.get('/', [controllers.Interviews, 'indexForApplication'])
            router
              .post('/', [controllers.Interviews, 'store'])
              .use([
                middleware.permission({ permission: ['interviews.schedule'] }),
                middleware.activeSubscription({ write: ['interviews.schedule'] }),
              ])
          })
          .prefix('applications/:id/interviews')
        router
          .post('applications/:id/slot-requests', [controllers.Interviews, 'requestSlots'])
          .use([
            middleware.permission({ permission: ['interviews.schedule'] }),
            middleware.activeSubscription({ write: ['interviews.schedule'] }),
          ])
        router.get('interviews', [controllers.Interviews, 'indexAll'])
        /**
         * Le contrôleur distingue deux chemins : les rôles pipeline modifient
         * tout l'entretien (`interviews.update`), l'interviewer assigné n'y
         * dépose que ses notes (`interviews.feedback`, Bouncer). Le middleware
         * doit donc accepter les deux permissions, sinon le second chemin est
         * inatteignable.
         */
        router.put('interviews/:id', [controllers.Interviews, 'update']).use([
          middleware.permission({
            permission: ['interviews.update', 'interviews.feedback'],
          }),
          middleware.activeSubscription({ write: ['interviews.update'] }),
        ])

        /**
         * Grille d'évaluation de l'offre.
         *
         * `evaluation-criteria-sources` est déclarée AVANT `jobs/:id` pour ne
         * pas être capturée comme un identifiant d'offre.
         */
        router
          .get('jobs/evaluation-criteria-sources', [controllers.JobEvaluationCriteria, 'sources'])
          .use(middleware.permission({ permission: ['jobs.read'] }))
        router
          .get('jobs/:id/evaluation-criteria', [controllers.JobEvaluationCriteria, 'index'])
          .use(middleware.permission({ permission: ['jobs.read'] }))
        router
          .put('jobs/:id/evaluation-criteria', [controllers.JobEvaluationCriteria, 'save'])
          .use([
            middleware.permission({ permission: ['jobs.update'] }),
            middleware.activeSubscription({ write: ['jobs.update'] }),
          ])
        router
          .post('jobs/:id/evaluation-criteria/duplicate', [
            controllers.JobEvaluationCriteria,
            'duplicate',
          ])
          .use([
            middleware.permission({ permission: ['jobs.update'] }),
            middleware.activeSubscription({ write: ['jobs.update'] }),
          ])

        /**
         * Équipe du poste : responsable et évaluateurs.
         * Le contrôleur applique les règles fines (gestion par rôle
         * d'organisation ou par responsable du poste).
         */
        router.get('jobs/:id/members', [controllers.JobMembers, 'index'])
        router
          .post('jobs/:id/members', [controllers.JobMembers, 'upsert'])
          .as('job_members.assign')
          .use(middleware.activeSubscription({ write: ['team.invite'] }))
        router
          .put('jobs/:id/members/:userId', [controllers.JobMembers, 'upsert'])
          .as('job_members.replace')
          .use(middleware.activeSubscription({ write: ['team.invite'] }))
        router
          .patch('jobs/:id/members/:userId', [controllers.JobMembers, 'upsert'])
          .as('job_members.update')
          .use(middleware.activeSubscription({ write: ['team.invite'] }))
        router
          .delete('jobs/:id/members/:userId', [controllers.JobMembers, 'destroy'])
          .use(middleware.activeSubscription({ write: ['team.invite'] }))

        /**
         * Évaluations (dossier de candidature et entretiens). Le RBAC est
         * appliqué dans le contrôleur : un interviewer ne peut noter que
         * l'entretien qui lui est assigné (Bouncer InterviewPolicy).
         */
        router.get('applications/:id/evaluations', [controllers.Evaluations, 'index'])
        router
          .put('applications/:id/evaluations', [controllers.Evaluations, 'upsert'])
          .use(middleware.activeSubscription({ write: ['applications.evaluate'] }))
        router
          .delete('applications/:id/evaluations/:evaluationId', [
            controllers.Evaluations,
            'destroy',
          ])
          .use(middleware.activeSubscription({ write: ['applications.evaluate'] }))

        // Notes internes d'équipe
        router.get('applications/:id/notes', [controllers.ApplicationNotes, 'index'])
        router
          .post('applications/:id/notes', [controllers.ApplicationNotes, 'store'])
          .use([
            middleware.permission({ permission: ['applications.note'] }),
            middleware.activeSubscription({ write: ['applications.note'] }),
          ])
        router
          .put('applications/:id/notes/:noteId', [controllers.ApplicationNotes, 'update'])
          .use([
            middleware.permission({ permission: ['applications.note'] }),
            middleware.activeSubscription({ write: ['applications.note'] }),
          ])
        router
          .delete('applications/:id/notes/:noteId', [controllers.ApplicationNotes, 'destroy'])
          .use([
            middleware.permission({ permission: ['applications.note'] }),
            middleware.activeSubscription({ write: ['applications.note'] }),
          ])

        router
          .group(() => {
            router.get('/', [controllers.Jobs, 'index'])
            router
              .post('/', [controllers.Jobs, 'store'])
              .use([
                middleware.permission({ permission: ['jobs.create'] }),
                middleware.activeSubscription({ write: ['jobs.create'] }),
              ])
            router
              .get('/form-sources', [controllers.JobForms, 'sources'])
              .use(middleware.permission({ permission: ['forms.update'] }))
            router.get('/:id/form', [controllers.JobForms, 'show'])
            router
              .put('/:id/form/draft', [controllers.JobForms, 'saveDraft'])
              .use([
                middleware.permission({ permission: ['forms.update'] }),
                middleware.activeSubscription({ write: ['forms.update'] }),
              ])
            router
              .post('/:id/form/draft/publish', [controllers.JobForms, 'publish'])
              .use([
                middleware.permission({ permission: ['forms.publish'] }),
                middleware.activeSubscription({ write: ['forms.publish'] }),
              ])
            router
              .post('/:id/form/draft/duplicate', [controllers.JobForms, 'duplicateDraft'])
              .use([
                middleware.permission({ permission: ['forms.update'] }),
                middleware.activeSubscription({ write: ['forms.update'] }),
              ])
            router
              .delete('/:id/form/draft', [controllers.JobForms, 'destroy'])
              .use([
                middleware.permission({ permission: ['forms.update'] }),
                middleware.activeSubscription({ write: ['forms.update'] }),
              ])
            router.get('/:id', [controllers.Jobs, 'show'])
            router
              .put('/:id', [controllers.Jobs, 'update'])
              .use([
                middleware.permission({ permission: ['jobs.update'] }),
                middleware.activeSubscription({ write: ['jobs.update'] }),
              ])
            router
              .post('/:id/publish', [controllers.Jobs, 'publish'])
              .use([
                middleware.permission({ permission: ['jobs.publish'] }),
                middleware.activeSubscription({ write: ['jobs.publish'] }),
              ])
            router
              .delete('/:id', [controllers.Jobs, 'destroy'])
              .use([
                middleware.permission({ permission: ['jobs.delete'] }),
                middleware.activeSubscription({ write: ['jobs.delete'] }),
              ])
          })
          .prefix('jobs')
      })
      .prefix('dashboard')
      .use(middleware.auth())
  })
  .prefix('/api/v1')

/**
 * ── API externe (clés d'organisation) ──────────────────────────────────
 *
 * Préfixe distinct de `/api/v1`, qui reste l'API interne du frontend
 * authentifiée par session. Un client machine présente
 * `Authorization: Bearer <clé>` ; le middleware résout la clé, charge le
 * tenant et vérifie que le forfait inclut la capacité `api`.
 *
 * Lecture seule en v1 : offres, candidats et candidatures de l'organisation.
 */
router
  .group(() => {
    router.get('me', [controllers.ExternalApi, 'me'])
    router.get('jobs', [controllers.ExternalApi, 'jobs'])
    router.get('jobs/:id', [controllers.ExternalApi, 'job'])
    router.get('candidates', [controllers.ExternalApi, 'candidates'])
    router.get('candidates/:id', [controllers.ExternalApi, 'candidate'])
    router.get('applications', [controllers.ExternalApi, 'applications'])
    router.get('applications/:id', [controllers.ExternalApi, 'application'])
  })
  .prefix('/api/external/v1')
  .use([externalApiThrottle, middleware.apiKey()])
