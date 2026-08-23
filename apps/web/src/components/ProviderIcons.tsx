/*
 * 厂商官方图标族 —— 给模型选择器 / 群设置默认模型 / 同事档案模型节 /
 * admin 模型供给页 / 用量页供应商额度列表统一挂一枚认得出的厂商标。
 *
 * ------------------------------------------------------------------------
 * 来源与协议
 * ------------------------------------------------------------------------
 * 官方标的 path 数据取自 npm 包 `simple-icons`（CC0-1.0，https://simpleicons.org/，
 * 版本 16.28.0）。**这个包不是运行时依赖**——只是临时装到本地提取了下面这几个
 * path 字符串，然后原样贴进这个文件；`apps/web/package.json` 没有新增依赖。
 * 每个官方标下面单独注了 simple-icons 里的 slug，方便日后核对/升级。
 *
 * OpenAI 是例外：simple-icons **确实没有收录**（2026-08-23 核实，装 16.28.0
 * 本地翻过 `icons/` 目录，只有一枚不相关的 `openaigym.svg`，OpenAI 本尊常年
 * 缺席，大概率是同一类版权方下架历史）。它的官方"六瓣旋花"标改从 npm 包
 * `@lobehub/icons-static-svg`（MIT，版本 1.94.0，`icons/openai.svg`）取 path——
 * 这是 OpenAI 官方发布的品牌符号，`@lobehub/icons-static-svg` 只是原样收录，
 * 不是临摹/再创作。同样**不是运行时依赖**，只临时装到本地提取。Codex（ChatGPT
 * 订阅运行时）在 OpenAI 官方品牌体系里就是同一套标识，不单独找图，直接复用
 * 这一枚。
 *
 * 智谱 GLM 是 simple-icons 里**也没有**收录的厂商，用极简自绘单色标顶上，
 * 是原创的抽象几何图形，不是对官方 logo 的临摹（注释里写明"自绘"）。第三方 /
 * 自定义 / 中转 provider 统一走 IconProviderGeneric，不強猜成某个大厂。
 *
 * ------------------------------------------------------------------------
 * 图标清单（写在这里，`providerIconFor` 的报告里照抄这份）
 * ------------------------------------------------------------------------
 *   官方（simple-icons，CC0-1.0）：
 *     Anthropic / Claude · DeepSeek · Moonshot AI（Kimi 同厂）· Qwen ·
 *     MiniMax · OpenRouter · Google Gemini
 *   官方（@lobehub/icons-static-svg 收录的 OpenAI 官方标，MIT）：
 *     OpenAI · Codex（同一套 ChatGPT 订阅运行时品牌，复用同一枚图标）
 *   自绘（本文件原创，非官方 logo 临摹）：
 *     智谱 GLM（Zhipu）
 *   通用：
 *     第三方 / 自定义 / 中转 provider 一律 IconProviderGeneric（自绘的
 *     插头图形，不是任何厂商的标）
 *
 * 全部单色：viewBox 0 0 24 24、`fill="currentColor"`、零描边（跟 simple-icons
 * 原生形态一致），双主题靠 currentColor 自动成立，不需要两族颜色、不需要
 * `[data-theme]` 分支。调用方用 CSS 的 width/height（14-16px）控制尺寸。
 */

import React from 'react'
import type { ProviderKind, SubscriptionRuntime } from '@shared/protocol'

export interface ProviderIconProps {
  /** 像素边长，建议 14-16。 */
  size?: number
  className?: string
}

