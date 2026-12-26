import Application from '#models/application'
import ApplicationNote from '#models/application_note'
import ApplicationStatusHistory from '#models/application_status_history'
import Candidate from '#models/candidate'
import CandidateDocument from '#models/candidate_document'
import CandidateEducation from '#models/candidate_education'
import CandidateExperience from '#models/candidate_experience'
import CandidateSkill from '#models/candidate_skill'
import Interview from '#models/interview'
import Job from '#models/job'
import JobEvaluationCriterion from '#models/job_evaluation_criterion'
import JobFormVersion from '#models/job_form_version'
import JobMember from '#models/job_member'
import JobMemberService from '#services/job_member_service'
import Organization from '#models/organization'
import Skill from '#models/skill'
import Tag from '#models/tag'
import TalentPoolEntry from '#models/talent_pool_entry'
import TalentPoolNote from '#models/talent_pool_note'
import TalentPoolTag from '#models/talent_pool_tag'
import User from '#models/user'
import drive from '@adonisjs/drive/services/main'
import db from '@adonisjs/lucid/services/db'
import { BaseSeeder } from '@adonisjs/lucid/seeders'
import { DateTime } from 'luxon'

/**
 * Jeu de données de démonstration complémentaire pour les captures de la
 * landing page : plusieurs offres publiées, un pipeline garni sur trente
 * jours, des profils candidats complets, des entretiens sur la semaine et un
 * vivier de talents actif.
 *
 * Idempotent : ne fait rien si les offres de démonstration étendues existent.
 */

function buildSimplePdf(title: string, lines: string[]): Buffer {
  const escape = (value: string) => value.replace(/[\\()]/g, '')
  const content = [
    `BT /F1 20 Tf 64 780 Td (${escape(title)}) Tj ET`,
    ...lines.map((line, index) => `BT /F1 12 Tf 64 ${740 - index * 22} Td (${escape(line)}) Tj ET`),
  ].join('\n')

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'))
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })

  const xrefOffset = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  offsets.forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  })
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

