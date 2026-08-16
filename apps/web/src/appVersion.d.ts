/**
 * 构建时注入的 web 客户端版本（vite.config.ts 的 define，取自根 package.json
 * 的 version）。版本门禁用它与 GET /api/version-policy 的 minVersions.web /
 * latestVersions.web 自比 —— 见 components/UpdatePrompt.tsx。
 */
declare const __APP_VERSION__: string