/** 一个 path（或几个 path 叠一起）包一层标准 svg 外壳——全部图标共用这个尺寸/协议契约。 */
function makeIcon(paths: readonly string[], viewBox = '0 0 24 24') {
  function Icon({ size = 15, className }: ProviderIconProps): React.ReactElement {
    return (
      <svg width={size} height={size} viewBox={viewBox} fill="currentColor" aria-hidden focusable={false} className={className}>
        {paths.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </svg>
    )
  }
  return Icon
}

/* ==========================================================================
 * 官方标（simple-icons, CC0-1.0, v16.28.0）
 * ========================================================================== */

/** simple-icons slug: anthropic */
export const IconProviderAnthropic = makeIcon([
  'M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z',
])

/** simple-icons slug: deepseek */
export const IconProviderDeepSeek = makeIcon([
  'M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45',
])

/** simple-icons slug: moonshotai（Kimi 是同一厂牌的消费端产品，共用这一枚） */
export const IconProviderMoonshot = makeIcon([
  'm1.053 16.91 9.538 2.55a21 20.981 0 0 0 .06 2.031l5.956 1.592a12 11.99 0 0 1-15.554-6.172m-1.02-5.79 11.352 3.035a21 20.981 0 0 0-.469 2.01l10.817 2.89a12 11.99 0 0 1-1.845 2.004L.658 15.918a12 11.99 0 0 1-.625-4.796m1.593-5.146L13.573 9.17a21 20.981 0 0 0-1.01 1.874l11.297 3.02a21 20.981 0 0 1-.67 2.362l-11.55-3.087L.125 10.26a12 11.99 0 0 1 1.499-4.285ZM6.067 1.58l11.285 3.016a21 20.981 0 0 0-1.688 1.719l7.824 2.091a21 20.981 0 0 1 .513 2.664L2.107 5.218a12 11.99 0 0 1 3.96-3.638M21.68 4.866 7.222 1.003A12 11.99 0 0 1 21.68 4.866',
])

/** simple-icons slug: qwen */
export const IconProviderQwen = makeIcon([
  'M23.919 14.545 20.817 9.17l1.47-2.544a.56.56 0 0 0 0-.566l-1.633-2.83a.57.57 0 0 0-.49-.283h-6.207L12.487.402a.57.57 0 0 0-.49-.284H8.732a.56.56 0 0 0-.49.284L5.139 5.775h-2.94a.56.56 0 0 0-.49.284L.077 8.887a.56.56 0 0 0 0 .567L3.18 14.83l-1.47 2.545a.56.56 0 0 0 0 .566l1.634 2.83a.57.57 0 0 0 .49.283h6.205l1.47 2.545a.57.57 0 0 0 .49.284h3.266a.57.57 0 0 0 .49-.284l3.104-5.375h2.94a.57.57 0 0 0 .49-.283l1.634-2.828a.55.55 0 0 0-.004-.568M8.733.686l1.634 2.828-1.634 2.828H21.8L20.164 9.17H7.425L5.63 6.06Zm1.306 19.801-6.205-.002 1.634-2.83h3.265L2.201 6.344h3.267q3.182 5.517 6.367 11.032zm10.124-5.66L18.53 12l-6.532 11.315-1.634-2.83c2.129-3.673 4.25-7.351 6.373-11.028h3.592l3.102 5.374z',
])

/** simple-icons slug: minimax */
export const IconProviderMiniMax = makeIcon([
  'M11.43 3.92a.86.86 0 1 0-1.718 0v14.236a1.999 1.999 0 0 1-3.997 0V9.022a.86.86 0 1 0-1.718 0v3.87a1.999 1.999 0 0 1-3.997 0V11.49a.57.57 0 0 1 1.139 0v1.404a.86.86 0 0 0 1.719 0V9.022a1.999 1.999 0 0 1 3.997 0v9.134a.86.86 0 0 0 1.719 0V3.92a1.998 1.998 0 1 1 3.996 0v11.788a.57.57 0 1 1-1.139 0zm10.572 3.105a2 2 0 0 0-1.999 1.997v7.63a.86.86 0 0 1-1.718 0V3.923a1.999 1.999 0 0 0-3.997 0v16.16a.86.86 0 0 1-1.719 0V18.08a.57.57 0 1 0-1.138 0v2a1.998 1.998 0 0 0 3.996 0V3.92a.86.86 0 0 1 1.719 0v12.73a1.999 1.999 0 0 0 3.996 0V9.023a.86.86 0 1 1 1.72 0v6.686a.57.57 0 0 0 1.138 0V9.022a2 2 0 0 0-1.998-1.997',
])

/** simple-icons slug: openrouter */
export const IconProviderOpenRouter = makeIcon([
  'M16.778 1.844v1.919q-.569-.026-1.138-.032-.708-.008-1.415.037c-1.93.126-4.023.728-6.149 2.237-2.911 2.066-2.731 1.95-4.14 2.75-.396.223-1.342.574-2.185.798-.841.225-1.753.333-1.751.333v4.229s.768.108 1.61.333c.842.224 1.789.575 2.185.799 1.41.798 1.228.683 4.14 2.75 2.126 1.509 4.22 2.11 6.148 2.236.88.058 1.716.041 2.555.005v1.918l7.222-4.168-7.222-4.17v2.176c-.86.038-1.611.065-2.278.021-1.364-.09-2.417-.357-3.979-1.465-2.244-1.593-2.866-2.027-3.68-2.508.889-.518 1.449-.906 3.822-2.59 1.56-1.109 2.614-1.377 3.978-1.466.667-.044 1.418-.017 2.278.02v2.176L24 6.014Z',
])

/** simple-icons slug: googlegemini */
export const IconProviderGemini = makeIcon([
  'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81',
])

/**
 * OpenAI 官方"六瓣旋花"标。来源见文件头注释：simple-icons 不收录 OpenAI，
 * path 取自 `@lobehub/icons-static-svg`（MIT）的 `icons/openai.svg`，是
 * OpenAI 官方品牌符号本身，不是自绘/临摹。Codex（ChatGPT 订阅运行时）
 * 在品牌上就是同一套标识，见下方 `IconProviderCodex`——同一份 path，
 * 靠调用方传的 size 区分，不再另画一个不相关的图形。
 *
 * 这枚图形依赖 `fill-rule="evenodd"`（原始 svg 就带这个属性）来抠出四瓣
 * 之间的负空间，不能像其他 makeIcon 图标一样用默认的 nonzero 填充规则，
 * 所以没有走 makeIcon 这条复用路径。
 */
export function IconProviderOpenAI({ size = 15, className }: ProviderIconProps): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden
      focusable={false}
      className={className}
    >
      <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
    </svg>
  )
}