function slugify(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

interface ExperienceSeed {
  position: string
  company: string
  startYearsAgo: number
  endMonthsAgo?: number
  isCurrent?: boolean
  location?: string
  description?: string
}

interface EducationSeed {
  degree: string
  fieldOfStudy: string
  institution: string
  startYearsAgo: number
  endYearsAgo?: number
  description?: string
}

interface PoolSeed {
  tags: string[]
  notes?: string[]
  cv?: boolean
  archived?: boolean
  removalReason?: string
}

interface AppSeed {
  job: string
  status: string
  daysAgo: number
  source: string
  years: number
  motivation?: string
  location?: string
  skillFocus?: string
  hiredDaysAgo?: number
  rejectedDaysAgo?: number
}

interface CandidateSeed {
  email: string
  firstName: string
  lastName: string
  phone?: string
  city: string
  country: string
  bio: string
  skills: string[]
  linkedin?: string
  portfolio?: string
  experiences?: ExperienceSeed[]
  educations?: EducationSeed[]
  pool?: PoolSeed
  applications: AppSeed[]
}

const CANDIDATES: CandidateSeed[] = [
  // ── Développeur Full-Stack ───────────────────────────────────────────
  {
    email: 'ines.fontaine@exemple.test',
    firstName: 'Inès',
    lastName: 'Fontaine',
    phone: '+33 6 12 48 90 31',
    city: 'Lyon',
    country: 'France',
    bio: "Développeuse front-end passionnée par les interfaces accessibles et performantes. 4 ans d'expérience sur Vue.js et Nuxt.",
    skills: ['Vue.js', 'Nuxt', 'TypeScript', 'Accessibilité'],
    linkedin: 'https://www.linkedin.com/in/ines-fontaine',
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'shortlisted',
        daysAgo: 3,
        source: 'referral',
        years: 4,
        location: 'Lyon',
        motivation: 'Je souhaite rejoindre une équipe produit qui soigne autant le design que la qualité du code.',
      },
    ],
  },
  {
    email: 'karim.diallo@exemple.test',
    firstName: 'Karim',
    lastName: 'Diallo',
    phone: '+33 7 55 20 18 42',
    city: 'Paris',
    country: 'France',
    bio: 'Ingénieur full-stack TypeScript, 5 ans en SaaS B2B. À l’aise de la base de données jusqu’aux composants Vue.',
    skills: ['TypeScript', 'Vue.js', 'Node.js', 'PostgreSQL'],
    linkedin: 'https://www.linkedin.com/in/karim-diallo',
    experiences: [
      {
        position: 'Développeur Full-Stack',
        company: 'Kairos SaaS',
        startYearsAgo: 2.5,
        isCurrent: true,
        location: 'Paris',
        description: 'Développement de modules de facturation et d’analytique sur une plateforme multi-tenant.',
      },
      {
        position: 'Développeur Back-End',
        company: 'Studio Delta',
        startYearsAgo: 5,
        endMonthsAgo: 30,
        location: 'Paris',
      },
    ],
    educations: [
      {
        degree: 'Diplôme d’ingénieur',
        fieldOfStudy: 'Informatique',
        institution: 'ESIEA Paris',
        startYearsAgo: 8,
        endYearsAgo: 5,
      },
    ],
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'interview',
        daysAgo: 4,
        source: 'linkedin',
        years: 5,
        location: 'Paris',
        motivation: 'Votre approche produit et la stack Vue / Adonis correspondent exactement à ce que je recherche.',
      },
    ],
  },
  {
    email: 'chloe.mercier@exemple.test',
    firstName: 'Chloé',
    lastName: 'Mercier',
    phone: '+33 6 78 34 12 09',
    city: 'Bordeaux',
    country: 'France',
    bio: 'Développeuse full-stack de 3 ans, formée sur le terrain. Curieuse et attachée à la qualité des tests.',
    skills: ['Vue.js', 'JavaScript', 'Node.js', 'Tests'],
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'shortlisted',
        daysAgo: 7,
        source: 'career_page',
        years: 3,
        location: 'Bordeaux',
        motivation: 'Envie de progresser sur un produit à fort usage et de contribuer à la culture technique.',
      },
    ],
  },
  {
    email: 'yann.lefevre@exemple.test',
    firstName: 'Yann',
    lastName: 'Lefèvre',
    phone: '+33 6 22 90 45 77',
    city: 'Nantes',
    country: 'France',
    bio: 'Développeur full-stack senior, 7 ans d’expérience, habitué aux équipes distribuées et aux revues de code exigeantes.',
    skills: ['TypeScript', 'AdonisJS', 'Vue.js', 'PostgreSQL', 'Docker'],
    linkedin: 'https://www.linkedin.com/in/yann-lefevre',
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'offer',
        daysAgo: 10,
        source: 'referral',
        years: 7,
        location: 'Nantes',
        motivation: 'Après plusieurs missions en freelance, je cherche un produit stable avec une vraie équipe.',
      },
    ],
  },
  {
    email: 'fatou.ndiaye@exemple.test',
    firstName: 'Fatou',
    lastName: 'Ndiaye',
    phone: '+221 77 654 32 10',
    city: 'Dakar',
    country: 'Sénégal',
    bio: 'Développeuse full-stack 4 ans, entre Dakar et Paris. Engagée sur la qualité et la transmission.',
    skills: ['Vue.js', 'Nuxt', 'TypeScript', 'Node.js'],
    linkedin: 'https://www.linkedin.com/in/fatou-ndiaye',
    experiences: [
      {
        position: 'Développeuse Front-End',
        company: 'Teranga Digital',
        startYearsAgo: 2,
        isCurrent: true,
        location: 'Dakar',
        description: 'Conception d’applications web pour des acteurs de l’éducation et de la santé.',
      },
    ],
    educations: [
      {
        degree: 'Master Génie Logiciel',
        fieldOfStudy: 'Informatique',
        institution: 'Université Cheikh Anta Diop',
        startYearsAgo: 6,
        endYearsAgo: 4,
      },
    ],
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'new',
        daysAgo: 1,
        source: 'career_page',
        years: 4,
        location: 'Dakar',
        motivation: 'Je serais ravie de contribuer à un produit web moderne depuis Dakar.',
      },
    ],
  },
  {
    email: 'mehdi.aitalli@exemple.test',
    firstName: 'Mehdi',
    lastName: 'Ait Ali',
    phone: '+33 6 44 71 02 55',
    city: 'Paris',
    country: 'France',
    bio: 'Développeur back-end Node.js, 3 ans dans l’édition logicielle. Solide sur les API et les bases SQL.',
    skills: ['Node.js', 'AdonisJS', 'PostgreSQL', 'API REST'],
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'new',
        daysAgo: 2,
        source: 'direct',
        years: 3,
        location: 'Paris',
        motivation: 'Votre produit me plaît beaucoup, je souhaite élargir mes compétences côté front.',
      },
    ],
  },
  {
    email: 'camille.roux@exemple.test',
    firstName: 'Camille',
    lastName: 'Roux',
    phone: '+33 6 10 33 84 29',
    city: 'Lille',
    country: 'France',
    bio: 'Développeuse junior, 1 an d’expérience sur des projets associatifs et des stages en agence.',
    skills: ['JavaScript', 'Vue.js', 'HTML/CSS'],
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'rejected',
        daysAgo: 18,
        source: 'linkedin',
        years: 1,
        location: 'Lille',
        motivation: 'Je souhaite trouver une première expérience structurante en équipe produit.',
      },
    ],
  },
  {
    email: 'samuel.etienne@exemple.test',
    firstName: 'Samuel',
    lastName: 'Étienne',
    phone: '+33 6 61 25 90 14',
    city: 'Paris',
    country: 'France',
    bio: 'Développeur full-stack 6 ans, passé par des scale-ups fintech. Apprécie les architectures simples.',
    skills: ['TypeScript', 'Vue.js', 'Node.js', 'PostgreSQL', 'Redis'],
    linkedin: 'https://www.linkedin.com/in/samuel-etienne',
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'interview',
        daysAgo: 12,
        source: 'career_page',
        years: 6,
        location: 'Paris',
        motivation: 'Je cherche un poste où je peux avoir un impact direct sur l’expérience finale.',
      },
    ],
  },
  {
    email: 'alice.nguyen@exemple.test',
    firstName: 'Alice',
    lastName: 'Nguyen',
    phone: '+33 6 89 45 17 62',
    city: 'Paris',
    country: 'France',
    bio: 'Développeuse full-stack 4 ans, spécialisée en intégration et design systems.',
    skills: ['Vue.js', 'TypeScript', 'Design System', 'Node.js'],
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'shortlisted',
        daysAgo: 15,
        source: 'direct',
        years: 4,
        location: 'Paris',
        motivation: 'J’aimerais mettre à profit mon expérience front-end sur un produit à forte composante design.',
      },
    ],
  },
  {
    email: 'nicolas.faure@exemple.test',
    firstName: 'Nicolas',
    lastName: 'Faure',
    phone: '+33 6 40 28 66 10',
    city: 'Paris',
    country: 'France',
    bio: 'Développeur full-stack 5 ans, expérience en ESN sur plusieurs applis métier.',
    skills: ['Java', 'JavaScript', 'Vue.js'],
    applications: [
      {
        job: 'developpeur-full-stack',
        status: 'rejected',
        daysAgo: 24,
        source: 'linkedin',
        years: 5,
        location: 'Paris',
        motivation: 'Je suis en recherche d’un nouveau défi technique.',
      },
    ],
  },

  // ── Product Designer UI/UX ───────────────────────────────────────────
  {
    email: 'clara.morel@exemple.test',
    firstName: 'Clara',
    lastName: 'Morel',
    phone: '+33 6 73 18 40 92',
    city: 'Paris',
    country: 'France',
    bio: 'Product Designer senior, 6 ans sur des SaaS B2B. Elle aime transformer des problèmes complexes en parcours limpides.',
    skills: ['Figma', 'Design System', 'Recherche utilisateur', 'Prototypage'],
    linkedin: 'https://www.linkedin.com/in/clara-morel',
    portfolio: 'https://claramorel.design',
    experiences: [
      {
        position: 'Product Designer',
        company: 'Lumen Studio',
        startYearsAgo: 3,
        isCurrent: true,
        location: 'Paris',
        description: 'Refonte de produits d’analytique et création du design system commun à trois équipes.',
      },
      {
        position: 'UX Designer',
        company: 'Agence Nord',
        startYearsAgo: 6,
        endMonthsAgo: 36,
        location: 'Lille',
      },
    ],
    educations: [
      {
        degree: 'Master Design d’interaction',
        fieldOfStudy: 'Design numérique',
        institution: 'Strate',
        startYearsAgo: 8,
        endYearsAgo: 6,
      },
    ],
    pool: { tags: ['Design', 'Produit'], notes: [] },
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'interview',
        daysAgo: 6,
        source: 'career_page',
        years: 6,
        location: 'Paris',
        motivation: 'Votre produit est lisible et bien pensé, j’aimerais contribuer à la suite de son histoire.',
      },
    ],
  },
  {
    email: 'jules.bernard@exemple.test',
    firstName: 'Jules',
    lastName: 'Bernard',
    phone: '+33 6 28 77 54 03',
    city: 'Lyon',
    country: 'France',
    bio: 'Designer produit 4 ans, à l’aise sur la recherche utilisateur et les ateliers de conception.',
    skills: ['Figma', 'Ateliers', 'Wireframing', 'Tests utilisateurs'],
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'shortlisted',
        daysAgo: 9,
        source: 'linkedin',
        years: 4,
        location: 'Lyon',
        motivation: 'Je cherche un poste hybride avec une équipe pluridisciplinaire.',
      },
    ],
  },
  {
    email: 'sonia.kengne@exemple.test',
    firstName: 'Sonia',
    lastName: 'Kengne',
    phone: '+237 6 90 45 12 87',
    city: 'Douala',
    country: 'Cameroun',
    bio: 'Product Designer 5 ans, spécialisée dans les interfaces mobiles et les contraintes de connectivité.',
    skills: ['Figma', 'Mobile', 'Design System', 'Prototypage'],
    linkedin: 'https://www.linkedin.com/in/sonia-kengne',
    pool: { tags: ['Design'], notes: ['Excellente sensibilité mobile, à revoir pour un poste basé à Douala.'] },
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'new',
        daysAgo: 2,
        source: 'career_page',
        years: 5,
        location: 'Douala',
        motivation: 'Je souhaite collaborer avec une équipe internationale tout en restant basée à Douala.',
      },
    ],
  },
  {
    email: 'lucas.fournier@exemple.test',
    firstName: 'Lucas',
    lastName: 'Fournier',
    phone: '+33 6 34 55 21 90',
    city: 'Paris',
    country: 'France',
    bio: 'UI Designer 2 ans, très bon sur le visuel, en progression sur la recherche utilisateur.',
    skills: ['Figma', 'UI Design', 'Illustration'],
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'rejected',
        daysAgo: 20,
        source: 'direct',
        years: 2,
        location: 'Paris',
        motivation: 'Je propose un regard graphique complémentaire sur votre produit.',
      },
    ],
  },
  {
    email: 'emma.girard@exemple.test',
    firstName: 'Emma',
    lastName: 'Girard',
    phone: '+33 6 52 41 09 73',
    city: 'Bordeaux',
    country: 'France',
    bio: 'Product Designer senior, 7 ans d’expérience. Passée par une licorne bordelaise.',
    skills: ['Figma', 'Design System', 'Accessibilité', 'Discovery'],
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'offer',
        daysAgo: 13,
        source: 'referral',
        years: 7,
        location: 'Bordeaux',
        motivation: 'Très intéressée par la manière dont vous abordez le design chez Acme.',
      },
    ],
  },
  {
    email: 'rayan.bouchard@exemple.test',
    firstName: 'Rayan',
    lastName: 'Bouchard',
    phone: '+33 6 17 88 32 45',
    city: 'Paris',
    country: 'France',
    bio: 'Designer produit 3 ans, vient du développement front-end.',
    skills: ['Figma', 'HTML/CSS', 'Prototypage'],
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'new',
        daysAgo: 4,
        source: 'linkedin',
        years: 3,
        location: 'Paris',
        motivation: 'Mon parcours de développeur m’aide à concevoir des interfaces réalistes.',
      },
    ],
  },
  {
    email: 'melanie.tsana@exemple.test',
    firstName: 'Mélanie',
    lastName: 'Tsana',
    phone: '+237 6 77 21 09 33',
    city: 'Yaoundé',
    country: 'Cameroun',
    bio: 'Product Designer 5 ans, habituée aux projets publics et aux services financiers.',
    skills: ['Figma', 'Recherche utilisateur', 'Design System'],
    linkedin: 'https://www.linkedin.com/in/melanie-tsana',
    pool: { tags: ['Design', 'Produit'], notes: ['Profil très structuré, bonne présentation en atelier.'] },
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'shortlisted',
        daysAgo: 11,
        source: 'career_page',
        years: 5,
        location: 'Yaoundé',
        motivation: 'Je cherche un projet à impact avec une équipe collaborative.',
      },
    ],
  },
  {
    email: 'antoine.perrin@exemple.test',
    firstName: 'Antoine',
    lastName: 'Perrin',
    phone: '+33 6 26 04 72 18',
    city: 'Nantes',
    country: 'France',
    bio: 'Product Designer 5 ans, expérience en SaaS et en e-commerce.',
    skills: ['Figma', 'E-commerce', 'Design System'],
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'interview',
        daysAgo: 8,
        source: 'referral',
        years: 5,
        location: 'Nantes',
        motivation: 'J’aimerais mettre mes compétences au service d’un produit exigeant.',
      },
    ],
  },
  {
    email: 'manon.chevalier@exemple.test',
    firstName: 'Manon',
    lastName: 'Chevalier',
    phone: '+33 6 84 51 70 26',
    city: 'Lyon',
    country: 'France',
    bio: 'Product Designer senior, 8 ans d’expérience. A rejoint Acme pour structurer la pratique design.',
    skills: ['Figma', 'Design Ops', 'Recherche utilisateur', 'Management'],
    applications: [
      {
        job: 'product-designer-ui-ux',
        status: 'hired',
        daysAgo: 27,
        source: 'career_page',
        years: 8,
        location: 'Lyon',
        motivation: 'Je souhaite construire une pratique design durable au sein de l’équipe produit.',
        hiredDaysAgo: 5,
      },
    ],
  },

  // ── Ingénieur DevOps ─────────────────────────────────────────────────
  {
    email: 'ibrahim.sow@exemple.test',
    firstName: 'Ibrahim',
    lastName: 'Sow',
    phone: '+221 76 432 10 87',
    city: 'Dakar',
    country: 'Sénégal',
    bio: 'Ingénieur DevOps 7 ans, Terraform et Kubernetes. A migré l’infrastructure d’une fintech vers le cloud.',
    skills: ['Kubernetes', 'Terraform', 'AWS', 'CI/CD'],
    linkedin: 'https://www.linkedin.com/in/ibrahim-sow',
    experiences: [
      {
        position: 'Ingénieur DevOps',
        company: 'Fintech Sénégal',
        startYearsAgo: 3,
        isCurrent: true,
        location: 'Dakar',
        description: 'Automatisation des déploiements, migration multi-région et supervision 24/7.',
      },
      {
        position: 'Administrateur Systèmes',
        company: 'Société Numérique SA',
        startYearsAgo: 7,
        endMonthsAgo: 36,
        location: 'Dakar',
      },
    ],
    educations: [
      {
        degree: 'Master Réseaux et Systèmes Distribués',
        fieldOfStudy: 'Informatique',
        institution: 'ESMT Dakar',
        startYearsAgo: 9,
        endYearsAgo: 7,
      },
    ],
    pool: {
      tags: ['DevOps', 'Cloud'],
      notes: ['Profil rare sur Kubernetes et Terraform.', 'Disponible immédiatement'],
      cv: true,
    },
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'interview',
        daysAgo: 7,
        source: 'career_page',
        years: 7,
        location: 'Dakar',
        motivation: 'Je souhaite rejoindre une équipe qui prend au sérieux la fiabilité et l’automatisation.',
      },
    ],
  },
  {
    email: 'maxime.blanc@exemple.test',
    firstName: 'Maxime',
    lastName: 'Blanc',
    phone: '+33 6 75 40 94 21',
    city: 'Paris',
    country: 'France',
    bio: 'Ingénieur DevOps 6 ans, spécialisé sur les plateformes Kubernetes et l’observabilité.',
    skills: ['Kubernetes', 'Prometheus', 'GitLab CI', 'Terraform'],
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'shortlisted',
        daysAgo: 5,
        source: 'linkedin',
        years: 6,
        location: 'Paris',
        motivation: 'Je recherche un poste avec une vraie culture d’ingénierie.',
      },
    ],
  },
  {
    email: 'awa.nkem@exemple.test',
    firstName: 'Awa',
    lastName: 'Nkem',
    phone: '+237 6 99 12 45 60',
    city: 'Douala',
    country: 'Cameroun',
    bio: 'Développeuse backend Go, 6 ans d’expérience sur des systèmes de paiement. Curieuse de tout ce qui touche à la fiabilité.',
    skills: ['Golang', 'PostgreSQL', 'Kubernetes', 'Docker'],
    linkedin: 'https://www.linkedin.com/in/awa-nkem',
    portfolio: 'https://awa-nkem.dev',
    experiences: [
      {
        position: 'Ingénieure backend',
        company: 'Mobile Money Corp',
        startYearsAgo: 3,
        isCurrent: true,
        location: 'Douala',
        description: 'Conception de services de paiement résilients et supervision des transactions.',
      },
      {
        position: 'Développeuse logiciel',
        company: 'Afriland Tech',
        startYearsAgo: 6,
        endMonthsAgo: 36,
        location: 'Douala',
      },
    ],
    educations: [
      {
        degree: 'Master Informatique',
        fieldOfStudy: 'Génie logiciel',
        institution: 'Université de Douala',
        startYearsAgo: 8,
        endYearsAgo: 6,
      },
    ],
    pool: {
      tags: ['Backend', 'DevOps'],
      notes: [
        'Très bon niveau technique, à privilégier pour du senior.',
        'Revenu sur le marché au T3.',
      ],
      cv: true,
    },
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'shortlisted',
        daysAgo: 3,
        source: 'career_page',
        years: 6,
        location: 'Douala',
        motivation: 'J’aimerais élargir mon périmètre vers l’infrastructure et la fiabilité.',
      },
      {
        job: 'developpeur-backend-nodejs',
        status: 'interview',
        daysAgo: 4,
        source: 'career_page',
        years: 6,
        location: 'Douala',
        motivation: 'Votre plateforme correspond à mon expérience des systèmes de paiement.',
      },
    ],
  },
  {
    email: 'helene.ngobassong@exemple.test',
    firstName: 'Hélène',
    lastName: 'Ngo Bassong',
    phone: '+237 6 55 87 12 40',
    city: 'Douala',
    country: 'Cameroun',
    bio: 'Ingénieure systèmes 4 ans, en transition vers DevOps et le cloud.',
    skills: ['Linux', 'Docker', 'Bash', 'AWS'],
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'new',
        daysAgo: 2,
        source: 'career_page',
        years: 4,
        location: 'Douala',
        motivation: 'Je suis motivée pour progresser sur Kubernetes et Terraform.',
      },
    ],
  },
  {
    email: 'cheikh.fall@exemple.test',
    firstName: 'Cheikh',
    lastName: 'Fall',
    phone: '+221 78 220 45 19',
    city: 'Dakar',
    country: 'Sénégal',
    bio: 'Ingénieur DevOps 5 ans, spécialisé sur les déploiements conteneurisés et la supervision.',
    skills: ['Docker', 'Kubernetes', 'Ansible', 'Monitoring'],
    linkedin: 'https://www.linkedin.com/in/cheikh-fall',
    pool: { tags: ['DevOps'], notes: ['Bonne maîtrise d’Ansible, à recontacter pour un poste au Sénégal.'] },
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'shortlisted',
        daysAgo: 14,
        source: 'referral',
        years: 5,
        location: 'Dakar',
        motivation: 'Je cherche un projet avec une dimension internationale.',
      },
    ],
  },
  {
    email: 'bastien.leroy@exemple.test',
    firstName: 'Bastien',
    lastName: 'Leroy',
    phone: '+33 6 39 10 55 48',
    city: 'Paris',
    country: 'France',
    bio: 'Ingénieur systèmes 3 ans, débutant sur Kubernetes.',
    skills: ['Linux', 'Docker', 'Python'],
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'rejected',
        daysAgo: 22,
        source: 'direct',
        years: 3,
        location: 'Paris',
        motivation: 'Je souhaite évoluer vers un rôle DevOps.',
      },
    ],
  },
  {
    email: 'ousmane.ba@exemple.test',
    firstName: 'Ousmane',
    lastName: 'Ba',
    phone: '+221 77 100 85 22',
    city: 'Dakar',
    country: 'Sénégal',
    bio: 'Ingénieur cloud 4 ans, certifié AWS. Aime l’automatisation et la documentation.',
    skills: ['AWS', 'Terraform', 'Linux', 'Python'],
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'new',
        daysAgo: 6,
        source: 'career_page',
        years: 4,
        location: 'Dakar',
        motivation: 'Je suis très intéressé par votre approche de l’infrastructure.',
      },
    ],
  },
  {
    email: 'yannick.meka@exemple.test',
    firstName: 'Yannick',
    lastName: 'Meka',
    phone: '+237 6 71 45 20 08',
    city: 'Douala',
    country: 'Cameroun',
    bio: 'Ingénieur QA et automatisation, 6 ans d’expérience. A rejoint Acme pour renforcer la fiabilité des livraisons.',
    skills: ['Playwright', 'Cypress', 'Docker', 'CI/CD'],
    linkedin: 'https://www.linkedin.com/in/yannick-meka',
    pool: {
      tags: ['QA', 'DevOps'],
      notes: ['A déjà travaillé avec nous sur une mission freelance.'],
    },
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'hired',
        daysAgo: 25,
        source: 'referral',
        years: 6,
        location: 'Douala',
        motivation: 'Je souhaite contribuer à la qualité et à la fiabilité des livraisons.',
        hiredDaysAgo: 3,
      },
    ],
  },
  {
    email: 'sylvain.koffi@exemple.test',
    firstName: 'Sylvain',
    lastName: 'Koffi',
    phone: '+228 90 45 12 33',
    city: 'Lomé',
    country: 'Togo',
    bio: 'Ingénieur DevOps junior, 2 ans d’expérience en administration Linux.',
    skills: ['Linux', 'Docker', 'Git'],
    applications: [
      {
        job: 'ingenieur-devops',
        status: 'rejected',
        daysAgo: 29,
        source: 'linkedin',
        years: 2,
        location: 'Lomé',
        motivation: 'Je souhaite rejoindre une équipe DevOps structurée.',
      },
    ],
  },

  // ── Responsable Marketing Digital ────────────────────────────────────
  {
    email: 'marion.petit@exemple.test',
    firstName: 'Marion',
    lastName: 'Petit',
    phone: '+33 6 81 33 54 72',
    city: 'Lyon',
    country: 'France',
    bio: 'Responsable marketing digital 6 ans, spécialisée en acquisition et contenus B2B.',
    skills: ['SEO', 'Content Marketing', 'Google Ads', 'Analytics'],
    linkedin: 'https://www.linkedin.com/in/marion-petit',
    experiences: [
      {
        position: 'Responsable acquisition',
        company: 'Novatis Conseil',
        startYearsAgo: 3,
        isCurrent: true,
        location: 'Lyon',
        description: 'Stratégie d’acquisition B2B et pilotage d’une équipe de trois personnes.',
      },
    ],
    educations: [
      {
        degree: 'Master Marketing Digital',
        fieldOfStudy: 'Marketing',
        institution: 'EM Lyon',
        startYearsAgo: 8,
        endYearsAgo: 6,
      },
    ],
    pool: { tags: ['Marketing', 'Growth'], notes: ['Très bonne vision éditoriale, à suivre pour un rôle de lead.'] },
    applications: [
      {
        job: 'responsable-marketing-digital',
        status: 'interview',
        daysAgo: 5,
        source: 'career_page',
        years: 6,
        location: 'Lyon',
        motivation: 'Je souhaite piloter une stratégie d’acquisition ambitieuse sur un produit SaaS.',
      },
    ],
  },
  {
    email: 'thibault.renaud@exemple.test',
    firstName: 'Thibault',
    lastName: 'Renaud',
    phone: '+33 6 24 08 71 39',
    city: 'Paris',
    country: 'France',
    bio: 'Chargé de marketing digital 4 ans, orienté performance et CRM.',
    skills: ['Google Ads', 'CRM', 'HubSpot', 'SEO'],
    applications: [
      {
        job: 'responsable-marketing-digital',
        status: 'shortlisted',
        daysAgo: 8,
        source: 'linkedin',
        years: 4,
        location: 'Paris',
        motivation: 'Je cherche à prendre davantage de responsabilités sur la stratégie digitale.',
      },
    ],
  },
  {
    email: 'estelle.mba@exemple.test',
    firstName: 'Estelle',
    lastName: 'Mba',
    phone: '+237 6 66 12 88 05',
    city: 'Douala',
    country: 'Cameroun',
    bio: 'Community manager et chargée de communication, 3 ans d’expérience.',
    skills: ['Réseaux sociaux', 'Contenu', 'Canva'],
    applications: [
      {
        job: 'responsable-marketing-digital',
        status: 'new',
        daysAgo: 3,
        source: 'career_page',
        years: 3,
        location: 'Douala',
        motivation: 'Je suis passionnée par la création de communautés engagées.',
      },
    ],
  },
  {
    email: 'kevin.bello@exemple.test',
    firstName: 'Kevin',
    lastName: 'Bello',
    phone: '+33 6 47 02 93 11',
    city: 'Lyon',
    country: 'France',
    bio: 'Responsable marketing growth, 7 ans d’expérience sur des produits B2C et B2B.',
    skills: ['Growth', 'SEO', 'Automation', 'Analytics'],
    linkedin: 'https://www.linkedin.com/in/kevin-bello',
    pool: { tags: ['Marketing', 'Growth'] },
    applications: [
      {
        job: 'responsable-marketing-digital',
        status: 'offer',
        daysAgo: 11,
        source: 'referral',
        years: 7,
        location: 'Lyon',
        motivation: 'J’aimerais construire une machine d’acquisition durable pour Acme.',
      },
      {
        job: 'charge-recrutement',
        status: 'rejected',
        daysAgo: 21,
        source: 'linkedin',
        years: 7,
        location: 'Lyon',
        motivation: 'Candidature spontanée sur vos fonctions recrutement.',
      },
    ],
  },
  {
    email: 'sophie.lambert@exemple.test',
    firstName: 'Sophie',
    lastName: 'Lambert',
    phone: '+33 6 61 09 32 74',
    city: 'Paris',
    country: 'France',
    bio: 'Assistante marketing 2 ans, en recherche d’un poste plus stratégique.',
    skills: ['SEO', 'Réseaux sociaux', 'Canva'],
    applications: [
      {
        job: 'responsable-marketing-digital',
        status: 'rejected',
        daysAgo: 19,
        source: 'direct',
        years: 2,
        location: 'Paris',
        motivation: 'Je souhaite évoluer vers un poste de responsable.',
      },
    ],
  },
  {
    email: 'armelle.ngo@exemple.test',
    firstName: 'Armelle',
    lastName: 'Ngo',
    phone: '+237 6 90 55 41 28',
    city: 'Yaoundé',
    country: 'Cameroun',
    bio: 'Responsable communication et marketing 5 ans, expérience agence et annonceur.',
    skills: ['Stratégie de marque', 'SEO', 'Événementiel', 'Content Marketing'],
    applications: [
      {
        job: 'responsable-marketing-digital',
        status: 'shortlisted',
        daysAgo: 13,
        source: 'career_page',
        years: 5,
        location: 'Yaoundé',
        motivation: 'Je souhaite donner plus de visibilité à une marque tech africaine.',
      },
    ],
  },
  {
    email: 'pierre-yves.dupont@exemple.test',
    firstName: 'Pierre-Yves',
    lastName: 'Dupont',
    phone: '+33 6 70 18 45 63',
    city: 'Bordeaux',
    country: 'France',
    bio: 'Consultant marketing digital freelance, 4 ans d’expérience.',
    skills: ['SEO', 'Analytics', 'WordPress'],
    applications: [
      {
        job: 'responsable-marketing-digital',
        status: 'new',
        daysAgo: 1,
        source: 'linkedin',
        years: 4,
        location: 'Bordeaux',
        motivation: 'Je recherche un poste en CDI après plusieurs missions freelance.',
      },
    ],
  },

  // ── Développeur Back-End Node.js ─────────────────────────────────────
  {
    email: 'yves.bakary@exemple.test',
    firstName: 'Yves',
    lastName: 'Bakary',
    phone: '+237 6 55 20 18 40',
    city: 'Douala',
    country: 'Cameroun',
    bio: 'Développeur back-end junior, 3 ans d’expérience sur Node.js et PostgreSQL.',
    skills: ['Node.js', 'PostgreSQL', 'Express'],
    pool: {
      tags: ['Backend'],
      notes: ['Profil conservé après une candidature close.'],
      archived: true,
      removalReason: 'Profil trop junior pour les postes ouverts',
    },
    applications: [
      {
        job: 'developpeur-backend-nodejs',
        status: 'rejected',
        daysAgo: 17,
        source: 'career_page',
        years: 3,
        location: 'Douala',
        motivation: 'Je souhaite rejoindre une équipe backend à Douala.',
      },
    ],
  },
  {
    email: 'sarra.benyoussef@exemple.test',
    firstName: 'Sarra',
    lastName: 'Ben Youssef',
    phone: '+33 6 32 84 51 07',
    city: 'Paris',
    country: 'France',
    bio: 'Développeuse back-end 5 ans, spécialisée en API et bases de données relationnelles.',
    skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'Redis'],
    linkedin: 'https://www.linkedin.com/in/sarra-ben-youssef',
    applications: [
      {
        job: 'developpeur-backend-nodejs',
        status: 'shortlisted',
        daysAgo: 6,
        source: 'linkedin',
        years: 5,
        location: 'Paris',
        motivation: 'Votre stack technique correspond parfaitement à mon expérience.',
      },
    ],
  },
  {
    email: 'landry.kamga@exemple.test',
    firstName: 'Landry',
    lastName: 'Kamga',
    phone: '+237 6 78 90 12 44',
    city: 'Douala',
    country: 'Cameroun',
    bio: 'Développeur Node.js 4 ans, expérience dans les services financiers.',
    skills: ['Node.js', 'AdonisJS', 'PostgreSQL'],
    applications: [
      {
        job: 'developpeur-backend-nodejs',
        status: 'new',
        daysAgo: 2,
        source: 'career_page',
        years: 4,
        location: 'Douala',
        motivation: 'Je souhaite relever de nouveaux défis techniques au sein d’Acme.',
      },
    ],
  },
  {
    email: 'eva.marchand@exemple.test',
    firstName: 'Eva',
    lastName: 'Marchand',
    phone: '+33 6 19 45 87 20',
    city: 'Nantes',
    country: 'France',
    bio: 'Développeuse back-end 3 ans, apprécie les architectures modulaires et bien testées.',
    skills: ['Node.js', 'TypeScript', 'Tests', 'Docker'],
    applications: [
      {
        job: 'developpeur-backend-nodejs',
        status: 'shortlisted',
        daysAgo: 10,
        source: 'referral',
        years: 3,
        location: 'Nantes',
        motivation: 'J’aimerais rejoindre une équipe à taille humaine sur un produit ambitieux.',
      },
    ],
  },
  {
    email: 'gael.tchoumi@exemple.test',
    firstName: 'Gaël',
    lastName: 'Tchoumi',
    phone: '+237 6 90 02 45 11',
    city: 'Yaoundé',
    country: 'Cameroun',
    bio: 'Développeur web 2 ans, en spécialisation back-end Node.js.',
    skills: ['JavaScript', 'Node.js', 'MySQL'],
    applications: [
      {
        job: 'developpeur-backend-nodejs',
        status: 'new',
        daysAgo: 1,
        source: 'career_page',
        years: 2,
        location: 'Yaoundé',
        motivation: 'Je suis motivé pour progresser sur des projets d’envergure.',
      },
    ],
  },

  // ── Offres plus anciennes ────────────────────────────────────────────
  {
    email: 'aicha.ngo@exemple.test',
    firstName: 'Aïcha',
    lastName: 'Ngo',
    phone: '+33 6 44 09 55 21',
    city: 'Lyon',
    country: 'France',
    bio: 'Chargée de recrutement 4 ans, expérience en cabinet et en entreprise.',
    skills: ['Recrutement', 'Sourcing', 'Entretiens'],
    applications: [
      {
        job: 'charge-recrutement',
        status: 'rejected',
        daysAgo: 24,
        source: 'linkedin',
        years: 4,
        location: 'Lyon',
        motivation: 'Je souhaite rejoindre une équipe recrutement structurée.',
      },
    ],
  },
  {
    email: 'serge.nguyen@exemple.test',
    firstName: 'Serge',
    lastName: 'Nguyen',
    phone: '+33 6 23 71 08 45',
    city: 'Paris',
    country: 'France',
    bio: 'Data Analyst 3 ans, SQL et Power BI. A rejoint Acme en stage de fin d’études.',
    skills: ['SQL', 'Power BI', 'Python'],
    applications: [
      {
        job: 'data-analyst-stage',
        status: 'hired',
        daysAgo: 40,
        source: 'career_page',
        years: 1,
        location: 'Paris',
        motivation: 'Je souhaite découvrir la data produit au sein d’une équipe expérimentée.',
        hiredDaysAgo: 25,
      },
    ],
  },
]

