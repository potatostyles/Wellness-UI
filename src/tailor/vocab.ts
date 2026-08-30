import { norm } from '../normalize/text.js';

/**
 * A controlled vocabulary, not free-text extraction. Pulling arbitrary nouns
 * out of a job description produces noise ("opportunity", "team", "culture")
 * that then drives bullet selection. Matching against known technical terms is
 * narrower and far more accurate.
 *
 * Each entry maps surface forms in a JD to the canonical tag used in
 * resume.yaml, so "SpringBoot", "Spring Boot" and "spring-boot" all land on
 * the same tag.
 */
const TERMS: Record<string, string[]> = {
  java: ['java', 'j2ee', 'jvm'],
  'spring-boot': ['spring boot', 'springboot', 'spring framework', 'spring'],
  python: ['python'],
  typescript: ['typescript', 'ts'],
  javascript: ['javascript'],
  nodejs: ['node.js', 'nodejs', 'node js'],
  angular: ['angular', 'ngrx'],
  react: ['react', 'react.js', 'reactjs'],
  frontend: ['front-end', 'frontend', 'front end', 'ui development'],
  fullstack: ['full-stack', 'full stack', 'fullstack'],
  api: ['api', 'apis', 'restful', 'rest api'],
  'api-design': ['api design', 'openapi', 'swagger', 'api specification', 'contract-first'],
  rest: ['rest', 'restful'],
  microservices: ['microservice', 'microservices'],
  architecture: ['architecture', 'system design', 'design patterns'],
  kafka: ['kafka', 'event streaming', 'pub/sub', 'message queue', 'rabbitmq'],
  spark: ['spark', 'pyspark'],
  streaming: ['streaming', 'real-time', 'realtime'],
  'big-data': ['big data', 'data pipeline', 'etl'],
  'data-engineering': ['data engineering', 'data pipeline'],
  kubernetes: ['kubernetes', 'k8s', 'container orchestration'],
  docker: ['docker', 'containers', 'containerization'],
  'ci-cd': ['ci/cd', 'cicd', 'continuous integration', 'continuous delivery', 'jenkins', 'pipeline'],
  jenkins: ['jenkins'],
  devops: ['devops', 'infrastructure as code', 'terraform'],
  sre: ['sre', 'site reliability', 'on-call', 'oncall'],
  deployment: ['deployment', 'release management', 'blue-green', 'canary'],
  reliability: ['reliability', 'availability', 'uptime', 'resiliency', 'fault tolerance'],
  performance: ['performance', 'latency', 'throughput', 'optimization', 'optimisation'],
  scale: ['scale', 'scalable', 'scalability', 'high volume', 'distributed'],
  distributed: ['distributed systems', 'distributed'],
  security: ['security', 'vulnerability', 'secure coding', 'owasp'],
  'code-quality': ['code quality', 'static analysis', 'sonarqube', 'code review'],
  testing: ['testing', 'unit test', 'junit', 'test coverage', 'tdd', 'automated test'],
  compliance: ['compliance', 'regulatory', 'gdpr', 'privacy', 'audit'],
  privacy: ['privacy', 'pii', 'data protection'],
  workflow: ['workflow', 'orchestration', 'bpmn', 'camunda', 'state machine'],
  automation: ['automation', 'automate'],
  migration: ['migration', 'modernization', 'modernisation', 'legacy'],
  sql: ['sql', 'postgres', 'postgresql', 'mysql', 'oracle', 'rdbms', 'relational database'],
  nosql: ['nosql', 'mongodb', 'cassandra', 'dynamodb', 'redis'],
  aws: ['aws', 'amazon web services', 'ec2', 's3', 'lambda'],
  cloud: ['cloud', 'azure', 'gcp', 'google cloud'],
  agile: ['agile', 'scrum', 'sprint'],
  mentoring: ['mentor', 'mentoring', 'coaching', 'lead junior'],
  algorithms: ['algorithms', 'data structures'],
  ml: ['machine learning', 'deep learning', 'ml model', 'model training', 'sentiment analysis'],
  ai: ['artificial intelligence', 'ai engineer', 'ai systems'],
  genai: ['genai', 'gen ai', 'generative ai', 'foundation model', 'foundation models'],
  llm: ['llm', 'llms', 'large language model', 'large language models', 'gpt', 'claude', 'prompt engineering', 'prompting'],
  rag: ['rag', 'retrieval-augmented', 'retrieval augmented', 'vector search', 'vector database', 'embeddings', 'semantic search'],
  'ai-safety': ['prompt injection', 'guardrails', 'ai safety', 'responsible ai', 'model evaluation'],
  agents: ['agent', 'agents', 'agentic', 'tool use', 'function calling', 'orchestration framework'],

  // Cloud and infrastructure, broken out because "AWS" alone loses the detail
  // that actually differentiates a resume.
  lambda: ['lambda', 'serverless'],
  s3: ['s3', 'object storage'],
  glue: ['glue', 'aws glue'],
  aurora: ['aurora', 'rds'],
  eventbridge: ['eventbridge', 'event bridge', 'sns', 'sqs'],
  terraform: ['terraform', 'hashicorp'],
  iac: ['infrastructure as code', 'iac', 'cloudformation', 'pulumi'],
  iam: ['iam', 'identity and access', 'rbac', 'entitlement', 'entitlements'],
  'access-control': ['access control', 'authorization', 'authorisation', 'permissions'],
  authentication: ['authentication', 'oauth', 'sso', 'kerberos', 'jwt'],
  spinnaker: ['spinnaker', 'argocd', 'deployment pipeline'],
  'event-driven': ['event-driven', 'event driven', 'event sourcing', 'cqrs'],
  resiliency: ['resiliency', 'resilience', 'failover', 'disaster recovery', 'idempotent'],
  etl: ['etl', 'elt', 'batch processing', 'data warehouse'],
  cpp: ['c++', 'cpp'],
};

export interface JdKeywords {
  tags: string[];
  /** Surface forms actually seen, for showing the user what matched. */
  matched: Record<string, string>;
  missing: string[];
}

/**
 * Terms a JD asks for that this resume cannot back. Surfaced rather than
 * papered over -- knowing a req wants AWS you do not have is more useful than
 * a silently weaker resume.
 */
export function extractKeywords(jobDescription: string, resumeTags: Set<string>): JdKeywords {
  const hay = norm(jobDescription);
  const tags: string[] = [];
  const matched: Record<string, string> = {};

  for (const [tag, forms] of Object.entries(TERMS)) {
    const hit = forms.find(f => {
      // Word-boundary match so "ai" does not fire inside "available".
      const re = new RegExp(`(^|[^a-z0-9])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
      return re.test(hay);
    });
    if (hit) { tags.push(tag); matched[tag] = hit; }
  }

  return {
    tags,
    matched,
    missing: tags.filter(t => !resumeTags.has(t)),
  };
}

export function allResumeTags(resume: any): Set<string> {
  const s = new Set<string>();
  for (const role of resume.experience ?? []) {
    for (const b of role.bullets ?? []) for (const t of b.tags ?? []) s.add(t);
  }
  for (const p of resume.projects ?? []) for (const t of p.tags ?? []) s.add(t);
  return s;
}
