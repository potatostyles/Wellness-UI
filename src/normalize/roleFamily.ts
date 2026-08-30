import { norm } from './text.js';

export type RoleFamily = 'backend' | 'fullstack' | 'frontend' | 'ai_ml' | 'data' | 'platform' | 'other';

/**
 * Ordered most-specific first. AI/ML is checked before backend because
 * "Machine Learning Engineer, Backend Systems" is an ML role.
 */
const RULES: Array<{ family: RoleFamily; re: RegExp }> = [
  { family: 'ai_ml', re: /\b(ai|a\.i\.|ml|machine learning|deep learning|genai|gen ai|generative ai|llm|nlp|computer vision|applied scientist|ai engineer|ml engineer|mle|research engineer)\b/i },
  { family: 'fullstack', re: /\b(full[\s-]?stack|fullstack|full stack|mern|mean)\b/i },
  { family: 'data', re: /\b(data engineer|data platform|analytics engineer|big data|etl|data infrastructure)\b/i },
  { family: 'frontend', re: /\b(front[\s-]?end|frontend|ui engineer|web developer|react developer|angular developer)\b/i },
  { family: 'platform', re: /\b(platform|infrastructure|devops|sre|site reliability|cloud engineer)\b/i },
  { family: 'backend', re: /\b(back[\s-]?end|backend|server[\s-]?side|api engineer|microservices|distributed systems)\b/i },
];

/**
 * Generic titles ("Software Engineer II") carry no family signal, so we look
 * at the description too -- but only for the generic case, since a specific
 * title should never be overridden by a stack list buried in the body.
 */
export function classifyRole(title: string, description: string): RoleFamily {
  const t = norm(title);
  for (const { family, re } of RULES) {
    if (re.test(t)) return family;
  }
  const body = norm(description.slice(0, 1500));
  for (const { family, re } of RULES) {
    if (re.test(body)) return family;
  }
  return 'other';
}

/** True when the posting is a software engineering role at all. */
export function isEngineeringRole(title: string): boolean {
  const t = norm(title);
  if (/\b(sales|marketing|recruit|hr\b|finance|legal|support|success|account|designer|analyst)\b/.test(t)) {
    // "Data Analyst" is out; "Business Analyst" is out. Engineers only.
    if (!/\bengineer|developer|programmer|sde|swe\b/.test(t)) return false;
  }
  return /\b(engineer|developer|programmer|sde|swe|architect|scientist)\b/.test(t);
}