const NEW_JOBS = [
  {
    slug: 'product-designer-ui-ux',
    title: 'Product Designer UI/UX',
    description: [
      "Vous rejoignez l'équipe produit pour concevoir des parcours clairs et cohérents sur l'ensemble de la plateforme Acme.",
      '',
      '## Responsabilités',
      '- Mener les ateliers de discovery',
      '- Concevoir les parcours et les maquettes',
      '- Faire vivre le design system',
      '',
      '## Profil recherché',
      '- 5 ans d’expérience en design produit',
      '- Maîtrise de Figma et des design systems',
      '- Goût pour la recherche utilisateur',
      '',
      '## Avantages',
      '- Télétravail flexible',
      '- Budget formation',
      '- Matériel fourni',
    ].join('\n'),
    city: 'Paris',
    country: 'France',
    employmentType: 'full_time',
    workplaceType: 'hybrid',
    experienceLevel: 'senior',
    salaryMin: '48000',
    salaryMax: '58000',
    salaryCurrency: 'EUR',
    status: 'published',
    publishedDaysAgo: 8,
    headcount: 1,
    prefix: 'design',
  },
  {
    slug: 'ingenieur-devops',
    title: 'Ingénieur DevOps',
    description: [
      "Vous prenez en charge l'infrastructure et la fiabilité de la plateforme Acme, au plus près des équipes produit.",
      '',
      '## Responsabilités',
      '- Automatiser les déploiements',
      '- Superviser la plateforme',
      '- Améliorer la résilience et la sécurité',
      '',
      '## Profil recherché',
      '- 5 ans d’expérience DevOps',
      '- Kubernetes, Terraform et AWS',
      '- Culture de l’automatisation et de l’observabilité',
      '',
      '## Avantages',
      '- Télétravail complet',
      '- Prime d’astreinte',
      '- Formation certifiante',
    ].join('\n'),
    city: 'Paris',
    country: 'France',
    employmentType: 'full_time',
    workplaceType: 'remote',
    experienceLevel: 'confirmé',
    salaryMin: '55000',
    salaryMax: '68000',
    salaryCurrency: 'EUR',
    status: 'published',
    publishedDaysAgo: 12,
    headcount: 1,
    prefix: 'devops',
  },
  {
    slug: 'responsable-marketing-digital',
    title: 'Responsable Marketing Digital',
    description: [
      "Vous définissez et déployez la stratégie d'acquisition et de contenus d'Acme pour soutenir la croissance.",
      '',
      '## Responsabilités',
      '- Construire le plan d’acquisition',
      '- Piloter le contenu et les campagnes',
      '- Mesurer et optimiser la performance',
      '',
      '## Profil recherché',
      '- 5 ans d’expérience en marketing digital B2B',
      '- Maîtrise du SEO et de l’acquisition payante',
      '- Aisance rédactionnelle',
      '',
      '## Avantages',
      '- Télétravail partiel',
      '- Budget personnel de formation',
      '- Prime annuelle',
    ].join('\n'),
    city: 'Lyon',
    country: 'France',
    employmentType: 'full_time',
    workplaceType: 'hybrid',
    experienceLevel: 'confirmé',
    salaryMin: '42000',
    salaryMax: '52000',
    salaryCurrency: 'EUR',
    status: 'published',
    publishedDaysAgo: 16,
    headcount: 1,
    prefix: 'marketing',
  },
  {
    slug: 'developpeur-backend-nodejs',
    title: 'Développeur Back-End Node.js',
    description: [
      "Vous développez les services back-end de la plateforme Acme : API, intégrations et traitement des données.",
      '',
      '## Responsabilités',
      '- Concevoir et maintenir les API',
      '- Écrire les tests et documenter les services',
      '- Participer aux revues de code',
      '',
      '## Profil recherché',
      '- 3 ans d’expérience sur Node.js et TypeScript',
      '- Bonne connaissance de PostgreSQL',
      '- Goût pour le code testé',
      '',
      '## Avantages',
      '- Télétravail flexible',
      '- Matériel fourni',
      '- Formation continue',
    ].join('\n'),
    city: 'Paris',
    country: 'France',
    employmentType: 'full_time',
    workplaceType: 'hybrid',
    experienceLevel: 'confirmé',
    salaryMin: '40000',
    salaryMax: '50000',
    salaryCurrency: 'EUR',
    status: 'published',
    publishedDaysAgo: 4,
    headcount: 2,
    prefix: 'backend',
  },
] as const

