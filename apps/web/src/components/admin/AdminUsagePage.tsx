/*
 * 用量与预算（管理员视角）.
 *
 * The view itself is shared with the member-facing panel — see
 * ../usage/UsageView. The console's version differs in exactly one way:
 * `editable`, which turns the budgets card from a read-out into an editor.
 * Everything else members already see, on purpose: an operator and a member
 * looking at "how much did we burn this week" should not be reading two
 * different pages that could drift apart.
 */

import React, { useState } from 'react'
import { AdminPageHeader } from '../panelKit'
import UsageView, { type RangeKey } from '../usage/UsageView'
import { ART } from '../../avatars'

export default function AdminUsagePage(): React.ReactElement {
  const [rangeKey, setRangeKey] = useState<RangeKey>('30d')

  return (
    <>
      <AdminPageHeader
        art={ART.adminBudget}
        title="用量与预算"
        lede="谁在花服务器的算力、什么时候花的、还剩多少额度。订阅供应商按套餐结算不进成本栏，所以这一页以 token 数为主。预算上限只有管理员能改。"
      />
      <UsageView editable rangeKey={rangeKey} onRangeChange={setRangeKey} />
    </>
  )
}