/**
 * Codex（ChatGPT 订阅运行时）—— 品牌上与 OpenAI 是同一套标识，不另画图形。
 * 复用 `IconProviderOpenAI` 的同一份官方 path，只是默认尺寸略小一点，
 * 方便在并排出现的场景（比如同一份供应商列表里 OpenAI 的 API key 供应商
 * 和 Codex 的订阅供应商挨在一起）用尺寸而不是形状区分两行。
 */
export function IconProviderCodex({ size = 14, className }: ProviderIconProps): React.ReactElement {
  return <IconProviderOpenAI size={size} className={className} />
}

/**
 * 智谱 GLM（Zhipu）自绘标：一枚加粗的几何 "Z" 折线，取自厂牌名的首字母，
 * 是原创的极简 favicon 风格单色标，不是对官方图形的临摹。simple-icons
 * 同样不收录这家，见文件头注释。
 */
export function IconProviderZhipu({ size = 15, className }: ProviderIconProps): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable={false} className={className}>
      <path d="M4 4h16a1 1 0 0 1 .78 1.625L8.6 18H20a1 1 0 0 1 0 2H4a1 1 0 0 1-.78-1.625L15.4 6H4a1 1 0 0 1 0-2Z" />
    </svg>
  )
}

/**
 * 通用「接口」标：第三方 / 自定义 / 中转 provider 统一用它，不强猜成
 * 某个大厂——一枚极简自绘插头图形，原创，不代表任何具体厂商。
 */
export function IconProviderGeneric({ size = 15, className }: ProviderIconProps): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable={false} className={className}>
      <path d="M8 2a1 1 0 0 1 1 1v3h6V3a1 1 0 1 1 2 0v3h1a1 1 0 0 1 1 1v2a6.002 6.002 0 0 1-5 5.917V18a3 3 0 0 1-3 3v0a1 1 0 0 1-1-1v-2.083A6.002 6.002 0 0 1 5 12V9a1 1 0 0 1 1-1h1V3a1 1 0 0 1 1-1Z" />
    </svg>
  )
}