function formDefinition(prefix: string) {
  return {
    fields: [
      {
        id: `f_${prefix}_city`,
        type: 'text',
        label: 'Ville actuelle',
        required: true,
        placeholder: 'Ex : Paris',
        help: null,
        config: { maxLength: 200 },
      },
      {
        id: `f_${prefix}_motivation`,
        type: 'textarea',
        label: 'Pourquoi ce poste ?',
        required: true,
        placeholder: null,
        help: 'Quelques lignes suffisent.',
        config: { maxLength: 5000 },
      },
      {
        id: `f_${prefix}_years`,
        type: 'number',
        label: "Années d'expérience",
        required: true,
        placeholder: null,
        help: null,
        config: { min: 0, max: 50, integer: true },
      },
    ],
  }
}

function simpleAnswers(prefix: string, app: AppSeed, city: string) {
  return {
    [`f_${prefix}_city`]: app.location ?? city,
    [`f_${prefix}_motivation`]: app.motivation ?? 'Je souhaite rejoindre votre équipe.',
    [`f_${prefix}_years`]: app.years,
  }
}

function devAnswers(app: AppSeed, city: string) {
  return {
    f_textdemo00001: app.location ?? city,
    f_txtadem000002: app.motivation ?? 'Je souhaite rejoindre votre équipe.',
    f_maildem00003: null,
    f_numbdem00004: app.years,
    f_seldem000005: app.years >= 5 ? 'bac5' : 'bac2',
    f_msdem0000006: ['fr', 'en'],
    f_rdiodem00007: 'hybride',
    f_datedem00008: '2027-01-15',
  }
}

