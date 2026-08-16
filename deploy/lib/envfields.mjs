// The curated subset of .env.example keys the console exposes as an
// interactive form. Everything else in .env.example still gets copied over
// verbatim on first run (with its documented default), it's just not
// surfaced as a field here — advanced settings stay in the file, for
// whoever wants to edit .env by hand later.
export const ENV_FIELDS = [
  {
    key: 'PORT',
    label: '服务端口',
    type: 'number',
    default: '8787',
    help: 'API 服务监听端口。',
  },
  {
    key: 'CREWMIND_WEB_PORT',
    label: 'Web 端口',
    type: 'number',
    default: '5173',
    help: '浏览器访问工作台/管理后台的端口（生产模式）。',
  },
  {
    key: 'CREWMIND_RUNTIME',
    label: 'Agent 运行时',
    type: 'select',
    options: [
      { value: 'claude', label: 'claude — 用下面的 API Key' },
      { value: 'codex', label: 'codex — 用本机 Codex CLI 登录态，不需要 API Key' },
    ],
    default: 'claude',
    help: '只有当某个群没有单独指定 provider 时才会用到这个默认值。',
  },
  {
    key: 'ANTHROPIC_API_KEY',
    label: 'Anthropic API Key',
    type: 'password',
    default: '',
    help: 'CREWMIND_RUNTIME=claude 时用于跑 agent 任务。留空也能先把服务部署起来，之后随时回来补，或者在管理后台里配置 provider。',
  },
  {
    key: 'ANTHROPIC_BASE_URL',
    label: 'Anthropic Base URL（可选）',
    type: 'text',
    default: '',
    help: '中转/网关地址，留空用官方 API。',
  },
  {
    key: 'CREWMIND_MODEL',
    label: '默认模型',
    type: 'text',
    default: 'sonnet',
  },
  {
    key: 'CREWMIND_BOOTSTRAP_CODE',
    label: '首次注册口令（可选）',
    type: 'text',
    default: '',
    help: '留空 = 第一个注册的人自动成为管理员。如果部署后不打算立刻注册，建议设一个口令锁住这个窗口。',
  },
]