/* ==========================================================================
 * 映射逻辑：providerIconFor(provider)
 * ========================================================================== */

/**
 * 猜厂商要用到的最小信息集——`Provider`（admin 页）、`ModelChoice`/`ModelGroup`
 * （模型选择器、同事档案）、`ProviderQuota`（用量页）都能凑出这几个字段，
 * 不强求调用方手上有完整的 `Provider` 记录。
 */
export interface ProviderIconGuessInput {
  id?: string
  name?: string
  baseUrl?: string
  runtime?: SubscriptionRuntime
  kind?: ProviderKind
}

type ProviderIconComponent = React.ComponentType<ProviderIconProps>

interface IconRule {
  test: RegExp
  Icon: ProviderIconComponent
}

/*
 * 顺序有意义：更具体的关键词排前面。id/name/baseUrl 拼一个小写长字符串
 * 一起测——用户可能把厂商名写进供应商昵称，也可能只留下 baseUrl 域名，
 * 两者都要能命中。
 */
const RULES: IconRule[] = [
  { test: /anthropic|claude/, Icon: IconProviderAnthropic },
  { test: /codex/, Icon: IconProviderCodex },
  { test: /openai|chatgpt/, Icon: IconProviderOpenAI },
  { test: /deepseek/, Icon: IconProviderDeepSeek },
  { test: /zhipu|bigmodel|\bglm\b/, Icon: IconProviderZhipu },
  { test: /moonshot|kimi/, Icon: IconProviderMoonshot },
  { test: /qwen|tongyi|dashscope|alibaba|aliyun/, Icon: IconProviderQwen },
  { test: /minimax/, Icon: IconProviderMiniMax },
  { test: /openrouter/, Icon: IconProviderOpenRouter },
  { test: /gemini|googleapis|generativelanguage|\bgoogle\b/, Icon: IconProviderGemini },
]

/**
 * 只取 baseUrl 的域名部分，不测整条 URL——中转/兼容端点常把 wire 协议
 * 缩写塞进路径（比如协议注释里那个真实例子：Z.ai 的 baseUrl 是
 * `https://api.z.ai/api/anthropic`，因为它抹的是 Anthropic 的接口形状，
 * 不代表厂商是 Anthropic）。测路径会把这类「协议兼容」误读成「就是那家」，
 * 只测域名才对。解析失败（不是一个合法 URL）就原样放行，交给下面的正则
 * 兜底——不会比不测更差。
 */
function hostnameOf(baseUrl?: string): string {
  if (!baseUrl) return ''
  try {
    return new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return baseUrl.toLowerCase()
  }
}

function pickProviderIcon(input: ProviderIconGuessInput): ProviderIconComponent {
  // 订阅型 runtime 是最硬的信号——就算用户把供应商昵称改成别的名字，
  // 「这是走 Claude Code CLI 登录」/「这是走 Codex CLI 登录」也不会变。
  if (input.runtime === 'claude-code') return IconProviderAnthropic
  if (input.runtime === 'codex') return IconProviderCodex

  // id/name 是用户自己起的，关键词命中就是命中；baseUrl 只测域名（见
  // hostnameOf 的注释），两段分开测，域名部分不会被路径污染。
  const nameHay = `${input.id ?? ''} ${input.name ?? ''}`.toLowerCase()
  const hostHay = hostnameOf(input.baseUrl)
  for (const rule of RULES) {
    if (rule.test.test(nameHay) || rule.test.test(hostHay)) return rule.Icon
  }
  return IconProviderGeneric
}

/** 按 provider 预设 id / 名字 / baseUrl 域名猜厂商，猜不中就落到通用「接口」标。 */
export function providerIconFor(input: ProviderIconGuessInput, props: ProviderIconProps = {}): React.ReactElement {
  const Icon = pickProviderIcon(input)
  return <Icon {...props} />
}