export default class DemoLandingDataSeeder extends BaseSeeder {
  static environment = ['development', 'testing']

  async run() {
    const organization = await Organization.findBy('slug', 'acme-corp')
    if (!organization) return

    const alreadySeeded = await Job.findBy('slug', 'product-designer-ui-ux')
    if (alreadySeeded) return

    const owner = await User.findByOrFail('email', 'arthur@acme.test')
    const admin = await User.findByOrFail('email', 'nadia@acme.test')
    const recruiter = await User.findByOrFail('email', 'sarah@acme.test')
    const marc = await User.findByOrFail('email', 'marc@acme.test')
    const thomas = await User.findByOrFail('email', 'thomas@acme.test')
    const today = DateTime.now().startOf('day')
    const daysAgo = (days: number) => today.minus({ days }).set({ hour: 10, minute: 0, second: 0 })
    const at = (dayOffset: number, hour: number, minute = 0) =>
      today.plus({ days: dayOffset }).set({ hour, minute, second: 0, millisecond: 0 })

    // ── Offres historiques : compléter les informations manquantes ─────
    const draftJob = await Job.findByOrFail('slug', 'assistant-direction')
    draftJob.merge({
      description: [
        "Vous assistez la direction générale dans la gestion quotidienne de l'entreprise et l'organisation des déplacements.",
        '',
        '## Responsabilités',
        '- Gérer les agendas et les déplacements',
        '- Préparer les réunions',
        '',
        '## Profil recherché',
        '- 3 ans d’expérience en assistance de direction',
        '- Excellente organisation',
        '',
        '## Avantages',
        '- Prime annuelle',
        '- Tickets restaurant',
      ].join('\n'),
      employmentType: 'full_time',
      workplaceType: 'onsite',
      experienceLevel: 'confirmé',
      salaryMin: '35000',
      salaryMax: '42000',
      salaryCurrency: 'EUR',
      city: 'Paris',
      country: 'France',
    })
    await draftJob.save()

    const pausedJob = await Job.findByOrFail('slug', 'charge-recrutement')
    pausedJob.merge({
      description: [
        "Vous prenez en charge le recrutement de bout en bout pour les différents pôles d'Acme.",
        '',
        '## Responsabilités',
        '- Rédiger les annonces',
        '- Mener les entretiens',
        '- Suivre le pipeline',
        '',
        '## Profil recherché',
        '- 4 ans d’expérience en recrutement',
        '- Aisance relationnelle et rigueur',
        '',
        '## Avantages',
        '- Télétravail partiel',
        '- Formation',
      ].join('\n'),
      employmentType: 'full_time',
      workplaceType: 'hybrid',
      experienceLevel: 'confirmé',
      salaryMin: '38000',
      salaryMax: '46000',
      salaryCurrency: 'EUR',
      country: 'France',
    })
    await pausedJob.save()

    const closedJob = await Job.findByOrFail('slug', 'data-analyst-stage')
    closedJob.merge({
      description: [
        "Stage de 6 mois au sein de l'équipe data produit.",
        '',
        '## Responsabilités',
        '- Construire des tableaux de bord',
        '- Analyser les usages produit',
        '',
        '## Profil recherché',
        '- École d’ingénieur ou de commerce',
        '- Goût pour la data',
        '',
        '## Avantages',
        '- Indemnité de stage',
        '- Mentorat',
      ].join('\n'),
      employmentType: 'internship',
      workplaceType: 'remote',
      experienceLevel: 'junior',
      salaryMin: '1200',
      salaryMax: '1400',
      salaryCurrency: 'EUR',
      country: 'France',
    })
    await closedJob.save()

    // ── Nouvelles offres publiées et leurs formulaires ───────────────────
    const jobsBySlug = new Map<string, Job>()
    for (const slug of [
      'developpeur-full-stack',
      'assistant-direction',
      'charge-recrutement',
      'data-analyst-stage',
    ]) {
      jobsBySlug.set(slug, await Job.findByOrFail('slug', slug))
    }

    const formVersionBySlug = new Map<string, JobFormVersion>()
    const devForm = await JobFormVersion.query()
      .where('job_id', jobsBySlug.get('developpeur-full-stack')!.id)
      .orderBy('version', 'desc')
      .firstOrFail()
    formVersionBySlug.set('developpeur-full-stack', devForm)

    for (const definition of NEW_JOBS) {
      const job = await Job.create({
        organizationId: organization.id,
        createdBy: owner.id,
        title: definition.title,
        slug: definition.slug,
        description: definition.description,
        employmentType: definition.employmentType,
        workplaceType: definition.workplaceType,
        experienceLevel: definition.experienceLevel,
        salaryMin: definition.salaryMin,
        salaryMax: definition.salaryMax,
        salaryCurrency: definition.salaryCurrency,
        status: definition.status,
        publishedAt: daysAgo(definition.publishedDaysAgo),
        headcount: definition.headcount,
        city: definition.city,
        country: definition.country,
      })
      jobsBySlug.set(definition.slug, job)

      await JobEvaluationCriterion.createMany([
        { jobId: job.id, label: 'Compétences', position: 0 },
        { jobId: job.id, label: 'Communication', position: 1 },
        { jobId: job.id, label: 'Adéquation au poste', position: 2 },
      ])

      const version = await JobFormVersion.create({
        jobId: job.id,
        version: 1,
        definition: formDefinition(definition.prefix) as any,
        publishedAt: daysAgo(definition.publishedDaysAgo),
        createdBy: owner.id,
      })
      job.activeFormVersionId = version.id
      await job.save()
      formVersionBySlug.set(definition.slug, version)
    }

    // ── Équipe des postes : Thomas pilote le Design, Marc évalue ────────
    const jobRoles = await JobMemberService.ensureJobRoles(organization.id)
    const existingMembers = await JobMember.query().where('organization_id', organization.id)
    const memberKey = (jobId: string, userId: string) => `${jobId}:${userId}`
    const existingMemberKeys = new Set(
      existingMembers.map((member) => memberKey(member.jobId, member.userId))
    )

    const assignJobMember = async (slug: string, user: User, roleKey: 'manager' | 'evaluator') => {
      const job = jobsBySlug.get(slug)
      if (!job || existingMemberKeys.has(memberKey(job.id, user.id))) return
      await JobMember.create({
        organizationId: organization.id,
        jobId: job.id,
        userId: user.id,
        roleId: jobRoles.get(roleKey)!.id,
      })
      existingMemberKeys.add(memberKey(job.id, user.id))
    }

    await assignJobMember('product-designer-ui-ux', thomas, 'manager')
    await assignJobMember('ingenieur-devops', marc, 'evaluator')
    await assignJobMember('developpeur-backend-nodejs', marc, 'evaluator')

    // ── Compétences, tags et candidats ──────────────────────────────────
    const skills = new Map<string, Skill>()
    const getSkill = async (name: string) => {
      const slug = slugify(name)
      if (skills.has(slug)) return skills.get(slug)!
      const skill = (await Skill.findBy('slug', slug)) ?? (await Skill.create({ name, slug }))
      skills.set(slug, skill)
      return skill
    }

    const tags = new Map<string, Tag>()
    const getTag = async (name: string) => {
      if (tags.has(name)) return tags.get(name)!
      const tag =
        (await Tag.query()
          .where('organization_id', organization.id)
          .where('name', name)
          .first()) ??
        (await Tag.create({ organizationId: organization.id, name }))
      tags.set(name, tag)
      return tag
    }

    const addSkills = async (candidate: Candidate, names: string[]) => {
      for (const name of names) {
        const skill = await getSkill(name)
        const exists = await CandidateSkill.query()
          .where('candidate_id', candidate.id)
          .where('skill_id', skill.id)
          .first()
        if (!exists) {
          await CandidateSkill.create({
            candidateId: candidate.id,
            skillId: skill.id,
            level: 'confirmé',
            yearsOfExperience: 3,
          })
        }
      }
    }

    const addProfileDetails = async (candidate: Candidate, seed: CandidateSeed) => {
      await addSkills(candidate, seed.skills)
      for (const experience of seed.experiences ?? []) {
        await CandidateExperience.create({
          candidateId: candidate.id,
          position: experience.position,
          company: experience.company,
          location: experience.location ?? null,
          description: experience.description ?? null,
          isCurrent: experience.isCurrent ?? false,
          startDate: today.minus({ years: experience.startYearsAgo }),
          endDate: experience.isCurrent
            ? null
            : experience.endMonthsAgo
              ? today.minus({ months: experience.endMonthsAgo })
              : today.minus({ years: 1 }),
        })
      }
      for (const education of seed.educations ?? []) {
        await CandidateEducation.create({
          candidateId: candidate.id,
          degree: education.degree,
          fieldOfStudy: education.fieldOfStudy,
          institution: education.institution,
          description: education.description ?? null,
          startDate: today.minus({ years: education.startYearsAgo }),
          endDate: education.endYearsAgo ? today.minus({ years: education.endYearsAgo }) : null,
        })
      }
    }

    // ── Enrichir les 4 candidats déjà créés par le seeder 002 ───────────
    const existingProfiles: Array<{
      email: string
      bio: string
      skills: string[]
      linkedin?: string
      portfolio?: string
      experiences?: ExperienceSeed[]
      educations?: EducationSeed[]
    }> = [
      {
        email: 'marie.dupont@exemple.test',
        bio: 'Développeuse full-stack senior, 6 ans d’expérience sur Vue.js, Nuxt et Node.js. Elle aime les produits bien pensés et les équipes qui partagent.',
        skills: ['Vue.js', 'Nuxt', 'TypeScript', 'Node.js', 'PostgreSQL'],
        linkedin: 'https://www.linkedin.com/in/marie-dupont',
        portfolio: 'https://mariedupont.dev',
        experiences: [
          {
            position: 'Développeuse Full-Stack Senior',
            company: 'Novatech',
            startYearsAgo: 2,
            isCurrent: true,
            location: 'Nantes',
            description: 'Conception et maintenance d’une plateforme SaaS utilisée par plus de 200 entreprises.',
          },
          {
            position: 'Développeuse Front-End',
            company: 'Studio Kanopi',
            startYearsAgo: 6,
            endMonthsAgo: 24,
            location: 'Nantes',
            description: 'Intégration d’interfaces Vue.js et création d’un design system interne.',
          },
        ],
        educations: [
          {
            degree: 'Master Informatique',
            fieldOfStudy: 'Génie logiciel',
            institution: 'Université de Nantes',
            startYearsAgo: 8,
            endYearsAgo: 6,
          },
        ],
      },
      {
        email: 'paul.martin@exemple.test',
        bio: 'Développeur back-end orienté qualité et tests, 3 ans d’expérience.',
        skills: ['Node.js', 'PostgreSQL', 'Tests'],
      },
      {
        email: 'lea.bernard@exemple.test',
        bio: 'Développeuse full-stack junior, autodidacte et curieuse.',
        skills: ['Vue.js', 'JavaScript', 'HTML/CSS'],
      },
      {
        email: 'hugo.petit@exemple.test',
        bio: 'Tech lead freelance, 8 ans d’expérience. A rejoint Acme pour accompagner la montée en compétences de l’équipe.',
        skills: ['TypeScript', 'Node.js', 'Vue.js', 'Architecture'],
      },
    ]

    for (const profile of existingProfiles) {
      const candidate = await Candidate.findBy('email', profile.email)
      if (!candidate) continue
      await candidate.merge({
        bio: profile.bio,
        linkedinUrl: profile.linkedin ?? null,
        portfolioUrl: profile.portfolio ?? null,
      })
      await candidate.save()
      await addProfileDetails(candidate, {
        email: candidate.email,
        firstName: candidate.firstName ?? '',
        lastName: candidate.lastName ?? '',
        city: candidate.city ?? '',
        country: candidate.country ?? '',
        bio: profile.bio,
        skills: profile.skills,
        experiences: profile.experiences,
        educations: profile.educations,
        applications: [],
      })
    }

    const applicationsByKey = new Map<string, Application>()
    const appKey = (email: string, jobSlug: string) => `${email}|${jobSlug}`

    const allExistingApps = await Application.query().preload('candidate').preload('job')
    for (const application of allExistingApps) {
      if (application.candidate?.email && application.job?.slug) {
        applicationsByKey.set(appKey(application.candidate.email, application.job.slug), application)
      }
    }

    const formPrefixBySlug = new Map<string, string>(
      NEW_JOBS.map((definition) => [definition.slug, definition.prefix])
    )

    for (const seed of CANDIDATES) {
      const candidate = await Candidate.create({
        organizationId: organization.id,
        email: seed.email,
        firstName: seed.firstName,
        lastName: seed.lastName,
        phone: seed.phone ?? null,
        city: seed.city,
        country: seed.country,
        bio: seed.bio,
        linkedinUrl: seed.linkedin ?? null,
        portfolioUrl: seed.portfolio ?? null,
        source: 'career_page',
      })

      await addProfileDetails(candidate, seed)

      for (const app of seed.applications) {
        const job = jobsBySlug.get(app.job)
        if (!job) continue
        const formVersion = formVersionBySlug.get(app.job)
        const prefix = formPrefixBySlug.get(app.job)
        const answers =
          app.job === 'developpeur-full-stack'
            ? devAnswers(app, seed.city)
            : prefix
              ? simpleAnswers(prefix, app, seed.city)
              : null

        const appliedAt = daysAgo(app.daysAgo).minus({ hours: 2 })
        const application = await Application.create({
          jobId: job.id,
          candidateId: candidate.id,
          status: app.status,
          source: app.source,
          coverLetter:
            app.daysAgo % 2 === 0
              ? `Bonjour, je suis ${seed.firstName} et je vous adresse ma candidature avec enthousiasme.`
              : null,
          appliedAt,
          rejectedAt: app.status === 'rejected' ? daysAgo(app.rejectedDaysAgo ?? 1) : null,
          hiredAt: app.status === 'hired' ? daysAgo(app.hiredDaysAgo ?? 3) : null,
          formVersionId: formVersion?.id ?? null,
          answers: answers ?? {},
        })

        // Date d'activité distincte de la date de création pour varier la
        // colonne « Dernière activité » de l'annuaire candidats.
        const activityAt = appliedAt.plus({ days: Math.min(2, Math.max(0, app.daysAgo - 1)) })
        await db.from('applications').where('id', application.id).update({ updated_at: activityAt.toJSDate() })

        if (app.status !== 'new') {
          const changedAt = appliedAt.plus({ days: 1 })
          await ApplicationStatusHistory.create({
            applicationId: application.id,
            fromStatus: 'new',
            toStatus: app.status,
            changedByType: 'user',
            changedByUserId: owner.id,
            createdAt: changedAt > DateTime.now() ? DateTime.now() : changedAt,
          })
        }

        applicationsByKey.set(appKey(seed.email, app.job), application)
      }
    }

    // Notes internes sur quelques candidatures phares.
    const marieApp = applicationsByKey.get(appKey('marie.dupont@exemple.test', 'developpeur-full-stack'))
    if (marieApp) {
      await ApplicationNote.create({
        applicationId: marieApp.id,
        authorId: owner.id,
        content: 'Très bonne compréhension du produit, à confirmer sur l’exercice technique.',
        createdAt: daysAgo(1),
      })
    }
    const karimApp = applicationsByKey.get(appKey('karim.diallo@exemple.test', 'developpeur-full-stack'))
    if (karimApp) {
      await ApplicationNote.create({
        applicationId: karimApp.id,
        authorId: recruiter.id,
        content: 'Profil solide côté back, à challenger sur la partie front.',
        createdAt: daysAgo(2),
      })
    }
    const awaBackendApp = applicationsByKey.get(appKey('awa.nkem@exemple.test', 'developpeur-backend-nodejs'))
    if (awaBackendApp) {
      await ApplicationNote.create({
        applicationId: awaBackendApp.id,
        authorId: owner.id,
        content: 'Excellente maîtrise des systèmes de paiement, à rencontrer rapidement.',
        createdAt: daysAgo(1),
      })
    }

    // ── Entretiens ──────────────────────────────────────────────────────
    const createInterview = async (options: {
      email: string
      job: string
      assignedTo: User
      scheduledAt: DateTime
      status?: 'scheduled' | 'completed'
      type?: 'phone' | 'video' | 'onsite'
      duration?: number
      confirmation?: 'confirmed' | null
      notes?: string
      meetingUrl?: string
    }) => {
      const application = applicationsByKey.get(appKey(options.email, options.job))
      if (!application) return
      const existing = await Interview.query().where('application_id', application.id).first()
      if (existing) {
        existing.merge({
          assignedTo: options.assignedTo.id,
          scheduledAt: options.scheduledAt,
          status: options.status ?? 'scheduled',
          type: options.type ?? 'video',
          candidateConfirmation: options.confirmation ?? null,
          candidateConfirmedAt: options.confirmation === 'confirmed' ? daysAgo(2) : null,
          notes: options.notes ?? null,
          meetingUrl: options.type === 'onsite' ? null : options.meetingUrl ?? 'https://meet.acme.test/entretien',
        })
        await existing.save()
        return
      }
      await Interview.create({
        applicationId: application.id,
        createdBy: owner.id,
        assignedTo: options.assignedTo.id,
        scheduledAt: options.scheduledAt,
        duration: options.duration ?? 60,
        type: options.type ?? 'video',
        meetingUrl:
          options.type === 'onsite'
            ? null
            : options.meetingUrl ?? 'https://meet.acme.test/entretien',
        location: options.type === 'onsite' ? 'Locaux Acme, 12 rue de la Paix, Paris' : null,
        status: options.status ?? 'scheduled',
        candidateConfirmation: options.confirmation ?? null,
        candidateConfirmedAt: options.confirmation === 'confirmed' ? daysAgo(2) : null,
        notes: options.notes ?? null,
      })
    }

    // Entretiens réalisés (semaine précédente) pour la tendance du dashboard.
    await createInterview({
      email: 'hugo.petit@exemple.test',
      job: 'developpeur-full-stack',
      assignedTo: marc,
      scheduledAt: at(-7, 10),
      status: 'completed',
      type: 'video',
      notes: 'Très bon échange technique, recommandation forte.',
    })
    await createInterview({
      email: 'emma.girard@exemple.test',
      job: 'product-designer-ui-ux',
      assignedTo: recruiter,
      scheduledAt: at(-6, 14),
      status: 'completed',
      type: 'video',
      notes: 'Présentation de portfolio convaincante.',
    })

    // Entretiens planifiés à venir (6 dans les 7 prochains jours).
    await createInterview({
      email: 'marie.dupont@exemple.test',
      job: 'developpeur-full-stack',
      assignedTo: marc,
      scheduledAt: at(1, 10),
      type: 'video',
      confirmation: 'confirmed',
      notes: 'Exercice technique Vue.js et revue de code.',
    })
    await createInterview({
      email: 'karim.diallo@exemple.test',
      job: 'developpeur-full-stack',
      assignedTo: recruiter,
      scheduledAt: at(1, 14),
      type: 'video',
      confirmation: 'confirmed',
      notes: 'Entretien produit et architecture.',
    })
    await createInterview({
      email: 'samuel.etienne@exemple.test',
      job: 'developpeur-full-stack',
      assignedTo: owner,
      scheduledAt: at(1, 16, 30),
      type: 'onsite',
      confirmation: null,
      notes: 'Rencontre avec l’équipe produit.',
    })
    await createInterview({
      email: 'clara.morel@exemple.test',
      job: 'product-designer-ui-ux',
      assignedTo: thomas,
      scheduledAt: at(4, 9, 30),
      type: 'video',
      confirmation: 'confirmed',
      notes: 'Présentation d’un cas pratique de refonte.',
    })
    await createInterview({
      email: 'ibrahim.sow@exemple.test',
      job: 'ingenieur-devops',
      assignedTo: marc,
      scheduledAt: at(4, 14),
      type: 'video',
      confirmation: 'confirmed',
      notes: 'Scénario d’incident et retour d’expérience Kubernetes.',
    })
    await createInterview({
      email: 'marion.petit@exemple.test',
      job: 'responsable-marketing-digital',
      assignedTo: recruiter,
      scheduledAt: at(5, 11),
      type: 'video',
      confirmation: null,
      notes: 'Cas pratique d’acquisition B2B.',
    })
    // Entretiens un peu plus lointains pour la page Entretiens.
    await createInterview({
      email: 'awa.nkem@exemple.test',
      job: 'developpeur-backend-nodejs',
      assignedTo: marc,
      scheduledAt: at(11, 10),
      type: 'video',
      confirmation: 'confirmed',
      notes: 'Entretien technique back-end.',
    })
    await createInterview({
      email: 'antoine.perrin@exemple.test',
      job: 'product-designer-ui-ux',
      assignedTo: admin,
      scheduledAt: at(12, 10),
      type: 'onsite',
      confirmation: null,
      notes: 'Rencontre équipe design à Paris.',
    })

    // ── Vivier de talents ───────────────────────────────────────────────
    const awaCvKey = 'cvs/demo-awa-nkem.pdf'
    const awaCvBuffer = buildSimplePdf('Awa Nkem', [
      'Developpeuse backend Go - 6 ans d experience',
      'Douala, Cameroun - awa.nkem@exemple.test',
      '',
      'Competences : Golang, PostgreSQL, Kubernetes, Docker',
      'Langues : Francais, Anglais',
    ])

    for (const seed of CANDIDATES) {
      if (!seed.pool) continue
      const candidate = await Candidate.findBy('email', seed.email)
      if (!candidate) continue
      const sourceApplication =
        applicationsByKey.get(appKey(seed.email, seed.applications[0]?.job ?? '')) ?? null
      const pool = seed.pool
      const entry = await TalentPoolEntry.create({
        organizationId: organization.id,
        candidateId: candidate.id,
        addedBy: owner.id,
        source: 'application',
        sourceApplicationId: sourceApplication?.id ?? null,
        status: pool.archived ? 'archived' : 'active',
        legalBasis: 'consent',
        consentAt: daysAgo(20),
        retentionExpiresAt: today.plus({ months: 24 }),
        archivedAt: pool.archived ? daysAgo(5) : null,
        removalReason: pool.archived ? pool.removalReason ?? null : null,
      })

      for (const tagName of pool.tags) {
        const tag = await getTag(tagName)
        await TalentPoolTag.create({ talentPoolEntryId: entry.id, tagId: tag.id })
      }
      for (const [index, content] of (pool.notes ?? []).entries()) {
        await TalentPoolNote.create({
          talentPoolEntryId: entry.id,
          authorId: owner.id,
          content,
          createdAt: daysAgo(index + 2),
        })
      }

      if (pool.cv) {
        if (seed.email === 'awa.nkem@exemple.test') {
          await drive.use().put(awaCvKey, awaCvBuffer)
          await CandidateDocument.create({
            candidateId: candidate.id,
            applicationId: sourceApplication?.id ?? null,
            type: 'cv',
            name: 'cv-awa-nkem.pdf',
            filePath: awaCvKey,
            mimeType: 'application/pdf',
            fileSize: awaCvBuffer.length,
          })
        }
      }
    }

    // Marie et Fatou complètent le vivier avec des profils actifs.
    const poolExtras: Array<{ email: string; tags: string[]; notes: string[] }> = [
      {
        email: 'marie.dupont@exemple.test',
        tags: ['Frontend', 'Produit'],
        notes: ['Candidature bien complète, portfolio à regarder.', 'Profil à revoir pour de futurs postes front.'],
      },
      {
        email: 'fatou.ndiaye@exemple.test',
        tags: ['Frontend', 'Backend'],
        notes: ['Très bon relationnel, à suivre pour un poste full-stack.'],
      },
    ]
    for (const extra of poolExtras) {
      const candidate = await Candidate.findBy('email', extra.email)
      if (!candidate) continue
      const firstApp = await Application.query()
        .where('candidate_id', candidate.id)
        .orderBy('applied_at', 'desc')
        .first()
      const entry = await TalentPoolEntry.create({
        organizationId: organization.id,
        candidateId: candidate.id,
        addedBy: owner.id,
        source: 'application',
        sourceApplicationId: firstApp?.id ?? null,
        status: 'active',
        legalBasis: 'consent',
        consentAt: daysAgo(15),
        retentionExpiresAt: today.plus({ months: 24 }),
      })
      for (const tagName of extra.tags) {
        const tag = await getTag(tagName)
        await TalentPoolTag.create({ talentPoolEntryId: entry.id, tagId: tag.id })
      }
      for (const [index, content] of extra.notes.entries()) {
        await TalentPoolNote.create({
          talentPoolEntryId: entry.id,
          authorId: owner.id,
          content,
          createdAt: daysAgo(index + 1),
        })
      }
    }
  }
}
